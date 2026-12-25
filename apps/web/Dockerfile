# ============================================
# Turborepo Monorepo 多阶段构建 - Next.js Web
# ============================================
# 构建说明：
# 1. 必须从 monorepo 根目录构建
# 2. 使用 turbo prune 提取最小依赖集
# 3. 使用 --frozen-lockfile 确保构建可重复性
# 4. 支持 Next.js 构建时环境变量注入
# ============================================
FROM node:22-slim AS base
RUN corepack enable

# ============================================
# 阶段 1: 使用 turbo prune 提取依赖
# ============================================
FROM base AS pruner
WORKDIR /app

# 复制整个 monorepo（turbo prune 需要完整的 workspace 信息）
COPY . .

# 提取 nodebbs-web 应用及其依赖的最小子集
# --docker 选项会生成两个输出目录：
#   - out/json: 仅包含 package.json 文件（用于 Docker 层缓存优化）
#   - out/full: 包含完整的源代码和依赖
# 注意：使用 package.json 中的 "name" 字段值，不是目录名
# 锁定 turbo 版本，确保跨时间/跨环境构建可重复
RUN pnpm dlx turbo@2.9.6 prune nodebbs-web --docker

# ============================================
# 阶段 2: 安装所有依赖（构建时需要）
# ============================================
FROM base AS deps
WORKDIR /app

# 复制 prune 阶段生成的 package.json 文件
# 这一层会被 Docker 缓存，除非依赖发生变化
COPY --from=pruner /app/out/json/ .

# 复制 lockfile 和 workspace 配置
COPY --from=pruner /app/out/pnpm-lock.yaml ./pnpm-lock.yaml
COPY --from=pruner /app/out/pnpm-workspace.yaml ./pnpm-workspace.yaml

# 安装所有依赖（包括 devDependencies，构建时需要）
# 使用 --frozen-lockfile 确保构建可重复性
# pnpm 会自动处理 workspace 依赖，在根目录和各个包中创建 node_modules
RUN --mount=type=cache,id=pnpm,target=/root/.pnpm-store \
    pnpm install --frozen-lockfile --prefer-offline

# ============================================
# 阶段 3: 构建 Next.js 应用
# ============================================
FROM base AS builder
WORKDIR /app

# 环境变量
ENV NEXT_TELEMETRY_DISABLED=1

# 可覆盖的构建资源与源码主题选项
# 默认空（让 V8 / Next.js 根据物理资源自动设置，高配机器不受影响）
# 低配机器构建或启用源码级自定义主题时通过 --build-arg 传入，例如：
#   docker build --build-arg FORUM_THEME=my-brand --build-arg NODE_OPTIONS="--max-old-space-size=2048" --build-arg NEXT_BUILD_CPUS=2 .
# 经验值：内存给到机器可用内存的 75% 左右，避免 OOM 或频繁 GC
ARG NODE_OPTIONS=""
ARG NEXT_BUILD_CPUS=""
ARG FORUM_THEME="default"
ENV NODE_OPTIONS=$NODE_OPTIONS
ENV NEXT_BUILD_CPUS=$NEXT_BUILD_CPUS
ENV FORUM_THEME=$FORUM_THEME

# 先复制已安装依赖的目录结构（包括所有 node_modules）
COPY --from=deps /app/ ./

# 再复制 prune 的完整源代码（会覆盖上面的源文件，但保留 node_modules）
COPY --from=pruner /app/out/full/ ./

# 直接调用 next 二进制构建（已由 turbo prune 裁剪为单应用，省去外层 corepack / pnpm 常驻进程内存与下载开销）
# 注意：与 apps/web/package.json 中 scripts.build 保持同步；Next.js 会生成 standalone 输出到 apps/web/.next
RUN cd apps/web && exec ./node_modules/.bin/next build --webpack

# ============================================
# 阶段 4: 生产环境运行时（仅包含运行时文件）
# ============================================
FROM base AS runner
WORKDIR /app

# 设置环境变量
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3100
ENV HOSTNAME=0.0.0.0

# 创建非 root 用户（安全最佳实践）
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

# 复制 Next.js standalone 输出
# standalone 模式会自动包含所有必需的运行时依赖
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/static ./apps/web/.next/static

# 复制 public 静态文件到 standalone 期望的位置
# Next.js standalone 的 server.js 会在 apps/web/public 查找静态文件
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/public ./apps/web/public

# 切换到非 root 用户
USER nextjs

# 暴露端口
EXPOSE 3100

# 健康检查（探测轻量 /healthz 端点，避免触发完整首页 SSR）
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "require('http').get('http://localhost:3100/healthz', (r) => {process.exit(r.statusCode === 200 ? 0 : 1)})"

# 启动命令（standalone 模式会生成 server.js）
CMD ["node", "apps/web/server.js"]
