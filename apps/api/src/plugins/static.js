import fp from 'fastify-plugin';
import fastifyStatic from '@fastify/static';
import path from 'path';
import {
  createIPX,
  createIPXNodeHandler,
  HTTPError,
  ipxFSStorage,
  parseIPXURL,
  WEB_INPUT_FORMATS,
} from 'ipx';
import { resolveLocalUploadsDir } from './storage/providers/local.js';

const uploadsDir = resolveLocalUploadsDir();
const UPLOADS_PREFIX = '/uploads';
const UPLOADS_PREFIX_RE = /^\/uploads(?=\/|$)/;

// 创建 IPX 实例，指定 uploads 目录为存储源 https://github.com/unjs/ipx
const ipx = createIPX({
  storage: ipxFSStorage({
    dir: uploadsDir,
  }),
  // 基于文件魔数预检，仅允许常见 Web 图片输入格式进入处理管线
  allowedInputFormats: WEB_INPUT_FORMATS,
  sharpOptions: {
    autoOrient: true,
  },
});

const CORE_STATIC_TYPES = ['assets', 'avatars'];
// 早期版本（v2 目录统一改为复数前）底座公开目录名，仅用于静态文件与 IPX 只读兼容，不开放新上传
const CORE_LEGACY_STATIC_TYPES = ['common', 'site', 'avatar'];
const ALWAYS_BLOCKED_DIRS = new Set(['.tmp', 'attachments']);
const SANDBOX_CSP_EXTS = new Set(['.svg', '.html', '.htm', '.xhtml', '.xml', '.js', '.mjs']);
const FORCE_ATTACHMENT_EXTS = new Set(['.html', '.htm', '.xhtml', '.xml']);

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 归一化并校验单个一级静态目录名（拒绝路径分隔符、空字节与 `.`/`..`）
 * @param {unknown} dir
 * @returns {string}
 */
function normalizeStaticDirName(dir) {
  if (typeof dir !== 'string') return '';
  const lower = dir.trim().toLowerCase();
  if (
    !lower
    || lower === '.'
    || lower === '..'
    || lower.includes('/')
    || lower.includes('\\')
    || lower.includes('\0')
  ) {
    return '';
  }
  return lower;
}

/**
 * 归一化并校验 IPX 资源路径，防止经由 `..%2f` 等编码路径穿越读取白名单之外的目录（如私有分类）
 * @param {string} rawId
 * @param {Set<string>} allowedTypes
 * @param {(dir: string) => boolean} [isPrivateDir]
 * @returns {string}
 */
function sanitizeAllowedUploadId(rawId, allowedTypes, isPrivateDir) {
  if (!rawId || rawId.includes('\\') || rawId.includes('\0')) {
    throw new HTTPError({
      statusCode: 403,
      statusText: 'IPX_FORBIDDEN_PATH',
      message: 'Forbidden resource path',
    });
  }

  const normalized = path.posix.normalize(rawId).replace(/^\/+/, '');
  const segments = normalized.split('/').filter(Boolean);
  const firstLower = segments[0]?.toLowerCase() || '';

  if (
    segments.length < 2
    || segments.some((segment) => segment === '.' || segment === '..')
    || ALWAYS_BLOCKED_DIRS.has(firstLower)
    || !allowedTypes.has(firstLower)
    || (typeof isPrivateDir === 'function' && isPrivateDir(firstLower))
  ) {
    throw new HTTPError({
      statusCode: 403,
      statusText: 'IPX_FORBIDDEN_PATH',
      message: 'Forbidden resource path',
    });
  }

  return segments.join('/');
}

/**
 * 静态文件服务插件
 * 支持图片处理和静态资源服务，依据上传分类 visibility 自动放行公开目录并阻断私有目录及 .tmp
 */
