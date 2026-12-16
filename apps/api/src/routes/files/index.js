import { eq, desc, and, like, sql } from 'drizzle-orm';
import { files, users } from '../../db/schema.js';
import { StorageErrorCode } from '../../plugins/storage/errors.js';

// 可内联渲染的 MIME 白名单。刻意不含 image/svg+xml —— SVG 可携带脚本，
// 内联渲染等于在同源下执行用户上传的内容。
const INLINE_SAFE_MIMES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
];

export default async function filesRoutes(fastify) {
  // 获取已注册的上传分类元信息（管理员，供文件管理筛选器与标签动态渲染）
  fastify.get('/categories', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['files'],
      description: '获取已注册的上传分类列表（管理员）',
      security: [{ bearerAuth: [] }],
      response: {
        200: {
          type: 'object',
          properties: {
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  label: { type: 'string' },
                  visibility: { type: 'string' },
                  badgeColor: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
  }, async (request, reply) => {
    try {
      try {
        await fastify.permission.check(request, 'dashboard.files');
      } catch (error) {
        return reply.code(403).send({ error: error.message });
      }

      const items = fastify.storage.listCategories().map((cat) => ({
        name: cat.name,
        label: cat.label,
        visibility: cat.visibility,
        badgeColor: cat.badgeColor || 'gray',
      }));

      return { items };
    } catch (error) {
      fastify.log.error(error, '获取上传分类列表失败');
      return reply.code(500).send({ error: '获取上传分类列表失败' });
    }
  });

  // 获取文件列表（管理员）
  fastify.get('/', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['files'],
      description: '获取文件列表（管理员）',
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          page: { type: 'integer', minimum: 1, default: 1 },
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
          category: { type: 'string' },
          provider: { type: 'string' },
          type: { type: 'string', enum: ['image', 'video', 'audio', 'other'] },
          search: { type: 'string' },
          userId: { type: 'integer' },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'integer' },
                  url: { type: 'string' },
                  filename: { type: 'string' },
                  storageKey: { type: 'string' },
                  originalName: { type: ['string', 'null'] },
                  category: { type: 'string' },
                  visibility: { type: 'string' },
                  mimetype: { type: 'string' },
                  size: { type: 'number' },
                  width: { type: ['integer', 'null'] },
                  height: { type: ['integer', 'null'] },
                  provider: { type: 'string' },
                  createdAt: { type: 'string' },
                  user: {
                    type: 'object',
                    properties: {
                      id: { type: 'integer' },
                      username: { type: 'string' },
                      name: { type: ['string', 'null'] },
                      avatar: { type: ['string', 'null'] },
                    },
                  },
                },
              },
            },
            total: { type: 'integer' },
            page: { type: 'integer' },
            limit: { type: 'integer' },
          },
        },
      },
    },
  }, async (request, reply) => {
    try {
      await fastify.permission.check(request, 'dashboard.files');
    } catch (error) {
      return reply.code(403).send({ error: error.message });
    }

    const { page = 1, limit = 20, category, provider, type, search, userId } = request.query;
    const offset = (page - 1) * limit;

    const conditions = [];
    if (category) {
      conditions.push(eq(files.category, category));
    }
    if (provider) {
      conditions.push(eq(files.provider, provider));
    }
    if (userId) {
      conditions.push(eq(files.userId, userId));
    }
    if (search) {
      conditions.push(like(files.originalName, `%${search}%`));
    }
    if (type) {
      const mimePrefix = {
        image: 'image/%',
        video: 'video/%',
        audio: 'audio/%',
      };
      if (mimePrefix[type]) {
        conditions.push(like(files.mimetype, mimePrefix[type]));
      } else if (type === 'other') {
        conditions.push(
          sql`${files.mimetype} NOT LIKE 'image/%' AND ${files.mimetype} NOT LIKE 'video/%' AND ${files.mimetype} NOT LIKE 'audio/%'`
        );
      }
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const items = await fastify.db
      .select({
        id: files.id,
        url: files.url,
        filename: files.filename,
        storageKey: files.storageKey,
        originalName: files.originalName,
        category: files.category,
        visibility: files.visibility,
        mimetype: files.mimetype,
        size: files.size,
        width: files.width,
        height: files.height,
        provider: files.provider,
        createdAt: files.createdAt,
        user: {
          id: users.id,
          username: users.username,
          name: users.name,
          avatar: users.avatar,
        },
      })
      .from(files)
      .leftJoin(users, eq(files.userId, users.id))
      .where(whereClause)
      .orderBy(desc(files.createdAt))
      .limit(limit)
      .offset(offset);

    const [{ count }] = await fastify.db
      .select({ count: sql`count(*)::int` })
      .from(files)
      .where(whereClause);

    return {
      items,
      total: count,
      page,
      limit,
    };
  });

  // 读取文件原始内容（管理员）
  // 私有分类文件不经公开的 /uploads 路径，后台预览与下载走本路由鉴权后出内容。
  fastify.get('/:id/raw', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['files'],
      description: '读取文件原始内容（管理员，用于后台预览/下载）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
        },
        required: ['id'],
      },
      querystring: {
        type: 'object',
        properties: {
          disposition: { type: 'string', enum: ['inline', 'attachment'], default: 'inline' },
        },
      },
    },
  }, async (request, reply) => {
    try {
      await fastify.permission.check(request, 'dashboard.files');
    } catch (error) {
      return reply.code(403).send({ error: error.message });
    }

    const { id } = request.params;

    const [file] = await fastify.db
      .select()
      .from(files)
      .where(eq(files.id, id))
      .limit(1);

    if (!file) {
      return reply.code(404).send({ error: '文件不存在' });
    }

    const storageKey = file.storageKey || `${file.category}/${file.filename}`;
    let stored;
    try {
      stored = await fastify.storage.getDownloadStream(storageKey, file.provider || 'local');
    } catch (error) {
      if (error?.code === StorageErrorCode.FILE_NOT_FOUND) {
        return reply.code(404).send({ error: '文件内容不存在' });
      }
      fastify.log.error({ err: error, provider: file.provider }, `读取文件失败: ${file.filename}`);
      return reply.code(502).send({ error: '读取存储文件失败，请检查存储服务商状态' });
    }

    const downloadName = file.originalName || file.filename;
    const inlineSafe = INLINE_SAFE_MIMES.includes(file.mimetype);
    const wantInline = request.query.disposition !== 'attachment' && inlineSafe;

    reply
      .header('Content-Type', wantInline ? file.mimetype : 'application/octet-stream')
      .header(
        'Content-Disposition',
        wantInline
          ? 'inline'
          : `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`
      )
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cache-Control', 'private, no-store');

    if (stored.size) {
      reply.header('Content-Length', stored.size);
    }

    return reply.send(stored.stream);
  });

  // 删除文件（管理员）
  fastify.delete('/:id', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['files'],
      description: '删除文件（管理员）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
        },
        required: ['id'],
      },
      querystring: {
        type: 'object',
        properties: {
          force: { type: 'boolean', default: false },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            storageDeleted: { type: 'boolean' },
            message: { type: 'string' },
          },
        },
      },
    },
  }, async (request, reply) => {
    try {
      await fastify.permission.check(request, 'dashboard.files');
    } catch (error) {
      return reply.code(403).send({ error: error.message });
    }

    const { id } = request.params;
    const { force = false } = request.query || {};

    const [file] = await fastify.db
      .select()
      .from(files)
      .where(eq(files.id, id))
      .limit(1);

    if (!file) {
      return reply.code(404).send({ error: '文件不存在' });
    }

    const fileProvider = file.provider || 'local';
    const storageKey = file.storageKey || `${file.category}/${file.filename}`;
    let storageDeleted = true;
    try {
      await fastify.storage.delete(storageKey, fileProvider);
    } catch (error) {
      if (error?.code !== StorageErrorCode.FILE_NOT_FOUND) {
        storageDeleted = false;
        fastify.log.error({ err: error, provider: fileProvider, storageKey }, '删除对象存储物理文件失败');
        if (!force) {
          return reply.code(502).send({
            error: `对象存储文件删除失败（${fileProvider}），请检查存储服务商状态后重试`,
          });
        }
      }
    }

    await fastify.db.delete(files).where(eq(files.id, id));

    return {
      success: true,
      storageDeleted,
      message: storageDeleted ? '文件已删除' : '数据库记录已强制删除（物理存储删除失败）',
    };
  });
}
