# 扫码登录服务端梳理与移动端（Expo App）接入文档

本文档包含两部分内容：

1. **服务端实现梳理**：基于后端（Fastify + Drizzle ORM + PostgreSQL）与 Web 端源码，完整说明扫码登录的状态机、安全机制、数据结构、系统配置与 API 契约。
2. **移动端接入指南（Expo App 示例）**：提供完整的 Expo（React Native）客户端接入方案，涵盖相机扫码、Deep Link 唤起、扫码上报（`scanned` 中间态）、设备确认页、JWT Bearer 认证以及异常边界处理。

---

## 一、服务端实现梳理

### 1.1 核心源码索引

| 层级 | 文件路径 | 职责 |
| --- | --- | --- |
| 路由入口 | `apps/api/src/server.js` | 自动加载 `routes/` 并统一挂载 `/api` 前缀 |
| 认证路由 | `apps/api/src/routes/auth/index.js` | 将 `qr-login.js` 挂载到 `/api/auth/qr-login` |
| 扫码核心 | `apps/api/src/routes/auth/qr-login.js` | 实现 `generate`、`status`、`scan`、`confirm`、`cancel` 五个接口 |
| 链接工具 | `apps/api/src/utils/qrLoginUrl.js` | 二维码 URL 前缀校验与 `requestId` 拼接 |
| 数据表 | `apps/api/src/db/schema.js` | 定义 `qr_login_requests` 表及索引 |
| 鉴权插件 | `apps/api/src/plugins/auth.js` | JWT 签发/验证（兼容 Bearer Header 与 Cookie）、封禁与删除检查 |
| 系统配置 | `apps/api/src/config/systemSettings.js` | 定义 `qr_login_enabled`、`qr_login_timeout`、`qr_login_url_prefix` 配置 |
| 定时清理 | `apps/api/src/plugins/cleanup.js` | 注册 `qr-login-requests` 清理任务，每 2 小时清理过期记录 |
| 限速/跨域 | `apps/api/src/plugins/rateLimit.js`、`security.js` | 全局请求限速、无 `Origin` 头（原生 App）自动放行 CORS |
| Web 端参考 | `apps/web/src/components/auth/LoginDialog/QRLoginTab.js` | Web 端生成二维码、2 秒轮询状态（含 `scanned`/`cancelled`）、建立会话 |
| 后台开关 UI | `apps/web/src/app/dashboard/settings/components/AuthenticationSettings.js` | 管理后台开启/关闭扫码登录、配置有效期与二维码链接前缀 |

### 1.2 端到端交互时序

```mermaid
sequenceDiagram
    autonumber
    participant Web as Web 端浏览器
    participant API as 服务端 (/api/auth/qr-login)
    participant DB as PostgreSQL (qr_login_requests)
    participant App as 手机端 (Expo App，已登录)

    Web->>API: POST /generate
    API->>DB: 插入记录 (requestId, status='pending', expiresAt, ip, ua)
    API-->>Web: Set-Cookie(qr_login_poll) + 返回 { requestId, expiresAt, expiresIn, qrCodeUrl, pollToken }
    Web->>Web: 渲染二维码 (nodebbs://qr-login?requestId=...)

    loop 每 2 秒轮询 (携带 qr_login_poll Cookie 与 X-QR-Poll-Token)
        Web->>API: GET /status/:requestId
        API-->>Web: 返回 { status: 'pending', ... }
    end

    App->>App: 扫描二维码，解析出 requestId
    App->>API: POST /scan (Header: Bearer <App JWT>, Body: { requestId })
    API->>DB: 原子更新 status='scanned', userId=<App用户>
    API-->>App: 返回 { requestId, status: 'scanned', ipAddress, userAgent, expiresAt, createdAt }
    Web->>API: 轮询 GET /status/:requestId
    API-->>Web: 返回 { status: 'scanned', ... }
    Web->>Web: 展示「扫描成功，请在手机 App 上确认登录」

    alt 用户点击「确认登录」
        App->>API: POST /confirm (Header: Bearer <App JWT>, Body: { requestId })
        API->>API: 校验开关与 JWT -> 签发 Web 端新 JWT
        API->>DB: 原子更新 status='confirmed', token, confirmedAt, confirmedIp
        API-->>App: 返回 { message: '登录确认成功' }
        Web->>API: 下一次轮询 GET /status/:requestId
        API->>API: 校验发起端凭证 (X-QR-Poll-Token / qr_login_poll)
        API->>DB: 原子消费 status='used', token=NULL
        API-->>Web: Set-Cookie(auth_token) + 清理 qr_login_poll + 返回 { status: 'confirmed', token, user }
        Web->>Web: 拉取 /api/auth/me 完成登录
    else 用户点击「取消」
        App->>API: POST /cancel (Header: Bearer <App JWT>, Body: { requestId })
        API->>DB: 原子更新 status='cancelled', token=NULL
        API-->>App: 返回 { message: '已取消登录请求' }
        Web->>API: 下一次轮询 GET /status/:requestId
        API-->>Web: 返回 { requestId, status: 'cancelled' }
        Web->>Web: 停止轮询，提示「已在手机端取消登录」并提供刷新按钮
    end
```

### 1.3 状态机与生命周期

```mermaid
stateDiagram-v2
    [*] --> pending: POST /generate 创建
    pending --> scanned: App 调用 POST /scan (绑定扫码用户)
    pending --> confirmed: App 直接调用 POST /confirm (兼容跳过 /scan)
    pending --> cancelled: App 调用 POST /cancel
    pending --> expired: 超过 expiresAt
    scanned --> confirmed: 同一用户调用 POST /confirm
    scanned --> cancelled: 同一用户调用 POST /cancel
    scanned --> expired: 超过 expiresAt
    confirmed --> used: 发起端 GET /status 一次性领走 token
    confirmed --> expired: 超过 expiresAt 且未被领取 (清空 token)
    used --> [*]
    cancelled --> [*]
    expired --> [*]
```

