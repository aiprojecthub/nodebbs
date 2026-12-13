# NodeBBS 论坛主题定制与开发指南

NodeBBS 采用**渐进式三层主题定制体系**，所有定制均严格限定在用户端界面（`html[data-surface="forum"]`），管理后台（`/dashboard`，`html[data-surface="dashboard"]`）始终保持中立风格与安全逃生舱，不会因前台主题或自定义 CSS 异常而无法管理站点。

---

## 一、三层主题体系概览

| 层级 | 适用人群 | 部署方式 | 核心能力 |
| :--- | :--- | :--- | :--- |
| **L1：可视化外观工作台** | 普通站长（零代码） | 运行时生效（Docker 零重建） | 6 套一键模板、品牌色 OKLCH 自动派生、圆角/宽幅/字体、4 种卡片材质、4 种背景纹理、顶部/左侧导航、4 种列表形态、公告条/Hero/自定义导航/多列页脚、右侧实时预览 |
| **L2：声明式主题包与作用域 CSS** | 懂 CSS 的站长 / 主题作者 | 运行时生效（JSON 导入导出） | 基于稳定 `data-nb` 语义选择器的自由 CSS 改写、shadcn/tweakcn 变量导入、`nodebbs-theme/v2` JSON 主题包分享 |
| **L3：源码级 Swizzling 主题** | 前端开发者 / 企业二开 | 编译期生效（`FORUM_THEME`） | 按文件覆写任意 React View / Layout / Component，其余文件自动回退默认实现，平滑同步上游升级 |

> 应急恢复：若站长自定义 CSS 导致前台显示异常，可直接访问 `/dashboard/appearance` 修复，或在任意前台页面附加 `/?safe_theme=1` 临时禁用自定义 CSS。

---

## 二、L2 稳定语义选择器参考（`data-nb`）

站长自定义 CSS 会自动限定在 `html[data-surface="forum"]` 作用域下（服务端拦截 `</style>`、`@import`、`<script>` 等不安全语法）。推荐针对以下稳定 `data-nb` 选择器编写样式，避免依赖易变的 Tailwind 工具类名：

| 选择器 | 对应区域 |
| :--- | :--- |
| `[data-nb="app-shell"]` | 用户端整页外壳（含背景底色与背景纹理） |
| `[data-nb="announcement"]` | 顶部全局公告条（含 `data-nb-announcement-style`） |
| `[data-nb="header"]` | 前台顶部导航栏（含 `data-nb-header-style`） |
| `[data-nb="top-nav"]` | 顶部水平导航模式下的主菜单 |
| `[data-nb="page-layout"]` | 主内容区框架（含 `data-nb-nav="sidebar\|top"`） |
| `[data-nb="nav-sidebar"]` | 左侧常驻导航栏 |
| `[data-nb="right-sidebar"]` | 列表页右侧边栏 |
| `[data-nb="right-sidebar-guest"]` / `-about` / `-tags` / `-stats` | 右侧栏各功能卡片 |
| `[data-nb="hero"]` | 首页欢迎横幅 |
| `[data-nb="home-categories"]` / `[data-nb="home-category-card"]` | 首页精选版块宫格 |
| `[data-nb="topic-feed"]` | 话题列表容器（含 `data-nb-density="card\|compact\|comfortable\|grid"`） |
| `[data-nb="topic-card"]` | 单条话题卡片（置顶带 `[data-nb-pinned="true"]`） |
| `[data-nb="categories-grid"]` / `[data-nb="category-card"]` | 版块导航网格与版块卡片 |
| `[data-nb="category-header"]` | 版块详情页头 |
| `[data-nb="topic-detail"]` / `[data-nb="topic-sidebar"]` | 话题详情主区域与右侧栏 |
| `[data-nb="footer"]` / `[data-nb="footer-columns"]` | 全局页脚与多列门户区 |

---

## 三、L3 源码级 Swizzling 主题开发

### 1. 工作原理

