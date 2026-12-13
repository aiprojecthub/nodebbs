# NodeBBS Agent 开发指南

本文件为在 NodeBBS 代码库上工作的 AI agent 提供背景、约定与规范。

> **平台化架构**：代码分为「通用底座（core）」「可选能力扩展（extensions）」「业务模块（modules）」三层，单向依赖。
> 论坛（forum）是当前唯一业务模块，是新增模块的范例。

## 🧩 平台化架构（Core + Extensions + Modules）

目标：底座可复制，扩展按需开关，业务可插拔。复制底座 + 勾选 `extensions` + 替换 `modules/<业务>` 即可生成新系统。

### 依赖方向（铁律）

```
modules/<业务>  ──►  extensions/<扩展>  ──►  core   （严格单向，禁止反向 import）
modules/<业务>  ──────────────────────────►  core
```

底座**只在以下「组合根」**知晓扩展与模块，这是设计而非耦合：
- **后端扩展启停清单**：`apps/api/src/extensions/manifest.js`（`ENABLED_EXTENSIONS`，同时驱动 `extensions/index.js` 与 `scripts/init/index.js` Seeder）。
- **后端模块组合根**：`apps/api/src/modules/index.js` —— 列出已启用模块的 Fastify 插件。
- **后端 Schema 组合入口**：`apps/api/src/db/schema.js` 末尾 —— 显式按行 `export *` 各启用扩展与模块的 schema。
- **前端扩展组合根**：`apps/web/src/extensions/index.js`（`ENABLED_WEB_EXTENSIONS` + 菜单清单），配合 `server.js`（SSR 数据）、`client.js`（Provider/全局组件/插槽）与 `<ExtensionProviders>` / `<ExtensionSlot>` / `<ExtensionGate>`。
- **前端根布局**：`apps/web/src/app/layout.js` —— 仅挂载当前业务模块外壳与 `<ExtensionProviders>`。

**禁止**底座代码（`apps/api/src/{plugins,routes,services}`）反向 import `modules/` 或硬编码查询业务/扩展表；跨层协作一律通过底座标准扩展点（`plugins/registries.js`：`dashboardStats`、`sitemap`、`reports`、`oplogTargets`、`notificationEnricher`、`userLifecycle`、`roleLifecycle`，以及 `cleanup`、`moderation`、`eventBus`、`userEnricher.registerProfile`、`registerUserAnonymizeHook`）完成依赖反转。

### 常用校验与维护命令

- 校验前后端扩展清单一致性、依赖完整性、Schema 导出与核心边界：`pnpm ext:check`
- 复制底座新建项目后裁剪已停用扩展目录（默认 dry-run，加 `--apply` 生效）：`pnpm ext:prune` / `pnpm ext:prune -- --apply`
- 校验论坛源码主题元信息、覆写路径与前后台边界：`pnpm theme:check`

### 路径别名（重要，覆盖默认 import 约定）

- **后端**：跨「底座/模块」边界的 import 用子路径别名（`apps/api/package.json` 的 `imports`）：
  - `#core/*` → `./src/*`（模块引用底座，如 `import db from '#core/db/index.js'`）
  - `#modules/*` → `./src/modules/*`
  - 底座内部、模块内部的同层 import 仍用相对路径 + `.js`。
- **前端**：统一 `@/*`（含 `@/modules/<业务>/...`），论坛主题可覆写组件包裹默认实现时用 `@forum-ui-default/*`。

> 前后端专属约束分别维护在 `apps/web/AGENTS.md` 与 `apps/api/AGENTS.md`，在对应目录下工作时请一并遵守。

## 🛠 构建与运行

- **Lint**：当前未配置全局 lint 命令。
- **测试**：没有自动化测试套件。**不要尝试运行测试。**
- 其余命令一律以各 `package.json` 的 `scripts` 为准。

## 🎨 代码风格与命名

- **语言**：纯 **JavaScript**（`.js`、`.jsx`），**不使用 TypeScript**（不写类型注解或 interface，需补充说明用 JSDoc）。
- **格式**：2 空格缩进、语句末尾加分号、JS 用单引号、JSX 属性用双引号、多行对象/数组/参数保留尾逗号。
- **文件命名**：React 组件 `PascalCase.jsx`、Hooks `useCamelCase.js`、工具函数 `camelCase.js`、API 路由 `kebab-case` 或 `index.js`。
- **样式与图标**：Tailwind CSS v4（以 `postcss.config.mjs` 为准，无 `tailwind.config.js`）；图标统一用 `lucide-react`。

## 🔄 Git 与版本控制

- **提交信息**：Semantic Commit Messages（如 `feat: ...`、`fix: ...`、`chore: ...`、`docs: ...`）。
- **分支**：从 `main` 切功能分支。
