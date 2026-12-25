import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveForumThemeSwizzles } from './theme-swizzle.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const buildCpus = Number.parseInt(process.env.NEXT_BUILD_CPUS || '', 10);

// 编译期源码级论坛主题 Swizzling（通过 FORUM_THEME=<name> 激活，默认 default）
const swizzle = resolveForumThemeSwizzles(__dirname, process.env.FORUM_THEME);
if (swizzle.active && !process.env.NEXT_PRIVATE_BUILD_WORKER) {
  console.log(
    `[ForumTheme] 已启用源码主题 "${swizzle.themeName}"，覆写 ${swizzle.overrides.length} 个组件`
  );
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**', // 匹配所有域名
      },
      {
        protocol: 'http',
        hostname: '**',
      },
    ],
  },
  // 启用 standalone 输出模式，用于 Docker 部署
  output: 'standalone',
  // 代理逻辑已迁移至 src/proxy.js，以支持 Docker 运行时环境变量动态注入

  // Turbopack 别名映射（供 next dev --turbopack 使用）
  turbopack: {
    resolveAlias: swizzle.turbopackAliases,
  },

  // Webpack 别名映射（仅在启用自定义源码主题时挂载；默认主题已由 jsconfig.json 提供 @forum-ui-default/*）
  ...(swizzle.active
    ? {
        webpack: (config) => {
          config.resolve = config.resolve || {};
          config.resolve.alias = {
            ...(config.resolve.alias || {}),
            ...swizzle.webpackAliases,
          };
          return config;
        },
      }
    : {}),

  // 增加中间件请求体大小限制，支持大文件上传
  experimental: {
    proxyClientMaxBodySize: '100mb',
    // 在独立短生命周期 worker 中串行编译 server / edge-server / client，每个阶段结束后销毁进程归还内存
    // 显式开启以防自定义源码主题挂载 webpack 钩子时被 Next.js 自动回退为单进程编译
    webpackBuildWorker: true,
    // 降低 Webpack 生产构建时的峰值内存占用
    webpackMemoryOptimizations: true,
    // 低配服务器或 Docker 构建时通过 NEXT_BUILD_CPUS 限制并发 worker 数，避免内存打满卡死
    ...(Number.isInteger(buildCpus) && buildCpus > 0
      ? {
          cpus: buildCpus,
          workerThreads: false,
        }
      : {}),
    // Next.js 默认已优化 lucide-react / date-fns 等，这里补齐项目在用但不在默认列表的 barrel 包
    optimizePackageImports: [
      'framer-motion',
      '@dnd-kit/core',
      '@dnd-kit/sortable',
    ],
  },
};

export default nextConfig;