- **状态枚举**：
  - `pending`：二维码已生成，等待扫描；
  - `scanned`：已被某手机用户扫描（已绑定 `userId`），等待该用户确认或取消；
  - `confirmed`：手机端已确认并生成 Web 端 JWT，等待发起端领取；
  - `used`：发起端已完成一次性领取，数据库 `token` 已置空（终态）；
  - `cancelled`：手机端已取消登录（终态）；
  - `expired`：超过 `expiresAt` 已过期，数据库 `token` 已置空（终态）。
- **过期与清理**：
  - `GET /status/:requestId` 读取非终态记录时实时比较 `expiresAt`，过期即惰性更新为 `expired` 并清空 `token`。
  - `POST /scan`、`POST /confirm`、`POST /cancel` 均在数据库 `WHERE` 条件中原子校验 `expires_at > NOW()`。
  - `apps/api/src/plugins/cleanup.js` 每 **2 小时**执行一次 `qr-login-requests` 清理任务，物理删除 `expires_at < NOW()` 的历史记录。

### 1.4 系统配置项

配置定义在 `apps/api/src/config/systemSettings.js`，均为公开级配置（`ACCESS_LEVEL.PUBLIC`），可在「管理后台 → 系统设置 → 认证方式」修改，也可通过 `GET /api/settings` 公开查询：

| 配置 Key | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `qr_login_enabled` | `boolean` | `false` | 是否启用扫码登录（关闭时 `/generate`、`/scan`、`/confirm` 均返回 `403`） |
| `qr_login_timeout` | `number` | `300` | 二维码有效期（秒），默认 5 分钟，后台建议范围 `60 ~ 600` 秒 |
| `qr_login_url_prefix` | `string` | `nodebbs://qr-login` | 二维码链接前缀，自动追加 `requestId` 参数；支持自定义 Scheme（如 `nodebbs://qr-login`）或 Universal Link（如 `https://example.com/qr-login`） |

### 1.5 数据表结构（`qr_login_requests`）

| 字段 | 数据库类型 | 约束 / 说明 |
| --- | --- | --- |
| `id` | `serial` | 主键（来自 `$defaults`） |
| `request_id` | `varchar(64)` | `NOT NULL UNIQUE`，由 `crypto.randomBytes(32).toString('hex')` 生成（64 位小写 hex） |
| `status` | `varchar(20)` | `NOT NULL DEFAULT 'pending'`，枚举：`pending` / `scanned` / `confirmed` / `used` / `expired` / `cancelled` |
| `user_id` | `integer` | 外键关联 `users.id`（`ON DELETE SET NULL`），扫码或确认后绑定用户 |
| `token` | `text` | 确认后为 Web 端签发的 JWT（有效期同 `JWT_ACCESS_TOKEN_EXPIRES_IN`，默认 `7d`），Web 端领走后立即清空为 `NULL` |
| `expires_at` | `timestamptz` | `NOT NULL`，过期时间 |
| `ip_address` | `varchar(45)` | 发起扫码请求（Web 端）的客户端 IP |
| `user_agent` | `text` | 发起扫码请求（Web 端）的 `User-Agent` |
| `confirmed_at` | `timestamptz` | App 端确认登录的时间 |
| `confirmed_ip` | `varchar(45)` | App 端确认登录时的客户端 IP |
| `created_at` / `updated_at` | `timestamptz` | 创建与更新时间（来自 `$defaults`） |

索引：`qr_login_requests_request_id_idx`、`qr_login_requests_status_idx`、`qr_login_requests_expires_at_idx`、`qr_login_requests_user_id_idx`。

### 1.6 二维码载荷规范

服务端 `POST /api/auth/qr-login/generate` 基于系统配置 `qr_login_url_prefix`（默认 `nodebbs://qr-login`）自动附加 `requestId` 查询参数生成二维码内容：

```text
<qr_login_url_prefix>?requestId=<64位小写十六进制字符串>
```

示例（自定义 Scheme 与 Universal Link 两种常见形态）：

```text
nodebbs://qr-login?requestId=9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08
https://app.example.com/qr-login?requestId=9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08
```

- **链接前缀**：由后台「设置 → 认证方式 → 二维码链接前缀」（`qr_login_url_prefix`）配置；保存时服务端会校验包含合法协议头（拒绝 `javascript:`、`data:`、`file:` 等危险协议与 `#` 片段）。
- **Query 参数**：`requestId`（正则：`^[0-9a-f]{64}$`）；若前缀本身带其他查询参数，服务端会自动以 `&requestId=...` 追加。
- **注意**：二维码中**不包含**发起端轮询凭证 `pollToken`，确保仅凭拍摄二维码无法冒领 Web 会话；若 App 已发版，从自定义 Scheme 迁移至 `https://` Universal Link 时，建议先让 App 同时兼容新旧前缀再切换服务端配置。

---

## 二、服务端 API 接口规范

### 2.1 通用约定

- **Base URL**：`<API_HOST>/api`（如生产环境 `https://api.example.com/api`，本地开发默认端口 `7100`，即 `http://<局域网IP>:7100/api`）
- **认证方式**：原生 App 统一在请求头携带 JWT：
  ```http
  Authorization: Bearer <access_token>
  ```
  > 服务端 `@fastify/jwt` 同时支持 Bearer Header 与 `auth_token` Cookie；移动端不应依赖 Cookie，请始终显式传递 `Authorization` 头。
