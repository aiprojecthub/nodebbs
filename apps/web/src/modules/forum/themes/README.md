# 源码级论坛主题目录（Swizzling Themes）

本目录用于存放面向深度二开者的源码级前台主题。每个子目录即一套独立主题，**仅覆写用户端论坛 UI（`src/modules/forum/ui/`），不影响管理后台（`/dashboard`）与核心业务逻辑**。

## 目录规范

```text
apps/web/src/modules/forum/themes/
└── my-brand/
    ├── theme.json                 # 主题元信息（name, version, extends, description）
    ├── globals/
    │   └── Header.jsx             # 仅覆写顶栏
    ├── components/
    │   └── TopicCard.jsx          # 仅覆写话题卡片
    └── _components/               # 主题内部私有辅助组件（不触发 Swizzling）
        └── BrandBadge.jsx
```

未在主题目录中声明的文件会自动回退到 `src/modules/forum/ui/` 的默认实现，便于同步上游主分支更新时避免合并冲突。

## 常用命令

```bash
# 创建主题脚手架
pnpm theme:create my-brand --example

# 查看所有可覆写组件
pnpm theme:swizzle my-brand

# 包裹方式覆写（推荐：通过 @forum-ui-default/* 复用默认组件）
pnpm theme:swizzle my-brand components/TopicCard --wrap

# 完整复制源码覆写
pnpm theme:swizzle my-brand globals/Header

# 校验主题结构与边界规范
pnpm theme:check my-brand

# 本地开发 / 生产构建 / Docker 构建
FORUM_THEME=my-brand pnpm dev
FORUM_THEME=my-brand pnpm --filter nodebbs-web build
docker build --build-arg FORUM_THEME=my-brand -f apps/web/Dockerfile .
```

完整指南见 [FORUM_THEME_DEVELOPMENT.md](../../../../../../docs/FORUM_THEME_DEVELOPMENT.md)。
