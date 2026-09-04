# apps/web 约定（Next.js App Router）

- **框架细则**：Next.js App Router，Tailwind v4 工具类，shadcn/ui（Radix UI + Tailwind）。用 `cn()` 合并类名。
- **组件**：
  - **位置**：`src/components`（业务组件在 `src/modules/<name>/components`）。
  - **命名**：文件与导出用 PascalCase（如 `UserAvatar.jsx`）。
  - **形态**：函数组件。
- **导入**：
  - **绝对导入**：内部导入必须用 `@/` 别名。
  - **示例**：`import { Button } from '@/components/ui/button';`
  - **顺序**：外部库在前，内部组件在后。
- **数据获取**：客户端组件用 `swr` 或 `fetch`；服务端组件直接 async 调用。
- **页面位置**：页面文件**必须**放在 `src/app/` 下（Next.js 文件路由要求）。业务模块建议用路由组 `app/(<name>)/...`，页面只做取数 + 渲染，逻辑/视图 import 自 `@/modules/<name>`。

## 错误处理

- **用户反馈**：用 `sonner` 弹 toast 提示。
  - `toast.error('Something went wrong')`
- **逻辑**：异步操作包在 `try/catch` 中。
- **校验**：调用 API 前用 Zod（若可用）或手动校验。