- **CORS**：服务端对不携带 `Origin` 请求头的原生 App 请求自动放行。
- **全局限速**：未登录默认 `100 次 / 60 秒`（按 IP），已登录默认 `200 次 / 60 秒`（按 `userId`）。超限返回 `429`：
  ```json
  {
    "error": "请求过于频繁，请稍后再试",
    "statusCode": 429,
    "resetTime": "2026-12-12T09:05:00.000Z"
  }
  ```
- **错误响应格式**：非 2xx 响应通常包含 `{ "error": "...", "message": "..." }`，客户端读取错误文案建议按 `data.message || data.error || '请求失败'` 兜底。

---

### 2.2 生成扫码登录请求（Web 端 / 发起端调用）

- **Endpoint**：`POST /api/auth/qr-login/generate`
- **认证**：无需认证
- **请求体**：无

**成功响应（`200 OK`）**：

同时下发 `HttpOnly` Cookie `qr_login_poll`（有效期等于 `qr_login_timeout`）：

```json
{
  "requestId": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  "expiresAt": "2026-12-12T09:05:00.000Z",
  "expiresIn": 300,
  "qrCodeUrl": "nodebbs://qr-login?requestId=9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  "pollToken": "a1b2c3d4..."
}
```

> 服务端在 `/status/:requestId` 中分别校验 `X-QR-Poll-Token` 请求头与 `qr_login_poll` Cookie（任一合法即放行）。Web 端同时携带 `X-QR-Poll-Token`，既避免多标签页互相覆盖 Cookie，也兼容无 Cookie 的桌面端/TV 端；`expiresIn` 用于倒计时初始化以规避客户端时钟偏差。

**常见错误**：

| HTTP 状态码 | 响应示例 | 说明 |
| --- | --- | --- |
| `403` | `{ "error": "扫码登录功能未启用" }` | 系统设置 `qr_login_enabled` 为 `false` |

---

### 2.3 查询登录请求状态（Web 端轮询）

- **Endpoint**：`GET /api/auth/qr-login/status/:requestId`
- **认证**：无需用户登录；领取 `confirmed` 态的 `token` 时需携带发起端凭证（`X-QR-Poll-Token` Header 或 `qr_login_poll` Cookie）
- **路径参数**：`requestId`（必填，string）

**成功响应（`200 OK`）** — 按状态不同返回不同字段：

1. **`pending` 或 `scanned` 状态**：
   ```json
   {
     "requestId": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
     "status": "scanned",
     "ipAddress": "203.0.113.10",
     "userAgent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ...",
     "expiresAt": "2026-12-12T09:05:00.000Z",
     "createdAt": "2026-12-12T09:00:00.000Z"
   }
   ```
2. **`confirmed` 状态（合法发起端首次轮询）**：
   - 服务端原子将记录置为 `used` 并清空数据库中的 `token`；
   - 设置 `HttpOnly` Cookie `auth_token` 并清除 `qr_login_poll` Cookie；
   - 返回凭证与基础用户信息：
   ```json
   {
     "status": "confirmed",
     "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
     "user": {
       "id": 42,
       "username": "alice",
       "email": "alice@example.com",
       "name": "Alice",
       "avatar": "https://...",
       "role": "user"
     }
   }
   ```
   > 若非发起端（无有效 `X-QR-Poll-Token` / `qr_login_poll`）查询已确认记录，仅返回 `{ "requestId": "...", "status": "confirmed" }`，**不消费记录也不返回 `token`**。
3. **`used` 或 `cancelled` 状态**：
   ```json
   {
     "requestId": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
     "status": "cancelled"
   }
   ```
4. **`expired` 状态**：
   ```json
   {
     "status": "expired"
   }
   ```

**常见错误**：

| HTTP 状态码 | 响应示例 | 说明 |
| --- | --- | --- |
| `403` | `{ "error": "该账号不可用或已被删除" }` | 确认后用户在领取前被注销/删除 |
| `404` | `{ "error": "登录请求不存在" }` | 无效的 `requestId` 或记录已被定时任务清理 |

---

### 2.4 App 端标记已扫码（扫码后第一步）

- **Endpoint**：`POST /api/auth/qr-login/scan`
- **认证**：**必需**（`Authorization: Bearer <token>`）
- **封禁策略**：配置了 `config: { skipBanCheck: true }`，被封禁账号仍可扫码登录（Web 端仅只读）；已删除账号返回 `403`。
- **幂等性**：同一用户对同一未过期二维码重复调用 `/scan` 幂等返回 `200`；若已被**其他用户**扫描，返回 `409`。

**请求体**：

```json
{
  "requestId": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"
}
```

**成功响应（`200 OK`）**（直接返回 Web 端设备信息，供 App 确认页展示）：

```json
{
  "requestId": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  "status": "scanned",
  "ipAddress": "203.0.113.10",
  "userAgent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ...",
  "expiresAt": "2026-12-12T09:05:00.000Z",
  "createdAt": "2026-12-12T09:00:00.000Z"
}
```

**常见错误**：

| HTTP 状态码 | 响应示例 | 说明 |
| --- | --- | --- |
| `401` | `{ "error": "未授权", "message": "令牌无效或已过期" }` | App 本地 JWT 缺失或已过期 |
| `403` | `{ "error": "扫码登录功能未启用" }` / `{ "error": "访问被拒绝", "message": "该账号已被删除" }` | 功能已关闭或账号已删除 |
| `404` | `{ "error": "登录请求不存在" }` / `{ "error": "二维码已过期" }` | 无效 `requestId` 或已过期 |
| `409` | `{ "error": "该二维码已被其他设备扫描" }` / `{ "error": "登录请求已失效或已被使用" }` | 已被他人扫描，或已被确认/取消/消费 |

---

### 2.5 App 端确认扫码登录

