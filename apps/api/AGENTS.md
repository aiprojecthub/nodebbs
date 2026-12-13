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
- **Schema 变更流程**：修改 schema 后运行 `pnpm db:push`（开发环境）或 `pnpm db:generate` / `pnpm db:migrate` 同步；除非绝对必要，不手写裸 SQL。
- **排序字段命名**：
  - **显示顺序**：`displayOrder`（integer, default `0`），按 `asc()` 排序（值越小越靠前）。
  - **优先级**：`priority`（integer, default `0`），按 `desc()` 排序（值越大越靠前）。
  - 历史表中的 `position`、`order` 保持不动，**新建表必须遵循此规范**。

## 路由与错误处理

- **响应格式**：
  - 成功：直接返回对象或 `reply.send({ data: ... })`（与同组路由保持一致）。
  - 错误：统一使用 `return reply.code(4xx/5xx).send({ error: '中文错误说明' })`，确保前端 `ApiClient` 能统一读取 `error` 字段（不混用 `reply.badRequest()` 等 `@fastify/sensible` 默认格式）。
- **扩展校验**：改动扩展启停、依赖或 schema 导出后，在仓库根目录运行 `pnpm ext:check`。
