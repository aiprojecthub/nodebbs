# NodeBBS 环境变量参考手册

本文档汇总 NodeBBS 后端（`apps/api`）、前端（`apps/web`）以及 `nodebbs` CLI / Docker Compose 部署所读取的全部有效环境变量，并列出已废弃的历史变量与迁移说明。

---

## 一、最小必填清单

### 本地开发（非 Docker）

- **`apps/api/.env`**（模板：`apps/api/.env.example`）：`DATABASE_URL`、`JWT_SECRET`（其余均有默认值；如需启用缓存再配 `REDIS_URL`）
- **`apps/web/.env`**（模板：`apps/web/.env.example`）：`SERVER_API_URL=http://localhost:7100`

### Docker / `nodebbs` CLI 生产部署

- **根目录 `.env`**（由 `npx nodebbs` 自动生成并校验）：`POSTGRES_PASSWORD`、`REDIS_PASSWORD`、`JWT_SECRET`、`CORS_ORIGIN`（生产建议填写具体站点域名，避免 `*`）
- **Web 内部代理**：保持 `SERVER_API_URL=http://api:7100`（走 Docker 内网），无需任何 `NEXT_PUBLIC_*` 构建期变量。

---

## 二、后端服务（`apps/api`）

核心配置集中定义在 `apps/api/src/config/env.js`。

### 1. 基础服务与缓存

| 变量名 | 必填 | 默认值 | 说明 |
| :--- | :---: | :--- | :--- |
| `NODE_ENV` | 否 | `production` | 运行环境（`development` / `production`），决定日志级别（开发 `debug`、生产 `info`）、调试输出及外链/Webhook 安全校验策略 |
| `HOST` | 否 | `0.0.0.0` | Fastify 服务监听地址 |
| `PORT` | 否 | `7100` | Fastify 服务监听端口 |
| `TRUST_PROXY` | 否 | `loopback, linklocal, uniquelocal` | 反向代理信任策略；支持 `true`、`false`、非负整数跳数（如 `1`）或逗号分隔的可信代理网段/关键字，防止公网伪造 `X-Forwarded-For` |
| `REDIS_URL` | 否 | 未设置（可选） | Redis 连接串（如 `redis://default:password@redis:6379/0`），未配置时不启用 Redis |
| `USER_CACHE_TTL` | 否 | `120` | 用户角色、封禁状态等缓存过期时间（秒）；推荐开发环境 `30-60`，生产环境 `120-300` |
| `APP_NAME` | 仅 PM2 | 无 | 仅在 `apps/api/ecosystem.config.cjs` 中用于 PM2 进程命名（`${APP_NAME}-api`） |

### 2. 数据库与迁移

| 变量名 | 必填 | 默认值 | 说明 |
| :--- | :---: | :--- | :--- |
| `DATABASE_URL` | **是** | 无（缺失即抛错） | PostgreSQL 连接串，API 运行时、Drizzle 迁移与初始化种子脚本共用 |
| `DB_POOL_MAX` | 否 | `25` | PostgreSQL 连接池最大连接数（有效范围 `5–200`） |
| `DB_CONNECTION_TIMEOUT_MS` | 否 | `5000` | 数据库连接建立超时（毫秒，最小 `1000`） |
| `AUTO_MIGRATE` | 否 | `false` | 进程启动时是否自动执行待运行增量迁移；生产环境推荐保持 `false`，使用 `nodebbs upgrade` 或 `pnpm db:migrate` 显式升级 |
| `SKIP_MIGRATION_CHECK` | 否 | `false` | 跳过启动前数据库迁移完整性护栏检查（仅限紧急排障使用） |

### 3. 安全、Cookie 与 CORS

