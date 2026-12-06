import fp from 'fastify-plugin';
import fastifyStatic from '@fastify/static';
import path from 'path';
import { fileURLToPath } from 'url';
import { createIPX, ipxFSStorage, createIPXNodeServer } from 'ipx';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadsDir = path.join(__dirname, '..', '..', 'uploads');

// 创建 IPX 实例，指定 uploads 目录为存储源 https://github.com/unjs/ipx
const ipx = createIPX({
  storage: ipxFSStorage({
    dir: uploadsDir,
  }),
  sharpOptions: {
    autoOrient: true,
  },
});

// IPX 处理函数（基于 Express 风格，但兼容 Fastify）
const ipxHandler = createIPXNodeServer(ipx);

const CORE_STATIC_TYPES = ['assets', 'avatars'];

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
  // 为每种上传类型注册 IPX 图片处理路由
  fastify.get(
    `/uploads/:modifiers/:type(${types})/*`,
    {
      schema: {
        hide: true,
      },
    },
    async (request, reply) => {
      // 关键：剥离 /uploads 前缀
      const cleanPath = request.url.replace(/^\/uploads/, '');

      // 修改请求的原始 URL，让 IPX 看到正确的路径
      const req = Object.create(request.raw);
      req.url = cleanPath;

      ipxHandler(req, reply.raw);
      return reply.hijack();
    }
  );

  // 保留原始静态文件服务（可选）
  fastify.register(fastifyStatic, {
    root: uploadsDir,
    prefix: '/uploads/',
    // 话题附件受下载策略约束（登录/回复/积分/角色），不能由公开静态路径直取。
    // 一律走 /api/attachments/:id/download 鉴权后出内容。
    // 注意：上方 IPX 图片处理路由的 types 白名单同样不含 attachments，请勿加入。
    allowedPath: (pathName) => !pathName.startsWith('/attachments/'),
  });
}

export default fp(staticPlugin, {
  name: 'static',
  dependencies: [],
});
