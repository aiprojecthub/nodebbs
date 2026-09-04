# NodeBBS Agent 开发指南

本文件为在 NodeBBS 代码库上工作的 AI agent 提供背景、约定与规范。

> **平台化架构**：代码分为「通用底座（core）」与「业务模块（modules）」两层，单向依赖。
> 论坛（forum）是当前唯一业务模块，是新增模块的范例。

## 🧩 平台化架构（Core + Modules）

目标：底座可复制，业务可插拔。复制底座 + 替换 `modules/<业务>` 即可生成新系统。

### 依赖方向（铁律）

```
modules/<业务>  ──►  core        （单向：模块依赖底座，底座不依赖模块）
```

底座**只在两个「组合根」**知晓模块，这是设计而非耦合：
- 后端 `apps/api/src/modules/index.js` —— 列出已启用模块的 Fastify 插件。
- 后端 `apps/api/src/db/schema.js` 末尾 —— `export *` 各模块 schema，作为 drizzle 的表组合入口。
- 前端 `apps/web/src/app/layout.js` —— 组合根布局，按需接线模块布局/Provider。

「底座」当前物理上就是 `apps/api/src/` 根（`plugins/`、`db/`、`services/`、`config/`、`utils/`、`constants/`、`extensions/`、底座 `routes/`）与 `apps/web/src/` 根（`components/`、`hooks/`、`contexts/`、`lib/`、`extensions/` 等）。**禁止**底座代码 import `modules/`（除上述组合根）。

### 路径别名（重要，覆盖默认 import 约定）

- **后端**：跨「底座/模块」边界的 import 用子路径别名（`apps/api/package.json` 的 `imports`）：
  - `#core/*` → `./src/*`（模块引用底座，如 `import db from '#core/db/index.js'`）
  - `#modules/*` → `./src/modules/*`
  - 底座内部、模块内部的同层 import 仍用相对路径 + `.js`。
- **前端**：统一 `@/*`（含 `@/modules/<业务>/...`）。

> 模块目录约定、新增/移除业务模块的完整流程 → 见 skill `add-module`。

## 🛠 构建与运行

- **Lint**：当前未配置全局 lint 命令。
- **测试**：没有自动化测试套件。**不要尝试运行测试。**
- 其余命令一律以各 `package.json` 的 `scripts` 为准。

## 🎨 代码风格与约定

- **语言**：纯 **JavaScript**（`.js`、`.jsx`）。**不使用 TypeScript**。
- **缩进**：**2 个空格**。
- **分号**：语句结尾**始终**加分号。
- **引号**：
  - **JavaScript**：单引号（`'string'`）。
  - **JSX 属性**：双引号（`<div className="...">`）。
- **尾逗号**：多行对象、数组、函数参数中使用。

> 前端细则见 `apps/web/CLAUDE.md`，后端细则见 `apps/api/CLAUDE.md`——在对应目录下工作时会自动加载。

## 📝 命名约定

- **文件**：
  - **React 组件**：`PascalCase.jsx`
  - **Hooks**：`useCamelCase.js`
  - **工具函数**：`camelCase.js`
  - **API 路由**：文件夹内 `kebab-case` 或 `index.js`。

## 🔄 Git 与版本控制

- **提交信息**：Semantic Commit Messages。
  - `feat: add new login page`
  - `fix: resolve hydration error`
  - `chore: update dependencies`
  - `docs: update readme`
- **分支**：从 `main` 切功能分支。

## 🤖 AI Agent 行为准则

1. **实现前先核实**：创建文件前务必检查是否已存在。
2. **遵守导入约定**：
   - `apps/web`：用 `@/`（含 `@/modules/<业务>/...`）。
   - `apps/api`：同层用相对路径 + `.js`；**跨 core/module 边界用别名** `#core/*`、`#modules/*`（见「🧩 平台化架构 › 路径别名」）。相对路径错误是最常见的报错来源。
3. **不用 TypeScript**：不要加类型或 interface，需要说明用 JSDoc。
4. **不跑测试**：不要尝试 `npm test` / `pnpm test`，会失败。
5. **Tailwind**：用 Tailwind v4 语法。v4 通常不需要 `tailwind.config.js`，但要看 `postcss.config.mjs`。
6. **图标**：用 `lucide-react`。

---
*由 AI Agent 为 AI Agent 编写。*
