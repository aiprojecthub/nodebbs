import { pipeline } from 'stream/promises';
import { Transform } from 'stream';
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import sharp from 'sharp';
import { MAX_UPLOAD_SIZE_DEFAULT_KB, EXT_MIME_MAP, defaultExtensionsFor } from '../../constants/upload.js';
import { files } from '../../db/schema.js';
import { resolveLocalUploadsDir } from '../../plugins/storage/providers/local.js';
import {
  savePresignTicket,
  getPresignTicket,
  deletePresignTicket,
} from '../../plugins/storage/utils/presignTicket.js';

const PRESIGN_EXPIRES_SECONDS = 600;
const PRESIGN_TICKET_TTL_SECONDS = PRESIGN_EXPIRES_SECONDS + 120;

export default async function uploadRoutes(fastify) {
  fastify.post('/', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['upload'],
      description: '上传文件（服务端中转）',
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          category: {
            type: 'string',
            default: 'assets',
          },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            id: { type: 'integer' },
            url: { type: 'string' },
            filename: { type: 'string' },
            originalName: { type: 'string' },
            mimetype: { type: 'string' },
            category: { type: 'string' },
            visibility: { type: 'string' },
            size: { type: 'number' },
            width: { type: ['integer', 'null'] },
            height: { type: ['integer', 'null'] },
          },
        },
      },
    },
  }, async (request, reply) => {
    const category = request.query.category || 'assets';
    const categoryDef = fastify.storage.getCategory(category);
    if (!categoryDef) {
      return reply.code(400).send({ error: `不支持的上传分类: ${category}` });
    }

    // 1. 验证权限并获取条件限制（包含频率限制、账号时长等检查）
    // 注意：此调用会触发 Rate Limit 计数增加
    let conditions = {};
    try {
      const result = await fastify.permission.check(request, `upload.${category}`);
      conditions = result.conditions || {};
    } catch (error) {
      return reply.code(403).send({ error: error.message });
    }

    // 2. 获取具体限制数值（从 RBAC 条件中读取或使用分类默认白名单）
    const maxFileSizeKB = conditions.maxFileSize || MAX_UPLOAD_SIZE_DEFAULT_KB;
    const rawAllowedTypes = conditions.allowedFileTypes;
    const allowedExts = rawAllowedTypes?.includes('*')
      ? null
      : (rawAllowedTypes || categoryDef.defaultExtensions || defaultExtensionsFor(category));

    // 3. 处理文件流
    const data = await request.file();
    if (!data) {
      return reply.code(400).send({ error: '请选择要上传的文件' });
    }

    // 4. 验证文件后缀
    const ext = path.extname(data.filename).toLowerCase().replace('.', '');
    if (!ext) {
      return reply.code(400).send({ error: '文件必须包含扩展名' });
    }
    if (allowedExts && !allowedExts.includes(ext)) {
      return reply.code(400).send({ error: `不支持的文件类型，允许：${allowedExts.join(', ')}` });
    }

    // 4b. 验证 MIME 类型一致性（双重校验，防止伪装绕过）
    const expectedMimes = EXT_MIME_MAP[ext];
    if (expectedMimes && !expectedMimes.includes(data.mimetype)) {
      fastify.log.warn(`文件上传伪装尝试：ext=${ext}, mimetype=${data.mimetype}, user=${request.user.id}`);
      return reply.code(400).send({ error: '文件内容与后缀不匹配，请上传正确的文件' });
    }

    // 5. 生成唯一文件名和逻辑存储 key
    const filename = `${randomUUID()}.${ext}`;
    const relativeKey = `${category}/${filename}`;

    // 6. 先将文件流缓存到临时文件（用于大小检查、EXIF 剥离和图片元数据提取）
    const tmpDir = path.join(resolveLocalUploadsDir(), '.tmp');
    await fs.promises.mkdir(tmpDir, { recursive: true });
    const tmpPath = path.join(tmpDir, filename);

    // 7. 保存到临时文件并实施流式大小实时监控（Fusing 熔断机制）
    let byteCount = 0;
    const maxSizeBytes = maxFileSizeKB * 1024;
    const writeStream = fs.createWriteStream(tmpPath);

    try {
      const monitor = new Transform({
        transform(chunk, encoding, callback) {
          byteCount += chunk.length;
          if (byteCount > maxSizeBytes) {
            const err = new Error('FILE_TOO_LARGE');
            err.code = 'FILE_TOO_LARGE';
            return callback(err);
          }
          callback(null, chunk);
        },
      });

      await pipeline(data.file, monitor, writeStream);
    } catch (error) {
      try {
        await fs.promises.unlink(tmpPath);
      } catch {
        // Ignore if file doesn't exist
      }

      if (error.code === 'FILE_TOO_LARGE') {
        const readableLimit = maxFileSizeKB >= 1024
          ? `${(maxFileSizeKB / 1024).toFixed(1)}MB`
          : `${maxFileSizeKB}KB`;
        return reply.code(400).send({ error: `文件大小超过限制，当前等级最大允许 ${readableLimit}` });
      }

      if (error.code === 'FST_PART_FILE_SIZE_EXCEEDED' || error.code === 'FST_REQ_FILE_TOO_LARGE') {
        return reply.code(400).send({ error: '文件大小超过服务器全局限制' });
      }

      fastify.log.error(error, 'File upload error');
      return reply.code(500).send({ error: '文件上传失败' });
    }

    // 8. EXIF 处理：读取全局系统设置 upload_strip_exif（自动旋转并剥离元数据，排除 SVG、GIF）
    const stripExif = fastify.settings
      ? await fastify.settings.get('upload_strip_exif', true)
      : true;
    const { name: activeSlug } = await fastify.storage.getActiveProviderInfo();
    const processableImage = data.mimetype.startsWith('image/')
      && !['image/svg+xml', 'image/gif'].includes(data.mimetype);
    if (processableImage && stripExif !== false) {
      try {
        const processedPath = `${tmpPath}.processed`;
        await sharp(tmpPath).rotate().toFile(processedPath);
        await fs.promises.rename(processedPath, tmpPath);
        const stat = await fs.promises.stat(tmpPath);
        byteCount = stat.size;
      } catch (error) {
        fastify.log.warn({ err: error }, 'EXIF strip failed, keeping original');
        try { await fs.promises.unlink(`${tmpPath}.processed`); } catch {}
      }
    }

    // 9. 提取图片元数据（宽高）
    let width = null;
    let height = null;
    if (data.mimetype.startsWith('image/') && data.mimetype !== 'image/svg+xml') {
      try {
        const imageMetadata = await sharp(tmpPath).metadata();
        width = imageMetadata.width || null;
        height = imageMetadata.height || null;
      } catch (error) {
        fastify.log.warn({ err: error }, 'Failed to extract image metadata');
      }
    }

    // 10. 通过 storage 插件上传文件到目标存储（S3 内部流式分片上传，不整文件入内存）
    let storageResult;
    try {
      storageResult = await fastify.storage.uploadFromFile(tmpPath, relativeKey, {
        mimetype: data.mimetype,
        size: byteCount,
        providerSlug: activeSlug,
      });
    } catch (error) {
      fastify.log.error(error, 'Storage upload error');
      return reply.code(500).send({ error: '文件上传失败' });
    } finally {
      try {
        await fs.promises.unlink(tmpPath);
      } catch {
        // Ignore
      }
    }

    // 11. 保存文件记录到数据库（持久化权威 storageKey 与 visibility）
    const { url, key: storageKey, provider } = storageResult;
    const [file] = await fastify.db.insert(files).values({
      userId: request.user.id,
      filename,
      storageKey,
      originalName: data.filename,
      url,
      category,
      visibility: categoryDef.visibility,
      mimetype: data.mimetype,
      size: byteCount,
      width,
      height,
      provider,
    }).returning();

    return {
      id: file.id,
      url,
      filename,
      originalName: data.filename,
      mimetype: data.mimetype,
      category,
      visibility: categoryDef.visibility,
      size: byteCount,
      width,
      height,
    };
  });

  // ============= 预签名上传：获取直传 URL =============
  fastify.post('/presign', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['upload'],
      description: '获取预签名上传 URL（客户端直传，绑定精确大小与一次性票据）',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['filename', 'mimetype', 'size'],
        properties: {
          filename: { type: 'string' },
          mimetype: { type: 'string' },
          size: { type: 'number', minimum: 1 },
          category: {
            type: 'string',
            default: 'assets',
          },
        },
      },
    },
  }, async (request, reply) => {
    const { filename: originalName, mimetype, size } = request.body;
    const category = request.body.category || 'assets';
    const categoryDef = fastify.storage.getCategory(category);
    if (!categoryDef) {
      return reply.code(400).send({ error: `不支持的上传分类: ${category}` });
    }

    // 1. 鉴权 + RBAC 权限检查
    let conditions = {};
    try {
      const result = await fastify.permission.check(request, `upload.${category}`);
      conditions = result.conditions || {};
    } catch (error) {
      return reply.code(403).send({ error: error.message });
    }

    // 2. 验证文件大小
    const maxFileSizeKB = conditions.maxFileSize || MAX_UPLOAD_SIZE_DEFAULT_KB;
    const maxSizeBytes = maxFileSizeKB * 1024;
    if (!Number.isFinite(size) || size <= 0) {
      return reply.code(400).send({ error: '无效的文件大小' });
    }
    if (size > maxSizeBytes) {
      const readableLimit = maxFileSizeKB >= 1024
        ? `${(maxFileSizeKB / 1024).toFixed(1)}MB`
        : `${maxFileSizeKB}KB`;
      return reply.code(400).send({ error: `文件大小超过限制，当前等级最大允许 ${readableLimit}` });
    }

    // 3. 验证文件后缀
    const ext = path.extname(originalName).toLowerCase().replace('.', '');
    if (!ext) {
      return reply.code(400).send({ error: '文件必须包含扩展名' });
    }
    const rawAllowedTypes = conditions.allowedFileTypes;
    const allowedExts = rawAllowedTypes?.includes('*')
      ? null
      : (rawAllowedTypes || categoryDef.defaultExtensions || defaultExtensionsFor(category));
    if (allowedExts && !allowedExts.includes(ext)) {
      return reply.code(400).send({ error: `不支持的文件类型，允许：${allowedExts.join(', ')}` });
    }

    // 4. 验证 MIME 类型一致性
    const expectedMimes = EXT_MIME_MAP[ext];
    if (expectedMimes && !expectedMimes.includes(mimetype)) {
      return reply.code(400).send({ error: '文件内容与后缀不匹配' });
    }

    // 5. 生成文件名和逻辑 key
    const newFilename = `${randomUUID()}.${ext}`;
    const relativeKey = `${category}/${newFilename}`;

    // 6. 调用 presign（绑定精确 size 参与 SigV4 签名，防止篡改上传体积）
    try {
      const presignResult = await fastify.storage.presign(relativeKey, {
        mimetype,
        size,
        expires: PRESIGN_EXPIRES_SECONDS,
      });
      if (!presignResult.supported) {
        return { mode: 'server' };
      }

      // 7. 落入一次性预签名票据，供 /confirm 核验归属权、真实体积与防重放
      await savePresignTicket(
        fastify,
        presignResult.key,
        {
          userId: request.user.id,
          key: presignResult.key,
          filename: newFilename,
          category,
          visibility: categoryDef.visibility,
          provider: presignResult.provider,
          expectedSize: size,
          maxSizeBytes,
          mimetype,
        },
        PRESIGN_TICKET_TTL_SECONDS
      );

      return {
        mode: 'presigned',
        uploadUrl: presignResult.url,
        headers: presignResult.headers,
        key: presignResult.key,
        filename: newFilename,
        provider: presignResult.provider,
      };
    } catch (error) {
      fastify.log.error(error, 'Presign error');
      return { mode: 'server' };
    }
  });

  // ============= 预签名上传：确认上传完成 =============
  fastify.post('/confirm', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['upload'],
      description: '确认客户端直传完成（消费一次性票据并核验对象存储真实元信息）',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['key', 'filename', 'originalName', 'category', 'provider'],
        properties: {
          key: { type: 'string' },
          filename: { type: 'string' },
          originalName: { type: 'string' },
          mimetype: { type: 'string' },
          size: { type: 'number' },
          category: { type: 'string' },
          provider: { type: 'string' },
          width: { type: ['integer', 'null'] },
          height: { type: ['integer', 'null'] },
        },
      },
    },
  }, async (request, reply) => {
    const { key, filename, originalName, category, provider, width, height } = request.body;

    // 1. 基础格式校验（允许可选 keyPrefix，但禁止路径穿越并要求末尾匹配 category/filename）
    const expectedTail = `${category}/${filename}`;
    if (
      !key ||
      key.includes('..') ||
      key.includes('\\') ||
      key.includes('\0') ||
      (key !== expectedTail && !key.endsWith(`/${expectedTail}`))
    ) {
      return reply.code(400).send({ error: '无效的文件 key' });
    }

    // 2. 先只读获取预签名票据并校验归属权与参数（先校验再消费，防止未授权请求撞毁合法票据，
    //    也允许对象存储瞬时 5xx 时安全重试；并发双确认由 (provider, storage_key) 唯一索引兜底）
    const ticket = await getPresignTicket(fastify, key);
    if (!ticket) {
      return reply.code(400).send({ error: '上传凭证无效或已过期，请重新上传' });
    }
    if (
      ticket.userId !== request.user.id ||
      ticket.category !== category ||
      ticket.filename !== filename ||
      ticket.provider !== provider
    ) {
      fastify.log.warn(
        { userId: request.user.id, key, ticketUserId: ticket.userId },
        '[存储] /upload/confirm 票据归属或参数不匹配'
      );
      return reply.code(403).send({ error: '上传凭证与当前请求不匹配' });
    }

    // 3. 确认权限仍在（不重复计入频率限制）
    const allowed = await fastify.permission.hasAnyPermission(request.user.id, [`upload.${category}`]);
    if (!allowed) {
      await fastify.storage.delete(key, provider).catch(() => {});
      await deletePresignTicket(fastify, key);
      return reply.code(403).send({ error: `没有上传 ${category} 的权限` });
    }

    // 4. 向对象存储读取真实元信息（HeadObject），不再轻信客户端提交的 size 与 mimetype
    let head;
    try {
      head = await fastify.storage.headObject(key, provider);
      if (!head.exists) {
        return reply.code(400).send({ error: '文件未找到，请重新上传' });
      }
    } catch (error) {
      fastify.log.error(error, 'Confirm headObject check error');
      return reply.code(500).send({ error: '验证文件失败，请稍后重试' });
    }

    const actualSize = typeof head.size === 'number' ? head.size : ticket.expectedSize;
    if (actualSize > ticket.maxSizeBytes) {
      await fastify.storage.delete(key, provider).catch(() => {});
      await deletePresignTicket(fastify, key);
      return reply.code(400).send({ error: '文件实际大小超过允许限制，已自动清理' });
    }

    // 使用 presign 阶段通过白名单校验的 mimetype 作为权威 MIME
    const actualMimetype = ticket.mimetype;
    const url = await fastify.storage.getUrlAsync(key, provider);

    // 5. 写入数据库（(provider, storage_key) 唯一索引保证并发原子幂等防重放）
    let file;
    try {
      [file] = await fastify.db.insert(files).values({
        userId: request.user.id,
        filename,
        storageKey: key,
        originalName,
        url,
        category,
        visibility: ticket.visibility || 'public',
        mimetype: actualMimetype,
        size: actualSize,
        width: width || null,
        height: height || null,
        provider,
      }).returning();
    } catch (error) {
      if (error.code === '23505' || error.cause?.code === '23505') {
        await deletePresignTicket(fastify, key);
        return reply.code(409).send({ error: '该文件已确认上传，请勿重复提交' });
      }
      throw error;
    }

    // 6. 落库成功后再删除票据
    await deletePresignTicket(fastify, key);

    return {
      id: file.id,
      url,
      filename,
      originalName,
      mimetype: actualMimetype,
      category,
      visibility: ticket.visibility || 'public',
      size: actualSize,
      width: width || null,
      height: height || null,
    };
  });
}
