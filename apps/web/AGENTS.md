# apps/web 约定（Next.js App Router）

## 目录与导入

- **绝对导入**：应用源码内部统一使用 `@/` 别名（如 `@/components/ui/button`、`@/modules/forum/...`）。
- **页面与模块分离**：页面路由位于 `src/app/`，业务模块路由使用路由组 `src/app/(<name>)/...`；页面文件保持薄壳（取数 + 传参），展示与逻辑放在 `src/modules/<name>/`。
- **组件约定**：函数组件，文件名与导出用 `PascalCase.jsx`；通用组件在 `src/components/`，业务组件在 `src/modules/<name>/`。

## 数据获取与错误处理

- **客户端请求**：统一通过 `@/lib/api`（`api.js`）发起，不要引入 `swr` 或 `zod`（项目未安装）。`ApiClient` 会自动携带 Cookie 并广播 `unauthorized` / `user-banned` 事件；被封禁（`403` + `USER_BANNED`）由调用方 `catch` 弹唯一一条错误提示，不要重复弹 toast。
- **服务端数据**：Server Components 直接调用 `@/lib/server/*` 中的服务端取数函数。
- **用户反馈**：使用 `sonner`（`toast.error(...)` / `toast.success(...)`）。

## UI 与样式

- **样式体系**：Tailwind CSS v4 + shadcn/ui（Radix UI / `@base-ui/react`），类名合并统一使用 `@/lib/utils` 的 `cn()`，图标用 `lucide-react`。

## 论坛主题与前后台边界（关键约束）

- **编译期主题覆写（`FORUM_THEME`）**：
  - 论坛可覆写展示组件集中在 `src/modules/forum/ui/`，其内部及外部引用**必须使用 `@/modules/forum/ui/*` 绝对导入**（禁止改为相对路径），否则 `theme-swizzle.mjs` 生成的 Webpack/Turbopack 别名无法拦截。
  - 自定义主题位于 `src/modules/forum/themes/<name>/`，需包裹默认组件时使用 `@forum-ui-default/*` 别名。
  - 改动主题或 `modules/forum/ui/` 后运行 `pnpm theme:check` 校验。
- **前后台隔离**：用户端主题样式与定制严格限定在 `html[data-surface="forum"]`，不得污染管理后台（`/dashboard`，`html[data-surface="dashboard"]`）。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