| 变量名 | 必填 | 默认值 | 说明 |
| :--- | :---: | :--- | :--- |
| `JWT_SECRET` | **生产必配** | 内置占位串 | JWT 签名密钥（建议用 `openssl rand -base64 32` 生成）；同时作为 `COOKIE_SECRET`、`ENCRYPTION_KEY`、`PAYMENT_SECRET_KEY` 未单独配置时的回退或派生种子 |
| `JWT_ACCESS_TOKEN_EXPIRES_IN` | 否 | `7d`（模板示例 `1y`） | Access Token 有效期，支持 `ms` 格式（如 `7d`、`30d`、`1y`） |
| `ENCRYPTION_KEY` | 否 | 从 `JWT_SECRET` 派生 | 应用级静态加密主密钥（AES-256-GCM），用于加密对象存储、OAuth、消息渠道等敏感配置 |
| `CORS_ORIGIN` | 否 | 未设置（开发态放行） | 允许跨域的来源列表；支持 `*`、`false`（禁用）或逗号分隔域名与通配符（如 `https://example.com,https://*.example.com`） |
| `COOKIE_SECRET` | 否 | 回退 `JWT_SECRET` | Cookie 签名及 OAuth / 扫码登录态 HMAC 密钥 |
| `COOKIE_SECURE` | 否 | 按请求协议自动判定 | 是否强制 Cookie 附带 `Secure` 属性；前置 HTTPS 反向代理或 CDN 时建议设为 `true` |
| `COOKIE_SAMESITE` | 否 | `lax` | Cookie `SameSite` 策略（`lax` / `strict` / `none`） |
| `COOKIE_DOMAIN` | 否 | 未设置（当前域） | 跨子域名共享登录态时设置主域名（如 `.example.com`） |

### 4. 存储与支付扩展

| 变量名 | 必填 | 默认值 | 说明 |
| :--- | :---: | :--- | :--- |
| `STORAGE_LOCAL_DIR` | 否 | `apps/api/uploads` | 本地存储驱动的上传文件根目录（`apps/api/src/plugins/storage/providers/local.js`）；Docker 下默认挂载到 `/app/apps/api/uploads` |
| `PAYMENT_SECRET_KEY` | 否 | 从 `JWT_SECRET` 派生 | 支付扩展渠道密钥加密主种子（HKDF 派生，见 `apps/api/src/extensions/payment/crypto.js`） |
| `PAYMENT_NOTIFY_BASE_URL` | 否 | 空 | 支付异步通知 Webhook 的公网基地址（如 `https://example.com`）；优先级低于管理后台渠道配置的 `notifyBaseUrl`，高于请求头自动推导 |

---

## 三、前端服务（`apps/web`）

### 1. 运行时变量

| 变量名 | 必填 | 默认值 | 说明 |
| :--- | :---: | :--- | :--- |
| `SERVER_API_URL` | **是** | proxy 兜底 `http://localhost:7100`，SSR 无默认值会抛错 | 后端 API 内网/本机地址（本地开发 `http://localhost:7100`，Docker 内 `http://api:7100`）；同时供 `apps/web/src/lib/api-url.js`（SSR）与 `apps/web/src/proxy.js`（客户端 `/api`、`/uploads`、`/docs/json` 代理转发）使用 |
| `PORT` | 否 | `3100` | Web 服务监听端口，同时用于 `apps/web/src/app/[...slug]/route.js` 自定义页面内部回环渲染 |
| `APP_NAME` | 仅 PM2 | 无 | 仅在 `apps/web/ecosystem.config.cjs` 中用于 PM2 进程命名（`${APP_NAME}-dash`） |
| `NODE_ENV` | 否 | 由 Next.js / Dockerfile 控制 | 控制开发态错误堆栈展示等行为 |

### 2. 编译构建期变量（`next build` / `docker build --build-arg`）

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `FORUM_THEME` | `default` | 编译期源码级论坛主题名（对应 `apps/web/src/modules/forum/themes/<name>`），详见 [FORUM_THEME_DEVELOPMENT.md](./FORUM_THEME_DEVELOPMENT.md) |
| `NEXT_BUILD_CPUS` | 空（自动钳制） | 低配服务器或 Docker 构建时限制并发 worker 数（自动钳制不超过 `availableParallelism - 1`，且 ≤2.5GB 内存强制回落为 `1`） |
| `NEXT_WEBPACK_CACHE` | 本地开启 / Docker `false` | 设为 `false` 时禁用生产构建的 Webpack 文件缓存，省去一次性容器构建中的内存驻留与 `.pack` 序列化峰值 |
| `NODE_OPTIONS` | 空（低配自动护栏） | 透传给 Node 构建进程的参数；未显式传入 `--max-old-space-size` 时，≤2.5GB 内存自动设为 `1280`、≤4.5GB 自动设为 `2048`、高配不限 |

---

## 四、Docker / `nodebbs` CLI 部署专用变量

