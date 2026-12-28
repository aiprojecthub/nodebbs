import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PHASE_PRODUCTION_BUILD } from 'next/constants.js';
import { applyBuildResourceGuardrails } from './build-resources.mjs';
import { resolveForumThemeSwizzles } from './theme-swizzle.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * @param {string} phase
 * @returns {import('next').NextConfig}
 */
export default function createNextConfig(phase) {
  const isProductionBuild = phase === PHASE_PRODUCTION_BUILD;

  // 仅在生产构建期启用内存与并发自适应护栏，避免污染 next dev 或裸机 PM2 (next start) 运行时环境
  const { effectiveBuildCpus } = isProductionBuild
    ? applyBuildResourceGuardrails()
    : { effectiveBuildCpus: null };

  const disableWebpackCache =
    isProductionBuild && process.env.NEXT_WEBPACK_CACHE === 'false';

  // 编译期源码级论坛主题 Swizzling（通过 FORUM_THEME=<name> 激活，默认 default）
  const swizzle = resolveForumThemeSwizzles(__dirname, process.env.FORUM_THEME);
  if (swizzle.active && !process.env.NEXT_PRIVATE_BUILD_WORKER) {
    console.log(
      `[ForumTheme] 已启用源码主题 "${swizzle.themeName}"，覆写 ${swizzle.overrides.length} 个组件`,
    );
  }

  const needCustomWebpack = swizzle.active || disableWebpackCache;

  return {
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
    // 关闭构建期客户端与预渲染 SourceMap，降低编译与静态页生成阶段的内存占用
    productionBrowserSourceMaps: false,
    enablePrerenderSourceMaps: false,
    // 代理逻辑已迁移至 src/proxy.js，以支持 Docker 运行时环境变量动态注入

    // Turbopack 别名映射（供 next dev --turbopack 使用）
    turbopack: {
      resolveAlias: swizzle.turbopackAliases,
    },

    // Webpack 钩子（仅在启用自定义源码主题或生产构建显式关闭缓存时挂载）
    ...(needCustomWebpack
      ? {
          webpack: (config, { dev }) => {
            if (swizzle.active) {
              config.resolve = config.resolve || {};
              config.resolve.alias = {
                ...(config.resolve.alias || {}),
                ...swizzle.webpackAliases,
              };
            }
            // Docker 一次性构建不保留 .next/cache，关闭 Webpack 文件缓存可消除数百 MB 缓存驻留与 .pack 序列化峰值
            if (!dev && disableWebpackCache) {
              config.cache = false;
            }
            return config;
          },
        }
      : {}),

    // 增加中间件请求体大小限制，支持大文件上传
    experimental: {
      proxyClientMaxBodySize: '100mb',
      serverSourceMaps: false,
      // 在独立短生命周期 worker 中串行编译 server / edge-server / client，每个阶段结束后销毁进程归还内存
      // 显式开启以防挂载自定义 webpack 钩子时被 Next.js 自动回退为单进程编译
      webpackBuildWorker: true,
      // 降低 Webpack 生产构建时的峰值内存占用
      webpackMemoryOptimizations: true,
      // 低配服务器或 Docker 构建时限制并发 worker 数，避免内存打满卡死
      ...(effectiveBuildCpus !== null
        ? {
            cpus: effectiveBuildCpus,
            workerThreads: false,
          }
        : {}),
      // Next.js 默认已优化 lucide-react / date-fns 等，这里补齐项目实际从根入口导入的 barrel 包
      optimizePackageImports: [
        'framer-motion',
        '@dnd-kit/core',
        '@dnd-kit/sortable',
        'react-day-picker',
      ],
    },
  };
}
