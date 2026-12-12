import fp from 'fastify-plugin';
import fastifyStatic from '@fastify/static';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  createIPX,
  createIPXNodeHandler,
  HTTPError,
  ipxFSStorage,
  parseIPXURL,
  WEB_INPUT_FORMATS,
} from 'ipx';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadsDir = path.join(__dirname, '..', '..', 'uploads');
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
 * 归一化并校验 IPX 资源路径，防止经由 `..%2f` 等编码路径穿越读取白名单之外的目录（如 attachments）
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
 * 支持图片处理和静态资源服务
 */
async function staticPlugin(fastify, options) {
  // 底座仅内置核心目录，其余目录由启用的 extensions 与 modules 通过 options.staticTypes 注入
  const extraTypes = Array.isArray(options?.staticTypes) ? options.staticTypes : [];
  const allowedSet = new Set(
    [...CORE_STATIC_TYPES, ...extraTypes].filter((t) => t && t !== 'attachments')
  );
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

  // 为每种上传类型注册 IPX 图片处理路由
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

  // 保留原始静态文件服务（可选）
  fastify.register(fastifyStatic, {
    root: uploadsDir,
    prefix: `${UPLOADS_PREFIX}/`,
    // 话题附件受下载策略约束（登录/回复/积分/角色），不能由公开静态路径直取。
    // 一律走 /api/attachments/:id/download 鉴权后出内容。
    // 注意：上方 IPX 图片处理路由的 types 白名单同样不含 attachments，请勿加入。
    allowedPath: (pathName) => {
      const normalized = path.posix.normalize(pathName);
      return normalized !== '/attachments' && !normalized.startsWith('/attachments/');
    },
  });
}

export default fp(staticPlugin, {
  name: 'static',
  dependencies: [],
});