- **Endpoint**：`POST /api/auth/qr-login/confirm`
- **认证**：**必需**（`Authorization: Bearer <token>`）
- **封禁策略**：配置了 `config: { skipBanCheck: true }`。
- **状态校验**：原子校验仅允许 `pending` 或「由当前用户本人扫描的 `scanned`」且未过期的请求进入 `confirmed`。

**请求体**：

```json
{
  "requestId": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"
}
```

**成功响应（`200 OK`）**：

```json
{
  "message": "登录确认成功"
}
```

**常见错误**：

| HTTP 状态码 | 响应示例 | 说明 |
| --- | --- | --- |
| `401` | `{ "error": "未授权", "message": "令牌无效或已过期" }` | App 本地 JWT 缺失、无效或已过期 |
| `403` | `{ "error": "扫码登录功能未启用" }` / `{ "error": "该二维码已被其他设备扫描" }` / `{ "error": "访问被拒绝" }` | 功能关闭、二维码归属他人或账号已删除 |
| `404` | `{ "error": "登录请求不存在或已过期" }` | `requestId` 不存在、已过期、已取消或已被确认 |

> 服务端确认成功后会为 Web 端重新签发一枚独立的 JWT（payload 仅含 `{ id: user.id }`），并更新 `users.lastLoginIp` 为 App 端 IP，不会使 App 端现有 JWT 失效。

---

### 2.6 App 端取消扫码登录

- **Endpoint**：`POST /api/auth/qr-login/cancel`
- **认证**：**必需**（`Authorization: Bearer <token>`）
- **状态校验**：仅允许取消尚未过期的 `pending` 或本人扫描的 `scanned` 请求；若目标已处于 `cancelled` 状态则幂等返回 `200`。

**请求体**：

```json
{
  "requestId": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"
}
```

**成功响应（`200 OK`）**：

```json
{
  "message": "已取消登录请求"
}
```

**常见错误**：

| HTTP 状态码 | 响应示例 | 说明 |
| --- | --- | --- |
| `401` | `{ "error": "未授权", "message": "令牌无效或已过期" }` | App 未登录或令牌过期 |
| `403` | `{ "error": "无权取消其他设备已扫描的登录请求" }` | 该二维码已由其他用户扫描 |
| `404` | `{ "error": "登录请求不存在" }` | 无效 `requestId` |
| `409` | `{ "error": "该登录请求已完成或已过期，无法取消" }` | 已被确认、消费或已过期 |

---

### 2.7 附：App 端前置登录与配置接口速查

手机端必须先持有有效用户 JWT 才能调用 `/scan`、`/confirm`、`/cancel`，相关核心认证接口如下：

| 用途 | 方法与路径 | 请求体 / 说明 | 返回关键字段 |
| --- | --- | --- | --- |
| 账号密码登录 | `POST /api/auth/login` | `{ "identifier": "用户名/邮箱/手机号", "password": "..." }` | `{ token, user }` |
| 手机验证码登录 | `POST /api/auth/phone-login` | `{ "phone": "138...", "code": "123456" }`（验证码通过 `POST /api/auth/send-code`，`type: "phone_login"` 获取） | `{ token, user, isNewUser, needSetPassword }` |
| 校验当前登录态 | `GET /api/auth/me` | Header: `Authorization: Bearer <token>` | 完整用户对象与权限 |
| 获取系统公开配置 | `GET /api/settings` | 无需认证，可读取 `qr_login_enabled.value` | `{ qr_login_enabled: { value: boolean }, qr_login_timeout: { value: number }, qr_login_url_prefix: { value: string }, ... }` |

---

## 三、移动端接入指南（Expo App 示例）

以下示例基于 **Expo SDK 52+ & Expo Router** 编写，完整覆盖「App 内扫一扫」和「系统相机扫码通过 Deep Link 直达」两种入口。

> **SDK 选型提示**：Expo 已废弃 `expo-barcode-scanner`，请直接使用 `expo-camera` 提供的 `CameraView` 与 `useCameraPermissions`。

### 3.1 安装依赖

使用 `npx expo install` 安装与当前 Expo SDK 兼容的版本：

```bash
npx expo install expo-camera expo-secure-store expo-linking
```

### 3.2 配置 `app.json`（Scheme 与相机权限）

在 `app.json`（或 `app.config.ts`）中配置 `scheme: "nodebbs"`（与服务端生成的 `nodebbs://qr-login?...` 保持一致）及相机权限描述：

```json
{
  "expo": {
    "name": "NodeBBS",
    "slug": "nodebbs",
    "scheme": "nodebbs",
    "ios": {
      "infoPlist": {
        "NSCameraUsageDescription": "需要使用相机扫描网页端登录二维码"
      }
    },
    "android": {
      "permissions": ["android.permission.CAMERA"]
    },
    "plugins": [
      "expo-router",
      "expo-secure-store",
      [
        "expo-camera",
        {
          "cameraPermission": "允许 $(PRODUCT_NAME) 使用相机扫描二维码登录"
        }
      ]
    ]
  }
}
```

> **注意**：修改 `scheme` 或 `plugins` 后，若使用 Development Build，需要重新执行 `npx expo prebuild` 或重新构建开发客户端；真机测试自定义 `nodebbs://` 唤起请使用 Development Build（Expo Go 固定使用 `exp://`）。

### 3.3 推荐目录结构

```text
src/
├── utils/
│   └── qrLogin.ts        # 二维码协议解析、requestId 校验、User-Agent 友好展示
├── services/
│   └── qrLoginApi.ts     # Token 读取与扫码登录 API 封装（scan / confirm / cancel）
└── app/
    ├── qr-scan.tsx       # 相机扫码页（App 内「扫一扫」入口）
    └── qr-login.tsx      # 扫码确认页（同时承接 Deep Link: nodebbs://qr-login?requestId=...）
```