async function staticPlugin(fastify, options) {
  const uploadCategories = Array.isArray(options?.uploadCategories) ? options.uploadCategories : [];
  const extraTypes = Array.isArray(options?.staticTypes) ? options.staticTypes : [];

  // 私有目录集合（全小写比较，防止大小写不敏感文件系统绕过）：永久拦截 .tmp、attachments 及所有 visibility === 'private' 分类（含其历史目录）
  const blockedDirs = new Set(ALWAYS_BLOCKED_DIRS);
  for (const cat of uploadCategories) {
    if (cat?.name && cat.visibility === 'private') {
      const privateDirs = [
        cat.name,
        ...(Array.isArray(cat.legacyDirs) ? cat.legacyDirs : []),
      ];
      for (const dir of privateDirs) {
        const lower = normalizeStaticDirName(dir);
        if (lower) {
          blockedDirs.add(lower);
        }
      }
    }
  }

  // 公开静态目录白名单（Fail-Closed）：仅放行核心目录 + 历史只读兼容目录 + 已注册公开分类 + 非私有额外静态目录
  const publicStaticDirs = new Set();
  // IPX 公开图片处理白名单：底座核心目录 + 历史只读兼容目录 + 已注册的公开且启用 IPX 的分类
  const allowedSet = new Set();

  const allowPublicDir = (dir, ipxEnabled = true) => {
    const lower = normalizeStaticDirName(dir);
    if (!lower || blockedDirs.has(lower)) return;
    publicStaticDirs.add(lower);
    if (ipxEnabled) {
      allowedSet.add(lower);
    }
  };

  for (const dir of [...CORE_STATIC_TYPES, ...CORE_LEGACY_STATIC_TYPES]) {
    allowPublicDir(dir, true);
  }
  for (const cat of uploadCategories) {
    if (cat?.name && cat.visibility !== 'private') {
      const ipxEnabled = cat.ipxEnabled !== false;
      allowPublicDir(cat.name, ipxEnabled);
      if (Array.isArray(cat.legacyDirs)) {
        for (const legacyDir of cat.legacyDirs) {
          allowPublicDir(legacyDir, ipxEnabled);
        }
      }
    }
  }
  for (const dir of extraTypes) {
    allowPublicDir(dir, true);
  }
  // 兜底确保私有目录永远不会出现在公开或 IPX 白名单中
  for (const dir of blockedDirs) {
    publicStaticDirs.delete(dir);
    allowedSet.delete(dir);
  }

  const isPrivateDir = (lowerDir) =>
    blockedDirs.has(lowerDir) || Boolean(fastify.storage?.isPrivateCategory(lowerDir));

  const types = Array.from(allowedSet).map(escapeRegExp).join('|');

  // IPX Node 请求处理函数：通过 parseURL 剥离 /uploads 前缀并二次校验解码后的目标目录
  const ipxHandler = createIPXNodeHandler(ipx, {
    parseURL: (url) => {
      const parsed = new URL(url);
      parsed.pathname = parsed.pathname.replace(UPLOADS_PREFIX_RE, '');
      const result = parseIPXURL(parsed.href);
      return {
        ...result,
        id: sanitizeAllowedUploadId(result.id, allowedSet, isPrivateDir),
      };
    },
  });

  // 为每种公开图片分类注册 IPX 动态图片处理路由（涉及 sharp 实时编解码，纳入 read 分级限速防止 CPU/内存滥用）
  if (allowedSet.size > 0) {
    fastify.get(
      `${UPLOADS_PREFIX}/:modifiers/:type(${types})/*`,
      {
        config: { rateLimitTier: 'read' },
        schema: {
          hide: true,
        },
      },
      async (request, reply) => {
        // 将 Fastify 钩子（如 @fastify/cors）写入的响应头透传给原生响应对象
        for (const [key, value] of Object.entries(reply.getHeaders())) {
          if (value !== undefined) {
            reply.raw.setHeader(key, value);
          }
        }

        reply.hijack();
        try {
          await ipxHandler(request.raw, reply.raw);
        } catch (err) {
          request.log.error({ err }, 'IPX image handler failed');
          if (!reply.raw.headersSent) {
            reply.raw.statusCode = 500;
            reply.raw.setHeader('content-type', 'application/json; charset=utf-8');
            reply.raw.end(
              JSON.stringify({
                status: 500,
                statusText: 'INTERNAL_SERVER_ERROR',
                message: 'Image processing failed',
              })
            );
          } else if (!reply.raw.writableEnded) {
            reply.raw.end();
          }
        }
      }
    );
  }

  // 原始静态文件服务（Fail-Closed 白名单：仅放行公开分类子目录下的文件，禁止根目录裸文件与私有目录；
  // 通过 rateLimitTier: 'exempt' 在 resolveRequestTier 中零开销短路放行，不豁免上方的 IPX 动态处理路由）
  fastify.register(async function staticUploadsScope(instance) {
    instance.addHook('onRoute', (routeOptions) => {
      routeOptions.config = {
        ...routeOptions.config,
        rateLimitTier: 'exempt',
        rateLimit: false,
      };
    });

    instance.register(fastifyStatic, {
      root: uploadsDir,
      prefix: `${UPLOADS_PREFIX}/`,
      allowedPath: (pathName) => {
        if (!pathName || pathName.includes('\\') || pathName.includes('\0')) {
          return false;
        }
        const normalized = path.posix.normalize(pathName).replace(/^\/+/, '');
        const segments = normalized.split('/').filter(Boolean);
        if (segments.length < 2 || segments.some((s) => s === '.' || s === '..')) {
          return false;
        }
        const firstLower = segments[0].toLowerCase();
        if (isPrivateDir(firstLower)) {
          return false;
        }
        if (publicStaticDirs.has(firstLower)) {
          return true;
        }
        // 兼容运行期通过 fastify.storage.registerCategory 动态注册的公开分类
        const dynamicCat = fastify.storage?.getCategory(firstLower);
        return Boolean(dynamicCat && dynamicCat.visibility === 'public');
      },
      setHeaders: (res, filePath) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        const ext = path.extname(filePath).toLowerCase();
        // 活跃文档（SVG/HTML/XML/JS）直接打开 URL 时通过 sandbox 阻断同源脚本执行，同时不影响 SVG 的 <img> 渲染
        if (SANDBOX_CSP_EXTS.has(ext)) {
          res.setHeader(
            'Content-Security-Policy',
            "default-src 'none'; style-src 'unsafe-inline'; sandbox"
          );
        }
        if (FORCE_ATTACHMENT_EXTS.has(ext)) {
          res.setHeader('Content-Disposition', 'attachment');
        }
      },
    });
  });
}

export default fp(staticPlugin, {
  name: 'static',
  dependencies: [],
});
