# apps/api 约定（Fastify 5 + Drizzle）

## 导入（最常见报错来源）

- **同层相对导入**：必须用相对路径，且**必须带 `.js` 后缀**（如 `import db from '../db/index.js';`，不能写 `../db`）。
- **跨 core/module 边界**：用子路径别名（定义在 `package.json` 的 `imports`）：
  - `#core/*` → `./src/*`
  - `#modules/*` → `./src/modules/*`

## 数据库（Drizzle ORM + PostgreSQL）

- 底座表定义在 `src/db/schema.js`；模块表在 `src/modules/<name>/db/schema.js`，并由前者末尾 `export *` re-export——否则 drizzle 看不到该表。
- **Schema 变更**：
  1. 修改 `apps/api` 中的 schema 文件。底座表改 `src/db/schema.js`；模块表改 `src/modules/<name>/db/schema.js`（并确保它被 `src/db/schema.js` 末尾 `export *`）。
  2. 运行 `pnpm db:generate`（如适用）或 `pnpm db:push` 同步。
  3. **除非绝对必要，绝不**手写裸 SQL。
- **排序字段命名**：
  - **显示顺序**：使用 `displayOrder`（integer, default 0），查询时用 `asc()` 排序（值越小越靠前）。
  - **优先级**：使用 `priority`（integer, default 0），查询时用 `desc()` 排序（值越大越靠前）。
  - 注意：已有表中存在 `position`、`order` 等历史命名，不做迁移，但**新建表必须遵循此规范**。

## 错误处理

- **响应格式**：
  - 成功：`reply.send({ data: ... })` 或直接返回对象。
  - 错误：`reply.code(400).send({ error: 'Message' })`。
- **异步处理器**：始终用 `async/await` + `try/catch`。
- **插件**：标准 HTTP 错误用 `@fastify/sensible`。