> 使用 Expo Router 时，将确认页命名为 `app/qr-login.tsx` 可自动匹配 `nodebbs://qr-login?requestId=xxx`，`useLocalSearchParams()` 会直接收到 `requestId` 参数，无需手写 URL 路由表。

---

### 3.4 二维码协议解析与 UA 格式化工具

新建 `src/utils/qrLogin.ts`：

```ts
import * as Linking from 'expo-linking';

const REQUEST_ID_REGEX = /^[0-9a-f]{64}$/i;

export interface ParsedQrLoginPayload {
  requestId: string;
}

/**
 * 允许的扫码登录链接前缀白名单（与后台 qr_login_url_prefix 保持一致；
 * 若同时支持自定义 Scheme 与 Universal Link，可在此同时列出以平滑过渡）
 */
const ALLOWED_QR_PREFIXES = [
  process.env.EXPO_PUBLIC_QR_LOGIN_URL_PREFIX || 'nodebbs://qr-login',
  // 'https://app.example.com/qr-login',
];

/**
 * 解析并校验服务端生成的二维码内容：
 * <qr_login_url_prefix>?requestId=<64位hex>
 */
export function parseQrLoginUrl(rawData: string): ParsedQrLoginPayload | null {
  if (!rawData || typeof rawData !== 'string') {
    return null;
  }

  const trimmed = rawData.trim();

  // 严格匹配允许的链接前缀（忽略协议与主机大小写差异），防止扫描到无关或第三方二维码误触发
  const lowerTrimmed = trimmed.toLowerCase();
  const matchedPrefix = ALLOWED_QR_PREFIXES.some((prefix) => {
    const clean = prefix.trim().replace(/\/+$/, '').toLowerCase();
    return (
      lowerTrimmed.startsWith(`${clean}?`) ||
      lowerTrimmed.startsWith(`${clean}/?`) ||
      lowerTrimmed.startsWith(`${clean}&`)
    );
  });
  if (!matchedPrefix) {
    return null;
  }

  try {
    const parsed = Linking.parse(trimmed);
    const rawId = parsed.queryParams?.requestId;
    const requestId = Array.isArray(rawId) ? rawId[0] : rawId;

    if (!requestId || !REQUEST_ID_REGEX.test(requestId)) {
      return null;
    }

    return { requestId };
  } catch {
    return null;
  }
}

/**
 * 将 Web 端 User-Agent 简化为可读的设备与浏览器描述
 */
export function formatUserAgent(ua?: string | null): string {
  if (!ua) return '未知浏览器设备';

  let os = '未知系统';
  if (/Macintosh|Mac OS X/i.test(ua)) os = 'macOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Linux/i.test(ua)) os = 'Linux';
  else if (/iPhone|iPad/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';

  let browser = '浏览器';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

  return `${os} · ${browser}`;
}
```

---

### 3.5 API 客户端封装（Bearer Token 鉴权）

新建 `src/services/qrLoginApi.ts`：

```ts
import * as SecureStore from 'expo-secure-store';

// 按实际环境配置（例如通过 EXPO_PUBLIC_API_BASE_URL 注入）
const API_BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL || 'https://api.example.com/api';
const AUTH_TOKEN_KEY = 'nodebbs_auth_token';

export type QrLoginStatusType =
  | 'pending'
  | 'scanned'
  | 'confirmed'
  | 'used'
  | 'expired'
  | 'cancelled';

export interface QrLoginScanResponse {
  requestId: string;
  status: 'scanned';
  ipAddress: string | null;
  userAgent: string | null;
  expiresAt: string;
  createdAt: string;
}

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export async function getStoredAuthToken(): Promise<string | null> {
  return SecureStore.getItemAsync(AUTH_TOKEN_KEY);
}

export async function setStoredAuthToken(token: string): Promise<void> {
  await SecureStore.setItemAsync(AUTH_TOKEN_KEY, token);
}

export async function clearStoredAuthToken(): Promise<void> {
  await SecureStore.deleteItemAsync(AUTH_TOKEN_KEY);
}

async function requestJson<T>(
  path: string,
  options: RequestInit & { requireAuth?: boolean } = {}
): Promise<T> {
  const { requireAuth = false, headers: customHeaders, ...rest } = options;

  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
    ...(customHeaders as Record<string, string>),
  };

  if (requireAuth) {
    const token = await getStoredAuthToken();
    if (!token) {
      throw new ApiError('请先登录手机端账号', 401, 'NO_LOCAL_TOKEN');
    }
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...rest,
    headers,
  });

  let data: any = null;
  try {
    data = await res.json();
  } catch {
    // 忽略非 JSON 响应体
  }

  if (!res.ok) {
    const message = data?.message || data?.error || `请求失败 (${res.status})`;
    throw new ApiError(message, res.status, data?.code);
  }

  return data as T;
}

/**
 * 标记已扫码（通知 Web 端进入「已扫码待确认」态，并返回 Web 端设备信息）
 */
export function scanQrLogin(requestId: string): Promise<QrLoginScanResponse> {
  return requestJson<QrLoginScanResponse>('/auth/qr-login/scan', {
    method: 'POST',
    requireAuth: true,
    body: JSON.stringify({ requestId }),
  });
}

/**
 * 确认登录（需携带当前 App 已登录用户的 JWT）
 */
export function confirmQrLogin(requestId: string): Promise<{ message: string }> {
  return requestJson<{ message: string }>('/auth/qr-login/confirm', {
    method: 'POST',
    requireAuth: true,
    body: JSON.stringify({ requestId }),
  });
}

/**
 * 取消登录请求（需携带当前 App 已登录用户的 JWT）
 */
export function cancelQrLogin(requestId: string): Promise<{ message: string }> {
  return requestJson<{ message: string }>('/auth/qr-login/cancel', {
    method: 'POST',
    requireAuth: true,
    body: JSON.stringify({ requestId }),
  });
}
```