以下变量仅用于 `nodebbs` CLI 与 Docker Compose 编排（不直接被应用代码读取）：

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `COMPOSE_PROJECT_NAME` | `nodebbs` | 同机多实例部署时的 Docker 容器、网络、数据卷隔离前缀 |
| `APP_NAME` | `nodebbs` | CLI 菜单与日志中展示的项目名称（不参与 Docker 资源隔离） |
| `DEPLOY_MODE` | 自动探测 | 显式指定部署模式：`source`（源码构建）/ `image`（远程镜像）/ `offline`（离线包） |
| `DEPLOY_ENV` | `production` | 默认运行环境：`production` / `lowmem` / `default`（由 `nodebbs env switch` 维护） |
| `BIND_HOST` | `0.0.0.0` | 宿主机端口绑定地址；前置本机 Nginx / Caddy 反代时建议设为 `127.0.0.1` |
| `API_PORT` / `WEB_PORT` | `7100` / `3100` | 宿主机对外映射的 API 与 Web 端口 |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | `postgres` / 必填 / `nodebbs` | PostgreSQL 容器初始化参数，自动拼装为 API 容器的 `DATABASE_URL` |
| `REDIS_PASSWORD` | 必填 | Redis 容器认证密码，自动拼装为 API 容器的 `REDIS_URL` |
| `TZ` | `Asia/Shanghai` | 容器时区 |
| `API_IMAGE` / `WEB_IMAGE` | `ghcr.io/aiprojecthub/nodebbs-{api,web}:latest` | 镜像部署模式下使用的远程镜像地址与版本标签 |
| `BUILD_NODE_OPTIONS` | 空 | 源码构建模式透传给 `apps/web/Dockerfile` 的 `NODE_OPTIONS` 构建参数 |
| `API_NODE_OPTIONS` / `WEB_NODE_OPTIONS` | `prod`: `512MB` / `lowmem`: `384MB` | 覆盖生产与低内存 Compose 模板中容器运行时的 `NODE_OPTIONS` |

---

## 五、已废弃变量与迁移说明

以下变量已从代码库中移除或不再读取，可从旧版 `.env`、Docker Compose 与 CI/CD 配置中直接删除：

| 废弃变量 | 历史用途 | 当前替代方案 |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_API_URL` | 构建期注入浏览器端的 API 地址（导致同一镜像无法跨环境复用且引入跨域问题） | 客户端统一请求同源相对路径，运行时通过 `apps/web/src/proxy.js` 代理至 `SERVER_API_URL` |
| `NEXT_PUBLIC_APP_URL` | 构建期注入的前端公网站点 URL（曾用于 OAuth 回调提示等） | 前端动态读取 `window.location.origin`；SEO / 社交分享站点域名改在管理后台系统设置 `site_url` 中配置 |
| `APP_URL` | 旧版部署模板中的前端根地址 | 同上，应用代码不再读取 |
| `API_URL` | 旧版 Web SSR 服务端接口地址及早期支付回调兜底 | Web 端改用 `SERVER_API_URL`；支付异步通知地址改用后台渠道配置 `notifyBaseUrl` 或环境变量 `PAYMENT_NOTIFY_BASE_URL` |
| `LOG_LEVEL` | 旧版 `apps/api/ecosystem.config.cjs` 预留字段（后端未读取） | 后端日志级别由 `NODE_ENV` 自动决定（`development` 为 `debug`，其余为 `info`） |

---

## 六、设计说明

1. **为什么不再使用 `NEXT_PUBLIC_*`？**
   Next.js 在 `next build` 阶段会将 `NEXT_PUBLIC_*` 静态内联进客户端 JS。改为相对路径 + 运行时 `proxy.js` 转发 `SERVER_API_URL` 后，同一个 Docker 镜像无需重建即可部署到任意域名与环境，并天然避免浏览器端前后端跨域问题。
2. **密钥派生关系**
   未单独配置 `ENCRYPTION_KEY`、`PAYMENT_SECRET_KEY` 或 `COOKIE_SECRET` 时，后端均会回退或通过 HKDF 从 `JWT_SECRET` 派生隔离密钥。因此**生产环境请务必设置高强度且长期稳定的 `JWT_SECRET`**，变更它会导致既有 Token 失效及已加密的第三方配置无法解密（如需独立轮换，请显式配置 `ENCRYPTION_KEY` / `PAYMENT_SECRET_KEY`）。
