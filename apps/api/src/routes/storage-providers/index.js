import { storageProviders, files } from '../../db/schema.js';
import { asc, eq, sql } from 'drizzle-orm';
import {
  createStorageProvider,
  getStorageProviderMetadata,
  getStorageProviderSecretFields,
} from '../../plugins/storage/providers/index.js';
import {
  parseRawConfig,
  decryptProviderConfig,
  mergeAndEncryptProviderConfig,
  serializeAdminStorageProvider,
} from '../../plugins/storage/utils/secretConfig.js';
import { OPLOG_ACTIONS, OPLOG_TARGET_TYPES } from '../../constants/oplog.js';

/**
 * 存储服务商配置路由
 * 路径: /api/storage-providers
 */
export default async function storageProvidersRoutes(fastify) {
  const db = fastify.db;

  /**
   * 统计单个存储商的文件引用数量
   */
  async function getFileCountBySlug(slug) {
    const [row] = await db
      .select({ count: sql`count(*)::int` })
      .from(files)
      .where(eq(files.provider, slug));
    return row?.count ?? 0;
  }

  /**
   * 统计所有存储商的文件引用数量映射
   */
  async function getFileCountMap() {
    const rows = await db
      .select({
        provider: files.provider,
        count: sql`count(*)::int`,
      })
      .from(files)
      .groupBy(files.provider);

    const map = new Map();
    for (const row of rows) {
      if (row.provider) {
        map.set(row.provider, row.count ?? 0);
      }
    }
    return map;
  }

  /**
   * 获取存储服务商配置（管理员：返回脱敏配置、驱动元数据、文件引用数及可用驱动类型列表）
   */
  fastify.get(
    '/',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      schema: {
        tags: ['storage-providers', 'admin'],
        description: '获取存储服务商配置（仅管理员，敏感字段已脱敏）',
        security: [{ bearerAuth: [] }],
        response: {
          200: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: true,
                },
              },
              providerTypes: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: true,
                },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const [results, fileCountMap] = await Promise.all([
          db
            .select()
            .from(storageProviders)
            .orderBy(storageProviders.displayOrder),
          getFileCountMap(),
        ]);

        const items = results.map((item) => {
          const metadata = getStorageProviderMetadata(item.type);
          const secretFields = getStorageProviderSecretFields(item.type);
          return serializeAdminStorageProvider(item, metadata, secretFields, {
            fileCount: fileCountMap.get(item.slug) ?? 0,
          });
        });

        return {
          items,
          providerTypes: fastify.storage.listProviderTypes(),
        };
      } catch (error) {
        fastify.log.error(error, '[存储] 获取存储配置失败');
        return reply.code(500).send({ error: '获取存储配置失败' });
      }
    }
  );

  /**
   * 更新存储服务商配置（管理员）
   * - 敏感字段 AES-256-GCM 静态加密，留空保留原密文
   * - 启用或保持启用态执行完整配置校验，停用态保存草稿仍执行 URL/SSRF 安全校验
   * - 事务 + 行锁（FOR UPDATE）串行化互斥启用
   * - 写入操作审计日志（不含敏感明文）
   */
  fastify.patch(
    '/:slug',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      schema: {
        tags: ['storage-providers', 'admin'],
        description: '更新存储服务商配置（仅管理员）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            slug: { type: 'string' },
          },
        },
        body: {
          type: 'object',
          properties: {
            isEnabled: { type: 'boolean' },
            config: { type: 'object' },
            displayName: { type: 'string' },
            displayOrder: { type: 'number' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              message: { type: 'string' },
              provider: { type: 'object', additionalProperties: true },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { slug } = request.params;
      const updateData = request.body || {};

      try {
        const [existing] = await db
          .select()
          .from(storageProviders)
          .where(eq(storageProviders.slug, slug))
          .limit(1);

        if (!existing) {
          return reply.code(404).send({ error: '存储服务商不存在' });
        }

        const secretFields = getStorageProviderSecretFields(existing.type);
        const existingConfig = parseRawConfig(existing.config);

        const nextStoredConfig =
          updateData.config !== undefined
            ? mergeAndEncryptProviderConfig(existingConfig, updateData.config, secretFields)
            : mergeAndEncryptProviderConfig(existingConfig, {}, secretFields);

        const willBeEnabled =
          updateData.isEnabled !== undefined ? updateData.isEnabled : existing.isEnabled;

        // 启用或处于启用态时，必须可正常解密并通过完整驱动校验；
        // 停用态允许保存草稿或关闭服务商，避免密钥轮换/解密失败导致 500 死锁
        if (willBeEnabled) {
          let decryptedCandidate;
          try {
            decryptedCandidate = decryptProviderConfig(nextStoredConfig, secretFields);
          } catch (decryptError) {
            fastify.log.warn(
              decryptError,
              `[存储] ${slug} 密钥解密失败（可能因 ENCRYPTION_KEY 变更）`
            );
            return reply.code(400).send({
              error: '已有密钥解密失败（可能因加密密钥已变更），请重新填写敏感密钥并保存后再启用',
            });
          }

          try {
            const validator = await createStorageProvider(existing.type, decryptedCandidate);
            validator.validateConfig(decryptedCandidate);
          } catch (validationError) {
            return reply.code(400).send({ error: validationError.message });
          }
        } else if (updateData.config !== undefined) {
          try {
            const validator = await createStorageProvider(existing.type, nextStoredConfig);
            validator.validateDraftConfig(nextStoredConfig);
          } catch (validationError) {
            return reply.code(400).send({ error: validationError.message });
          }
        }

        const setData = {};
        if (updateData.isEnabled !== undefined) setData.isEnabled = updateData.isEnabled;
        if (updateData.displayName !== undefined) setData.displayName = updateData.displayName;
        if (updateData.displayOrder !== undefined) setData.displayOrder = updateData.displayOrder;

        const nextConfigStr = JSON.stringify(nextStoredConfig);
        if (updateData.config !== undefined || nextConfigStr !== existing.config) {
          setData.config = nextConfigStr;
        }

        let updatedRow = existing;
        const invalidatedSlugs = [slug];

        if (Object.keys(setData).length > 0) {
          if (updateData.isEnabled === true) {
            // 事务 + 按主键升序行锁串行化并发启用，杜绝双启用竞态与死锁
            updatedRow = await db.transaction(async (tx) => {
              const lockedRows = await tx
                .select({
                  id: storageProviders.id,
                  slug: storageProviders.slug,
                  isEnabled: storageProviders.isEnabled,
                })
                .from(storageProviders)
                .orderBy(asc(storageProviders.id))
                .for('update');

              for (const r of lockedRows) {
                if (r.isEnabled && r.slug !== slug) {
                  invalidatedSlugs.push(r.slug);
                }
              }

              await tx
                .update(storageProviders)
                .set({ isEnabled: false })
                .where(eq(storageProviders.isEnabled, true));

              const [row] = await tx
                .update(storageProviders)
                .set(setData)
                .where(eq(storageProviders.slug, slug))
                .returning();

              return row;
            });
          } else {
            const [row] = await db
              .update(storageProviders)
              .set(setData)
              .where(eq(storageProviders.slug, slug))
              .returning();
            updatedRow = row;
          }
        }

        // 精准失效本次涉及的所有 slug（含被切下线的旧服务商与当前服务商）及 active Redis 缓存
        await fastify.storage.invalidateCache(invalidatedSlugs, {
          clearAllLocal: updateData.isEnabled === true,
        });

        // 写入审计日志（绝不记录密钥明文）
        if (fastify.oplog) {
          try {
            const secretSet = new Set(secretFields);
            const updatedConfigKeys = Object.keys(updateData.config || {}).filter((k) => {
              if (!secretSet.has(k)) return true;
              const v = updateData.config?.[k];
              return typeof v === 'string' && v.trim() !== '';
            });
            await fastify.oplog.add({
              action: OPLOG_ACTIONS.SETTING_UPDATE,
              targetType: OPLOG_TARGET_TYPES.SETTING,
              targetId: updatedRow.id,
              moderatorId: request.user.id,
              previousStatus: existing.isEnabled ? 'enabled' : 'disabled',
              newStatus: updatedRow.isEnabled ? 'enabled' : 'disabled',
              targetLabel: `存储服务（${updatedRow.displayName || slug}）`,
              ip: request.ip,
              metadata: {
                slug,
                type: updatedRow.type,
                isEnabledChanged:
                  updateData.isEnabled !== undefined &&
                  updateData.isEnabled !== existing.isEnabled,
                updatedConfigKeys,
              },
            });
          } catch (oplogErr) {
            fastify.log.warn(oplogErr, `[存储] 写入配置变更审计日志失败: ${slug}`);
          }
        }

        fastify.log.info(`[存储] 存储服务商 ${slug} 配置已更新`);

        const metadata = getStorageProviderMetadata(updatedRow.type);
        const fileCount = await getFileCountBySlug(slug);

        return {
          message: '存储配置已更新',
          provider: serializeAdminStorageProvider(updatedRow, metadata, secretFields, {
            fileCount,
          }),
        };
      } catch (error) {
        fastify.log.error(error, '[存储] 更新存储配置失败');
        return reply.code(500).send({ error: '更新存储配置失败' });
      }
    }
  );

  /**
   * 测试存储服务商连接（管理员）
   */
  fastify.post(
    '/:slug/test',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      schema: {
        tags: ['storage-providers', 'admin'],
        description: '测试存储服务商连接（仅管理员）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            slug: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              message: { type: 'string' },
            },
          },
        },
      },
    },
    async (request) => {
      const { slug } = request.params;

      try {
        return await fastify.storage.testConnection(slug);
      } catch (error) {
        fastify.log.error(error, '[存储] 测试连接失败');
        return { success: false, message: `测试连接失败: ${error.message}` };
      }
    }
  );

  /**
   * 创建存储服务商（管理员）
   */
  fastify.post(
    '/',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      schema: {
        tags: ['storage-providers', 'admin'],
        description: '创建存储服务商（仅管理员）',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          required: ['slug', 'type', 'displayName'],
          properties: {
            slug: { type: 'string', minLength: 1, maxLength: 50 },
            type: { type: 'string', minLength: 1, maxLength: 20 },
            displayName: { type: 'string', minLength: 1, maxLength: 100 },
            config: { type: 'object' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              message: { type: 'string' },
              slug: { type: 'string' },
              provider: { type: 'object', additionalProperties: true },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { slug, type, displayName, config } = request.body;

      if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
        return reply.code(400).send({
          error: '标识只能包含小写字母、数字和连字符，且不能以连字符开头或结尾',
        });
      }

      if (slug.length > 50) {
        return reply.code(400).send({ error: '标识长度不能超过 50 个字符' });
      }

      if (slug === 'local') {
        return reply.code(400).send({ error: '不能使用 "local" 作为存储标识' });
      }

      const creatableTypes = fastify.storage
        .listProviderTypes()
        .filter((m) => m.canCreateMultiple)
        .map((m) => m.type);

      if (!creatableTypes.includes(type)) {
        return reply.code(400).send({
          error: `不支持创建的存储类型: ${type}，可选: ${creatableTypes.join(', ')}`,
        });
      }

      try {
        const [existing] = await db
          .select()
          .from(storageProviders)
          .where(eq(storageProviders.slug, slug))
          .limit(1);

        if (existing) {
          return reply.code(409).send({ error: `标识 "${slug}" 已存在` });
        }

        const secretFields = getStorageProviderSecretFields(type);
        const storedConfig = mergeAndEncryptProviderConfig({}, config || {}, secretFields);

        try {
          const validator = await createStorageProvider(type, storedConfig);
          validator.validateDraftConfig(storedConfig);
        } catch (validationError) {
          return reply.code(400).send({ error: validationError.message });
        }

        const allProviders = await db
          .select({ displayOrder: storageProviders.displayOrder })
          .from(storageProviders);
        const maxOrder = allProviders.length > 0
          ? Math.max(...allProviders.map((p) => p.displayOrder))
          : 0;

        const [created] = await db
          .insert(storageProviders)
          .values({
            slug,
            type,
            isEnabled: false,
            displayName,
            displayOrder: maxOrder + 1,
            config: JSON.stringify(storedConfig),
          })
          .returning();

        if (fastify.oplog) {
          try {
            await fastify.oplog.add({
              action: OPLOG_ACTIONS.SETTING_UPDATE,
              targetType: OPLOG_TARGET_TYPES.SETTING,
              targetId: created.id,
              moderatorId: request.user.id,
              previousStatus: null,
              newStatus: 'disabled',
              targetLabel: `新增存储服务（${displayName}）`,
              ip: request.ip,
              metadata: { slug, type, operation: 'create' },
            });
          } catch (oplogErr) {
            fastify.log.warn(oplogErr, `[存储] 写入新增审计日志失败: ${slug}`);
          }
        }

        fastify.log.info(`[存储] 创建存储服务商: ${displayName} (${slug}, type=${type})`);

        const metadata = getStorageProviderMetadata(type);
        return {
          message: '存储服务商已创建',
          slug,
          provider: serializeAdminStorageProvider(created, metadata, secretFields, {
            fileCount: 0,
          }),
        };
      } catch (error) {
        fastify.log.error(error, '[存储] 创建存储服务商失败');
        return reply.code(500).send({ error: '创建存储服务商失败' });
      }
    }
  );

  /**
   * 删除存储服务商（管理员）
   * - 禁止删除不可删除类型（如 local）、启用中的服务商，以及仍有历史文件引用的服务商
   */
  fastify.delete(
    '/:slug',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      schema: {
        tags: ['storage-providers', 'admin'],
        description: '删除存储服务商（仅管理员）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            slug: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              message: { type: 'string' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { slug } = request.params;

      try {
        const [record] = await db
          .select()
          .from(storageProviders)
          .where(eq(storageProviders.slug, slug))
          .limit(1);

        if (!record) {
          return reply.code(404).send({ error: '存储服务商不存在' });
        }

        const metadata = getStorageProviderMetadata(record.type);
        if (record.type === 'local' || metadata?.canDelete === false) {
          return reply.code(400).send({ error: '该存储服务商不可删除' });
        }

        if (record.isEnabled) {
          return reply.code(400).send({ error: '请先切换到其他存储服务商后再删除' });
        }

        // 引用保护：仍有历史文件指向该服务商时禁止删除，防止后续下载/删除报 PROVIDER_NOT_CONFIGURED
        const fileCount = await getFileCountBySlug(slug);
        if (fileCount > 0) {
          return reply.code(409).send({
            error: `该存储服务商下仍有 ${fileCount} 个已上传文件，请先清理或迁移历史文件后再删除`,
          });
        }

        await db
          .delete(storageProviders)
          .where(eq(storageProviders.slug, slug));

        await fastify.storage.invalidateCache(slug);

        if (fastify.oplog) {
          try {
            await fastify.oplog.add({
              action: OPLOG_ACTIONS.SETTING_UPDATE,
              targetType: OPLOG_TARGET_TYPES.SETTING,
              targetId: record.id,
              moderatorId: request.user.id,
              previousStatus: 'disabled',
              newStatus: 'deleted',
              targetLabel: `删除存储服务（${record.displayName || slug}）`,
              ip: request.ip,
              metadata: { slug, type: record.type, operation: 'delete' },
            });
          } catch (oplogErr) {
            fastify.log.warn(oplogErr, `[存储] 写入删除审计日志失败: ${slug}`);
          }
        }

        fastify.log.info(`[存储] 删除存储服务商: ${record.displayName} (${slug})`);

        return { message: '存储服务商已删除' };
      } catch (error) {
        fastify.log.error(error, '[存储] 删除存储服务商失败');
        return reply.code(500).send({ error: '删除存储服务商失败' });
      }
    }
  );
}