---

### 3.6 相机扫码页面实现

新建 `src/app/qr-scan.tsx`。核心要点：

- 仅启用 `qr` 码识别（`barcodeScannerSettings={{ barcodeTypes: ['qr'] }}`），减少误识别与功耗；
- 使用 `useRef` 扫描锁避免相机一秒内连续触发多次回调；
- 识别到非本系统登录二维码时给出轻量提示并在关闭弹窗后恢复扫描。

```tsx
import { useCallback, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useRouter, useFocusEffect } from 'expo-router';
import { parseQrLoginUrl } from '@/utils/qrLogin';

export default function QrScanScreen() {
  const router = useRouter();
  const [permission, requestPermission] = useCameraPermissions();
  const [isScanning, setIsScanning] = useState(true);
  const scanLockRef = useRef(false);

  // 页面重新聚焦时解锁扫描（例如用户从确认页返回重新扫码）
  useFocusEffect(
    useCallback(() => {
      scanLockRef.current = false;
      setIsScanning(true);
      return () => {
        setIsScanning(false);
      };
    }, [])
  );

  const handleBarcodeScanned = ({ data }: BarcodeScanningResult) => {
    if (scanLockRef.current) return;
    scanLockRef.current = true;

    const payload = parseQrLoginUrl(data);
    if (!payload) {
      Alert.alert(
        '无法识别的二维码',
        '请扫描网页端登录页面显示的二维码',
        [
          {
            text: '继续扫描',
            onPress: () => {
              scanLockRef.current = false;
            },
          },
        ]
      );
      return;
    }

    router.replace({
      pathname: '/qr-login',
      params: { requestId: payload.requestId },
    });
  };

  if (!permission) {
    return (
      <View style={styles.center}>
        <Text style={styles.tip}>正在检查相机权限...</Text>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>需要相机权限</Text>
        <Text style={styles.tip}>授权后即可扫描网页端二维码快速登录</Text>
        <Pressable style={styles.button} onPress={requestPermission}>
          <Text style={styles.buttonText}>授予相机权限</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {isScanning && (
        <CameraView
          style={StyleSheet.absoluteFillObject}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={handleBarcodeScanned}
        />
      )}

      <View style={styles.overlay} pointerEvents="none">
        <View style={styles.scanFrame} />
        <Text style={styles.scanHint}>将网页端登录二维码放入框内</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  title: { fontSize: 18, fontWeight: '600', color: '#111' },
  tip: { fontSize: 14, color: '#666', textAlign: 'center' },
  button: {
    marginTop: 8,
    backgroundColor: '#111',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 10,
  },
  buttonText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20 },
  scanFrame: {
    width: 240,
    height: 240,
    borderWidth: 2,
    borderColor: '#fff',
    borderRadius: 16,
    backgroundColor: 'transparent',
  },
  scanHint: {
    color: '#fff',
    fontSize: 14,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    overflow: 'hidden',
  },
});
```

---

### 3.7 确认登录页面实现（兼顾 Deep Link 直达）

新建 `src/app/qr-login.tsx`。该页面同时承接两个入口：

1. App 内从 `/qr-scan` 跳转而来；
2. 用户使用系统相机扫描二维码，直接通过 `nodebbs://qr-login?requestId=...` 唤起 App 进入。

页面完整职责：

- 校验 `requestId` 格式合法性；
- 校验 App 本地是否已登录（未登录则跳转登录页并携带回跳参数）；
- 调用 `POST /api/auth/qr-login/scan`：一步完成「通知 Web 端已扫码」并获取 Web 端 IP、UA 及过期时间；
- 启动本地每秒倒计时，二维码过期后禁用「确认登录」按钮；
- 处理「确认登录」（`/confirm`）与「取消登录」（`/cancel`）及各类异常状态。