前台所有页面路由（`apps/web/src/app/(main)/**`）均为薄壳取数层，所有展示组件集中位于 `apps/web/src/modules/forum/ui/`，且内部统一使用 `@/modules/forum/ui/*` 绝对导入。

构建或开发时通过环境变量 `FORUM_THEME=<name>` 激活 `apps/web/src/modules/forum/themes/<name>/` 目录下的同名文件：
- `apps/web/next.config.mjs` 通过 `apps/web/theme-swizzle.mjs` 自动生成 **Webpack 与 Turbopack 双端别名**；
- 仅需编写想改动的组件文件，其余组件自动回退到默认 `modules/forum/ui/`；
- 可使用 `@forum-ui-default/*` 导入默认组件，实现 **Wrap（包裹增强）** 而非整文件复制，大幅降低同步上游的维护成本。

### 2. 快速上手

```bash
# 1. 创建新主题脚手架（可选 --example 生成包裹示例）
pnpm theme:create acme --example

# 2. 查看全部可覆写组件清单
pnpm theme:swizzle acme

# 3. 以 Wrap 模式覆写话题卡片（推荐）
pnpm theme:swizzle acme components/TopicCard --wrap

# 4. 或以 Eject 模式完整复制源码覆写顶栏
pnpm theme:swizzle acme globals/Header

# 5. 校验主题配置、覆写路径与前后台边界
pnpm theme:check acme

# 6. 启动开发服务器（Turbopack）
FORUM_THEME=acme pnpm dev

# 7. 生产构建（Webpack）或 Docker 构建
FORUM_THEME=acme pnpm --filter nodebbs-web build
docker build --build-arg FORUM_THEME=acme -f apps/web/Dockerfile .
```

### 3. 核心可覆写契约与 Headless Hooks

开发者重写 View 或 Component 时，可直接复用以下无头逻辑与上下文，无需重复编写接口请求或状态管理：

| 类别 | 可覆写路径（相对于 `modules/forum/ui/`） | 可复用的 Headless Hooks / Context |
| :--- | :--- | :--- |
| **全局壳层** | `layouts/AppLayout.jsx`, `layouts/AppShellFrame.jsx`, `layouts/PageLayout.jsx`, `layouts/SidebarLayout.jsx`, `globals/Header.jsx`, `globals/Footer.jsx` | `useForumTheme()`, `useAuth()`, `useSettings()`, `usePermission()` |
| **列表浏览** | `views/HomeView.jsx`, `views/CategoryView.jsx`, `views/CategoriesView.jsx`, `views/TagView.jsx`, `views/TagsView.jsx`, `views/RankView.jsx`, `components/TopicFeed.jsx`, `components/TopicCard.jsx`, `components/RightSidebar.jsx`, `components/NavSidebar.jsx` | `useForumTheme()`, `@/modules/forum/components/topic/TopicList`, `@/modules/forum/components/topic/TopicSortTabs` |
| **话题详情与发帖** | `views/TopicView.jsx`, `views/CreateTopicView.jsx`, `components/topic/*`（`TopicContent`, `ReplySection`, `ReplyList`, `ReplyItem`, `ReplyForm`, `TopicSidebar`, `TopicActions`, `TopicSkeleton` 等） | `useTopic()` (`@/modules/forum/contexts/TopicContext`), `useTopicDetail`, `useReplyList`, `useReplyItem`, `useReplyForm`, `useTopicActions`, `useTopicForm` |
| **搜索与用户主页** | `views/SearchView.jsx`, `components/search/*`, `views/UserView.jsx`, `components/user/*` | `useSearch()`, `useUserProfile()`, `useUserActivity()` |

### 4. 主题辅助目录约定

在自定义主题中新增的私有组件或工具函数请放入 `_components/`、`helpers/`、`lib/`、`utils/` 或 `styles/` 目录，例如：
`apps/web/src/modules/forum/themes/acme/_components/CustomLogo.jsx`

`pnpm theme:check` 会将其识别为合法辅助文件而非误报孤立覆写。
