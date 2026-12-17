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
  async function getFileCountBySlug(slug, client = db) {
    const [row] = await client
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
        const invalidatedSlugs = [slug];
        let existing = null;
        let secretFields = [];
        let updatedRow = null;

        // 事务 + 行锁串行化读-改-写：
        // - 变更启用态时按 id 升序锁全表，防止双启用竞态、死锁及关闭最后一个启用存储商
        // - 仅更新配置时锁定目标行，防止并发覆盖或锁外快照陈旧
        const txResult = await db.transaction(async (tx) => {
          let targetRow = null;
          let lockedRows = [];

          if (updateData.isEnabled !== undefined) {
            lockedRows = await tx
              .select()
              .from(storageProviders)
              .orderBy(asc(storageProviders.id))
              .for('update');
            targetRow = lockedRows.find((r) => r.slug === slug) || null;
          } else {
            const [row] = await tx
              .select()
              .from(storageProviders)
              .where(eq(storageProviders.slug, slug))
              .for('update')
              .limit(1);
            targetRow = row || null;
          }

          if (!targetRow) {
            return { errorStatus: 404, errorMessage: '存储服务商不存在' };
          }

          // 禁止停用当前唯一启用中的存储服务商，避免前端全显停用而后端静默回退本地写入
          if (updateData.isEnabled === false && targetRow.isEnabled) {
            const otherEnabled = lockedRows.some((r) => r.slug !== slug && r.isEnabled);
            if (!otherEnabled) {
              return {
                errorStatus: 400,
                errorMessage: '系统至少需要保留一个启用中的存储服务商，请直接启用目标存储服务商进行切换',
              };
            }
          }

          const rowSecretFields = getStorageProviderSecretFields(targetRow.type);
          const existingConfig = parseRawConfig(targetRow.config);

          const nextStoredConfig =
            updateData.config !== undefined
              ? mergeAndEncryptProviderConfig(existingConfig, updateData.config, rowSecretFields)
              : mergeAndEncryptProviderConfig(existingConfig, {}, rowSecretFields);

          const willBeEnabled =
            updateData.isEnabled !== undefined ? updateData.isEnabled : targetRow.isEnabled;

          // 启用或处于启用态时，必须可正常解密并通过完整驱动校验；
          // 停用态允许保存草稿或关闭服务商，避免密钥轮换/解密失败导致 500 死锁
          if (willBeEnabled) {
            let decryptedCandidate;
            try {
              decryptedCandidate = decryptProviderConfig(nextStoredConfig, rowSecretFields);
            } catch (decryptError) {
              fastify.log.warn(
                decryptError,
                `[存储] ${slug} 密钥解密失败（可能因 ENCRYPTION_KEY 变更）`
              );
              return {
                errorStatus: 400,
                errorMessage:
                  '已有密钥解密失败（可能因加密密钥已变更），请重新填写敏感密钥并保存后再启用',
              };
            }

            let validator;
            try {
              validator = await createStorageProvider(targetRow.type, decryptedCandidate);
              validator.validateConfig(decryptedCandidate);
            } catch (validationError) {
              return { errorStatus: 400, errorMessage: validationError.message };
            } finally {
              await validator?.destroy?.().catch(() => {});
            }
          } else if (updateData.config !== undefined) {
            let validator;
            try {
              validator = await createStorageProvider(targetRow.type, nextStoredConfig);
              validator.validateDraftConfig(nextStoredConfig);
            } catch (validationError) {
              return { errorStatus: 400, errorMessage: validationError.message };
            } finally {
              await validator?.destroy?.().catch(() => {});
            }
          }

          const setData = {};
          if (updateData.isEnabled !== undefined) setData.isEnabled = updateData.isEnabled;
          if (updateData.displayName !== undefined) setData.displayName = updateData.displayName;
          if (updateData.displayOrder !== undefined) setData.displayOrder = updateData.displayOrder;

          const nextConfigStr = JSON.stringify(nextStoredConfig);
          if (updateData.config !== undefined || nextConfigStr !== targetRow.config) {
            setData.config = nextConfigStr;
          }

          let nextRow = targetRow;
          if (Object.keys(setData).length > 0) {
            if (updateData.isEnabled === true) {
              for (const r of lockedRows) {
                if (r.isEnabled && r.slug !== slug) {
                  invalidatedSlugs.push(r.slug);
                }
              }

              await tx
                .update(storageProviders)
                .set({ isEnabled: false })
                .where(eq(storageProviders.isEnabled, true));
            }

            const [row] = await tx
              .update(storageProviders)
              .set(setData)
              .where(eq(storageProviders.slug, slug))
              .returning();
            nextRow = row;
          }

          return {
            existing: targetRow,
            secretFields: rowSecretFields,
            updatedRow: nextRow,
          };
        });

        if (txResult.errorStatus) {
          return reply.code(txResult.errorStatus).send({ error: txResult.errorMessage });
        }

        ({ existing, secretFields, updatedRow } = txResult);

        // 精准失效本次涉及的所有 slug（含被切下线的旧服务商与当前服务商）及 active Redis 缓存，不破坏无关历史 provider 连接
        await fastify.storage.invalidateCache(invalidatedSlugs);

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
      config: { rateLimitTier: 'sensitive' },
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

        let validator;
        try {
          validator = await createStorageProvider(type, storedConfig);
          validator.validateDraftConfig(storedConfig);
        } catch (validationError) {
          return reply.code(400).send({ error: validationError.message });
        } finally {
          await validator?.destroy?.().catch(() => {});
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
        // 事务 + 行锁防止「检查启用态/文件引用」与「删除」之间发生 TOCTOU 竞态
        const txResult = await db.transaction(async (tx) => {
          const [target] = await tx
            .select()
            .from(storageProviders)
            .where(eq(storageProviders.slug, slug))
            .for('update')
            .limit(1);

          if (!target) {
            return { errorStatus: 404, errorMessage: '存储服务商不存在' };
          }

          const metadata = getStorageProviderMetadata(target.type);
          if (target.type === 'local' || metadata?.canDelete === false) {
            return { errorStatus: 400, errorMessage: '该存储服务商不可删除' };
          }

          if (target.isEnabled) {
            return { errorStatus: 400, errorMessage: '请先切换到其他存储服务商后再删除' };
          }

          // 引用保护：仍有历史文件指向该服务商时禁止删除，防止后续下载/删除报 PROVIDER_NOT_CONFIGURED
          const fileCount = await getFileCountBySlug(slug, tx);
          if (fileCount > 0) {
            return {
              errorStatus: 409,
              errorMessage: `该存储服务商下仍有 ${fileCount} 个已上传文件，请先清理或迁移历史文件后再删除`,
            };
          }

          await tx
            .delete(storageProviders)
            .where(eq(storageProviders.slug, slug));

          return { record: target };
        });

        if (txResult.errorStatus) {
          return reply.code(txResult.errorStatus).send({ error: txResult.errorMessage });
        }

        const { record } = txResult;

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