```tsx
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  ApiError,
  cancelQrLogin,
  clearStoredAuthToken,
  confirmQrLogin,
  getStoredAuthToken,
  scanQrLogin,
  type QrLoginScanResponse,
} from '@/services/qrLoginApi';
import { formatUserAgent } from '@/utils/qrLogin';

const REQUEST_ID_REGEX = /^[0-9a-f]{64}$/i;

type PagePhase = 'loading' | 'ready' | 'submitting' | 'confirmed' | 'cancelled' | 'invalid';

export default function QrLoginConfirmScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ requestId?: string }>();
  const requestId = typeof params.requestId === 'string' ? params.requestId : '';

  const [phase, setPhase] = useState<PagePhase>('loading');
  const [errorMessage, setErrorMessage] = useState('');
  const [info, setInfo] = useState<QrLoginScanResponse | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);

  const redirectToLogin = () => {
    router.replace({
      pathname: '/login',
      params: { redirect: `/qr-login?requestId=${requestId}` },
    });
  };

  // 1. 初始化：校验登录态并上报已扫码（获取 Web 端设备信息）
  useEffect(() => {
    let active = true;

    async function init() {
      if (!REQUEST_ID_REGEX.test(requestId)) {
        setPhase('invalid');
        setErrorMessage('无效的登录二维码参数');
        return;
      }

      // 确认本机已登录；未登录时引导至登录页并携带回跳地址
      const token = await getStoredAuthToken();
      if (!token) {
        redirectToLogin();
        return;
      }

      try {
        const scanData = await scanQrLogin(requestId);
        if (!active) return;

        const secondsLeft = Math.max(
          0,
          Math.floor((new Date(scanData.expiresAt).getTime() - Date.now()) / 1000)
        );

        if (secondsLeft <= 0) {
          setPhase('invalid');
          setErrorMessage('二维码已过期，请在网页端刷新后重新扫描');
          return;
        }

        setInfo(scanData);
        setRemainingSeconds(secondsLeft);
        setPhase('ready');
      } catch (err) {
        if (!active) return;

        if (err instanceof ApiError && err.status === 401) {
          await clearStoredAuthToken();
          redirectToLogin();
          return;
        }

        const msg = err instanceof ApiError ? err.message : '获取登录信息失败，请检查网络连接';
        setPhase('invalid');
        setErrorMessage(msg);
      }
    }

    init();
    return () => {
      active = false;
    };
  }, [requestId]);

  // 2. 本地过期倒计时（仅在 ready 态递减，归零后切入过期态）
  useEffect(() => {
    if (phase !== 'ready') return;

    const timer = setInterval(() => {
      setRemainingSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);

    return () => clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    if (phase === 'ready' && remainingSeconds <= 0) {
      setPhase('invalid');
      setErrorMessage('二维码已过期，请在网页端刷新后重新扫描');
    }
  }, [phase, remainingSeconds]);

  // 3. 确认登录
  const handleConfirm = async () => {
    if (phase !== 'ready') return;
    setPhase('submitting');

    try {
      await confirmQrLogin(requestId);
      setPhase('confirmed');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await clearStoredAuthToken();
        Alert.alert('登录态已失效', '请重新登录手机端后再扫码', [
          { text: '去登录', onPress: redirectToLogin },
        ]);
        return;
      }

      const msg = err instanceof ApiError ? err.message : '确认登录失败，请稍后重试';
      setPhase('invalid');
      setErrorMessage(msg);
    }
  };

  // 4. 取消登录
  const handleCancel = async () => {
    if (phase !== 'ready') {
      router.back();
      return;
    }

    setPhase('submitting');
    try {
      await cancelQrLogin(requestId);
      setPhase('cancelled');
    } catch {
      // 取消接口失败（如恰好过期）也不应阻塞用户退出页面
      router.back();
    }
  };

  const formatCountdown = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  if (phase === 'loading') {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" />
        <Text style={styles.subText}>正在核验登录请求...</Text>
      </View>
    );
  }

  if (phase === 'confirmed') {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>已确认网页端登录</Text>
        <Text style={styles.subText}>网页端将在数秒内自动完成跳转</Text>
        <Pressable style={styles.primaryBtn} onPress={() => router.replace('/')}>
          <Text style={styles.primaryBtnText}>完成</Text>
        </Pressable>
      </View>
    );
  }

  if (phase === 'cancelled' || phase === 'invalid') {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>
          {phase === 'cancelled' ? '已取消此次登录' : '无法完成登录'}
        </Text>
        {!!errorMessage && <Text style={styles.subText}>{errorMessage}</Text>}
        <Pressable style={styles.primaryBtn} onPress={() => router.replace('/qr-scan')}>
          <Text style={styles.primaryBtnText}>重新扫码</Text>
        </Pressable>
        <Pressable style={styles.ghostBtn} onPress={() => router.replace('/')}>
          <Text style={styles.ghostBtnText}>返回首页</Text>
        </Pressable>
      </View>
    );
  }

  const isSubmitting = phase === 'submitting';

  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <Text style={styles.title}>确认登录网页版？</Text>
        <Text style={styles.subText}>请核对下方登录设备信息，确保为本人操作</Text>

        <View style={styles.infoBox}>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>登录设备</Text>
            <Text style={styles.infoValue}>{formatUserAgent(info?.userAgent)}</Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>登录 IP</Text>
            <Text style={styles.infoValue}>{info?.ipAddress || '未知'}</Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>剩余有效时间</Text>
            <Text style={styles.infoValue}>{formatCountdown(remainingSeconds)}</Text>
          </View>
        </View>
      </View>

      <View style={styles.actions}>
        <Pressable
          style={[styles.primaryBtn, isSubmitting && styles.btnDisabled]}
          onPress={handleConfirm}
          disabled={isSubmitting}
        >
          <Text style={styles.primaryBtnText}>
            {isSubmitting ? '确认中...' : '确认登录'}
          </Text>
        </Pressable>

        <Pressable
          style={styles.ghostBtn}
          onPress={handleCancel}
          disabled={isSubmitting}
        >
          <Text style={styles.ghostBtnText}>取消登录</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24, justifyContent: 'space-between', backgroundColor: '#fff' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14 },
  card: { marginTop: 48, gap: 12 },
  title: { fontSize: 22, fontWeight: '700', color: '#111', textAlign: 'center' },
  subText: { fontSize: 14, color: '#666', textAlign: 'center', lineHeight: 20 },
  infoBox: {
    marginTop: 16,
    padding: 16,
    borderRadius: 12,
    backgroundColor: '#f5f6f8',
    gap: 12,
  },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  infoLabel: { fontSize: 14, color: '#666' },
  infoValue: { fontSize: 14, fontWeight: '500', color: '#111', flexShrink: 1, textAlign: 'right' },
  actions: { gap: 12, marginBottom: 24 },
  primaryBtn: {
    backgroundColor: '#111',
    paddingVertical: 14,
    paddingHorizontal: 24,
    borderRadius: 12,
    alignItems: 'center',
  },
  btnDisabled: { opacity: 0.6 },
  primaryBtnText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  ghostBtn: {
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 12,
    alignItems: 'center',
  },
  ghostBtnText: { color: '#666', fontSize: 15 },
});
```

---

### 3.8 异常状态与边界处理清单

