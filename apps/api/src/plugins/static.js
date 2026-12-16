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

/**
 * 归一化并校验 IPX 资源路径，防止经由 `..%2f` 等编码路径穿越读取白名单之外的目录（如私有分类）
 * @param {string} rawId
 * @param {Set<string>} allowedTypes
 * @returns {string}
 */
function sanitizeAllowedUploadId(rawId, allowedTypes) {
  if (!rawId || rawId.includes('\\') || rawId.includes('\0')) {
    throw new HTTPError({
      statusCode: 403,
      statusText: 'IPX_FORBIDDEN_PATH',
      message: 'Forbidden resource path',
    });
  }

  const normalized = path.posix.normalize(rawId).replace(/^\/+/, '');
  const segments = normalized.split('/').filter(Boolean);

  if (
    segments.length < 2
    || segments.some((segment) => segment === '.' || segment === '..')
    || !allowedTypes.has(segments[0])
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

  // 私有目录集合：默认拦截 .tmp 及所有声明为 visibility === 'private' 的分类
  const blockedDirs = new Set(['.tmp']);
  for (const cat of uploadCategories) {
    if (cat?.name && cat.visibility === 'private') {
      blockedDirs.add(cat.name);
    }
  }

  // IPX 公开图片处理白名单：底座核心目录 + 已注册的公开且启用 IPX 的分类
  const allowedSet = new Set(CORE_STATIC_TYPES);
  for (const cat of uploadCategories) {
    if (cat?.name && cat.visibility !== 'private' && cat.ipxEnabled !== false) {
      allowedSet.add(cat.name);
    }
  }
  for (const t of extraTypes) {
    if (t && !blockedDirs.has(t)) {
      allowedSet.add(t);
    }
  }
  // 兜底确保私有目录永远不会出现在 IPX 白名单中
  for (const dir of blockedDirs) {
    allowedSet.delete(dir);
  }

  const types = Array.from(allowedSet).join('|');

  // IPX Node 请求处理函数：通过 parseURL 剥离 /uploads 前缀并二次校验解码后的目标目录
  const ipxHandler = createIPXNodeHandler(ipx, {
    parseURL: (url) => {
      const parsed = new URL(url);
      parsed.pathname = parsed.pathname.replace(UPLOADS_PREFIX_RE, '');
      const result = parseIPXURL(parsed.href);
      return {
        ...result,
        id: sanitizeAllowedUploadId(result.id, allowedSet),
      };
    },
  });

  // 为每种公开图片分类注册 IPX 图片处理路由
  fastify.get(
    `${UPLOADS_PREFIX}/:modifiers/:type(${types})/*`,
    {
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

  // 原始静态文件服务
  fastify.register(fastifyStatic, {
    root: uploadsDir,
    prefix: `${UPLOADS_PREFIX}/`,
    // 阻断所有私有上传分类目录（含运行期通过 fastify.storage.registerCategory 注册的私有分类）及临时目录 .tmp
    allowedPath: (pathName) => {
      const normalized = path.posix.normalize(pathName);
      const firstSegment = normalized.replace(/^\/+/, '').split('/')[0];
      if (
        !firstSegment ||
        blockedDirs.has(firstSegment) ||
        fastify.storage?.isPrivateCategory(firstSegment)
      ) {
        return false;
      }
      return true;
    },
    setHeaders: (res, filePath) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      // SVG 可携带内联脚本：直接打开 URL 时通过 sandbox 阻断同源脚本执行，同时不影响 <img> 渲染
      if (path.extname(filePath).toLowerCase() === '.svg') {
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'none'; style-src 'unsafe-inline'; sandbox"
        );
      }
    },
  });
}

export default fp(staticPlugin, {
  name: 'static',
  dependencies: [],
});
