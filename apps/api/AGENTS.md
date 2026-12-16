# apps/api 约定（Fastify 5 + Drizzle）

## 导入规则（最常见报错来源）

- **同层相对导入**：必须使用相对路径且**必须带 `.js` 扩展名**（如 `import db from '../db/index.js';`，禁止省略 `.js`）。
- **跨层导入**：跨 `core` / `modules` 边界使用 `package.json` 的 `imports` 子路径别名：
  - `#core/*` → `./src/*`
  - `#modules/*` → `./src/modules/*`
- **依赖方向**：`core`（`src/{plugins,routes,services}`）禁止反向 import `modules/` 或直接查询业务表，跨层协作通过 `src/plugins/registries.js` 扩展点完成。

## 数据库（Drizzle ORM + PostgreSQL）

- **Schema 位置与加载顺序**：
  - 底座表定义在 `src/db/schema.js`；扩展表在 `src/extensions/<name>/schema.js`；模块表在 `src/modules/<name>/db/schema.js`。
  - 所有启用扩展与模块的 schema 必须在 `src/db/schema.js` **末尾** `export *` re-export，否则 Drizzle 不可见。
  - **禁止上移模块 schema 的 `export *`**：模块 schema 会反向引用 `#core/db/schema.js` 中的 `users` 等底座表，必须放在底座表定义之后以避免 ESM 循环依赖初始化报错。
- **Schema 变更与平滑迁移流程（重要）**：
  - `src/db/migrations/` 为常规增量迁移目录（v3.0.0 起步为空）；修改任何 `schema.js` 时，**必须**在此目录新增一条幂等迁移脚本（`YYYYMMDD_NNN_<name>.sql` 或 `.js`，声明 `@version`、`@scope`、`@description`），严禁单版本内直接删列/删表（遵循 Expand → Backfill → Contract）。
  - `src/db/upgrades/<name>/` 为完全自包含的可选大版本升级插件（如 `v2-to-v3`），按真实表结构特征自动探测触发；日后剥离或二开不需要老版本迁移时，直接 `rm -rf apps/api/src/db/upgrades` 即可零改动、零残留生效。
  - 开发/全新空库或二开项目可直接使用 `pnpm db:push`（无待执行增量迁移时启动护栏自动放行，零打扰），生产与跨版本升级一律执行 `pnpm db:migrate`（支持 `--status`、`--dry-run`、`--baseline`）。
  - API 启动默认内置迁移完整性护栏，仅在空库、命中可选升级插件或存在未执行增量迁移时阻断启动；如需容器自动迁移可配置 `AUTO_MIGRATE=true`。
- **排序字段命名**：
  - **显示顺序**：`displayOrder`（integer, default `0`），按 `asc()` 排序（值越小越靠前）。
  - **优先级**：`priority`（integer, default `0`），按 `desc()` 排序（值越大越靠前）。
  - 历史表中的 `position`、`order` 保持不动，**新建表必须遵循此规范**。

## 路由与错误处理

- **响应格式**：
  - 成功：直接返回对象或 `reply.send({ data: ... })`（与同组路由保持一致）。
  - 错误：统一使用 `return reply.code(4xx/5xx).send({ error: '中文错误说明' })`，确保前端 `ApiClient` 能统一读取 `error` 字段（不混用 `reply.badRequest()` 等 `@fastify/sensible` 默认格式）。
- **扩展校验**：改动扩展启停、依赖或 schema 导出后，在仓库根目录运行 `pnpm ext:check`。