| 场景 | 服务端返回 | 移动端推荐处理 |
| --- | --- | --- |
| 扫描了非本系统二维码 | 无请求 | 本地 `parseQrLoginUrl` 拦截，提示「无法识别的二维码」并恢复扫码 |
| 手机端未登录或 Token 过期 | 本地无 Token 或 `/scan` / `/confirm` 返回 `401` | 清理本地 Token，跳转 App 登录页并保留 `redirect=/qr-login?requestId=...`，登录成功后自动跳回确认页 |
| 二维码已过期 | `/scan` 或 `/confirm` 返回 `404` | 禁用确认按钮，提示「二维码已过期，请在网页端刷新后重新扫描」 |
| 二维码已被其他设备扫描 | `/scan` 返回 `409` 或 `/confirm` / `/cancel` 返回 `403` | 提示「该二维码已被其他设备扫描」，引导在网页端刷新二维码 |
| 二维码已被确认、消费或取消 | `/scan` 返回 `409` 或 `/confirm` 返回 `404` | 提示「该二维码已失效」，引导返回重新扫码 |
| 功能已关闭或账号已被删除 | `/scan` 或 `/confirm` 返回 `403` | 展示服务端错误文案；若账号已删除则清理本地登录态 |
| 触发限速 | `429` + `resetTime` | 提示「操作过于频繁，请稍后再试」 |
| 入口动态控制 | `GET /api/settings` 中 `qr_login_enabled.value === false` | 可选：在 App 启动时拉取系统配置，若未启用则隐藏「扫一扫登录」入口 |

---

## 四、安全机制与设计要点

当前服务端与 Web 端实现已具备以下安全与一致性保障：

1. **发起端绑定（防截码冒领）**：`POST /generate` 通过服务端 `COOKIE_SECRET` 对 `requestId` 计算 HMAC-SHA256 轮询凭证 `pollToken`，仅写入发起端 `HttpOnly` Cookie（`qr_login_poll`）及响应体，不写入二维码内容。`GET /status/:requestId` 分别以 `crypto.timingSafeEqual` 校验 `X-QR-Poll-Token` 与 `qr_login_poll` Cookie（任一合法即放行）；非发起端请求无法领取或消费 `token`。
2. **一次性原子消费（防重放）**：发起端首次领走 `confirmed` 态的 `token` 时，服务端通过带条件的原子 `UPDATE` 将状态置为 `used` 并清空数据库 `token` 字段，同时清除 `qr_login_poll` Cookie；即使并发轮询或重复请求也无法二次获取 JWT。
3. **扫码归属锁定与原子状态流转**：`POST /scan`、`POST /confirm`、`POST /cancel` 均使用单条带状态与过期条件的原子 `UPDATE`，消除并发竞态；二维码被用户 A 扫描进入 `scanned` 后，仅用户 A 本人可确认或取消，防止他人劫持或误取消。
4. **全链路开关与鉴权校验**：`qr_login_enabled` 在 `/generate`、`/scan`、`/confirm` 均生效；`/scan`、`/confirm`、`/cancel` 统一要求有效 JWT 鉴权（`fastify.authenticate`）。
5. **Web 端完整状态反馈**：Web 端轮询与倒计时完整覆盖 `pending`、`scanned`、`confirmed`、`cancelled`、`expired`、`used` 状态，并具备多标签页 `X-QR-Poll-Token` 透传、并发轮询防重入和切换二维码丢弃旧响应的保护。

---

## 五、联调与自检清单

1. **开启服务端功能**：登录 Web 管理后台 →「设置 → 认证方式」→ 开启**扫码登录功能**（`qr_login_enabled = true`），并确认 `qr_login_timeout`（如 `300` 秒）与 `qr_login_url_prefix`（默认 `nodebbs://qr-login`）。
2. **网络连通性**：本地联调时，真机无法访问 `localhost`，请将 Expo 的 `EXPO_PUBLIC_API_BASE_URL` 设为开发机局域网地址（如 `http://192.168.x.x:7100/api`）或内网穿透 HTTPS 地址。
3. **测试 Deep Link 唤起**：
   ```bash
   # iOS 模拟器
   npx uri-scheme open "nodebbs://qr-login?requestId=<从Web端获取的64位requestId>" --ios

   # Android 模拟器 / 真机
   npx uri-scheme open "nodebbs://qr-login?requestId=<从Web端获取的64位requestId>" --android
   ```
4. **端到端验收用例**：
   - [ ] App 已登录 → 扫 Web 端二维码 → Web 端 2 秒内切换为「扫描成功，请在手机 App 上确认登录」→ App 展示正确 IP 与浏览器信息 → 点「确认登录」→ Web 端 2 秒内自动登录成功。
   - [ ] Web 端登录成功后，再次用同一 `requestId` 请求 `GET /api/auth/qr-login/status/:requestId` → 返回 `status: "used"` 且不含 `token`。
   - [ ] 不带 `qr_login_poll` Cookie / `X-QR-Poll-Token` 请求已确认的 `GET /status/:requestId` → 仅返回 `status: "confirmed"`，不返回 `token` 也不消费记录。
   - [ ] App 已登录 → 扫 Web 端二维码 → 点「取消登录」→ Web 端 2 秒内停止轮询并显示「已在手机端取消登录」与「刷新二维码」按钮。
   - [ ] 账号 A 扫码后，账号 B 尝试扫描/确认/取消同一 `requestId` → 分别被拒绝（`409` / `403`）。
   - [ ] App 未登录 → 系统相机扫码唤起 App → 自动跳登录页 → 登录后自动回到确认页并可完成确认。
   - [ ] 二维码超时过期 → 扫码或停留在确认页倒计时归零 → 按钮禁用并提示刷新二维码。
   - [ ] 扫描无关二维码 → 提示无法识别并允许继续扫描，不发起多余 API 请求。
