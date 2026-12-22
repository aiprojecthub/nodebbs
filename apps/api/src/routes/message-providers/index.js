/**
 * 消息服务提供商配置与投递日志统一路由
 * 路径前缀: /api/message-providers
 *
 * 固定路由优先注册（避免被 /:channel 匹配）：
 * - GET  /status                      公开查询各渠道可用状态（不暴露底层服务商）
 * - GET  /logs                        管理员分页查询消息投递日志
 * - GET  /:channel                    获取指定渠道提供商列表（管理员含脱敏配置与驱动元数据）
 * - PATCH /:channel/:provider         管理员更新配置（密钥静态加密、事务互斥启用、配置校验、写 oplog）
 * - POST /:channel/:provider/test     管理员真实测试发送（支持邮件与短信）
 */
import { messageProviders, messageLogs } from '../../db/schema.js';
import { eq, and, desc, count, ilike, or } from 'drizzle-orm';
import {
  parseRawConfig,
  decryptProviderConfig,
  mergeAndEncryptProviderConfig,
  serializeAdminMessageProvider,
} from '../../plugins/message/utils/secretConfig.js';
import {
  renderEmailLayout,
  escapeHtml,
} from '../../plugins/message/templates/email/index.js';
import {
  getSmsTemplate,
  listSmsTemplates,
} from '../../plugins/message/templates/sms/index.js';
import { OPLOG_ACTIONS, OPLOG_TARGET_TYPES } from '../../constants/oplog.js';

const CHANNEL_LABELS = {
  email: '邮件',
  sms: '短信',
};

function getChannelLabel(channel) {
  return CHANNEL_LABELS[channel] || channel;
}

export default async function messageProvidersRoutes(fastify) {
  const db = fastify.db;

  // ============= 1. 公开渠道状态（固定路径优先）=============

  fastify.get(
    '/status',
    {
      schema: {
        tags: ['message-providers'],
        description: '获取各消息渠道的启用状态（公开，不暴露底层具体服务商）',
        response: {
          200: {
            type: 'object',
            additionalProperties: {
              type: 'object',
              properties: {
                enabled: { type: 'boolean' },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await fastify.message.getChannelStatus();
      } catch (error) {
        fastify.log.error(error, '[消息] 获取渠道状态失败');
        return reply.code(500).send({ error: '获取渠道状态失败' });
      }
    }
  );

  // ============= 2. 投递日志查询（仅管理员，固定路径优先）=============

  fastify.get(
    '/logs',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      schema: {
        tags: ['message-providers', 'admin'],
        description: '分页查询消息投递日志（仅管理员）',
        security: [{ bearerAuth: [] }],
        querystring: {
          type: 'object',
          properties: {
            channel: { type: 'string' },
            provider: { type: 'string' },
            status: { type: 'string', enum: ['sent', 'failed', 'all'] },
            search: { type: 'string' },
            page: { type: 'integer', minimum: 1, default: 1 },
            limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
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
                    id: { type: 'number' },
                    channel: { type: 'string' },
                    provider: { type: 'string' },
                    template: { type: ['string', 'null'] },
                    recipient: { type: 'string' },
                    subject: { type: ['string', 'null'] },
                    status: { type: 'string' },
                    messageId: { type: ['string', 'null'] },
                    errorCode: { type: ['string', 'null'] },
                    errorMessage: { type: ['string', 'null'] },
                    durationMs: { type: ['number', 'null'] },
                    scene: { type: ['string', 'null'] },
                    userId: { type: ['number', 'null'] },
                    createdAt: { type: 'string' },
                  },
                },
              },
              total: { type: 'number' },
              page: { type: 'number' },
              limit: { type: 'number' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const {
          channel,
          provider,
          status,
          search,
          page = 1,
          limit = 20,
        } = request.query;

        const conditions = [];
        if (channel && channel !== 'all') {
          conditions.push(eq(messageLogs.channel, channel));
        }
        if (provider && provider !== 'all') {
          conditions.push(eq(messageLogs.provider, provider));
        }
        if (status && status !== 'all') {
          conditions.push(eq(messageLogs.status, status));
        }
        if (search && search.trim()) {
          const keyword = `%${search.trim()}%`;
          conditions.push(
            or(
              ilike(messageLogs.recipient, keyword),
              ilike(messageLogs.provider, keyword),
              ilike(messageLogs.template, keyword),
              ilike(messageLogs.subject, keyword),
              ilike(messageLogs.errorMessage, keyword),
              ilike(messageLogs.scene, keyword)
            )
          );
        }

        const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
        const offset = (page - 1) * limit;

        const [items, totalRows] = await Promise.all([
          db
            .select()
            .from(messageLogs)
            .where(whereClause)
            .orderBy(desc(messageLogs.createdAt), desc(messageLogs.id))
            .limit(limit)
            .offset(offset),
          db
            .select({ count: count() })
            .from(messageLogs)
            .where(whereClause),
        ]);

        return {
          items,
          total: Number(totalRows[0]?.count || 0),
          page,
          limit,
        };
      } catch (error) {
        fastify.log.error(error, '[消息] 查询投递日志失败');
        return reply.code(500).send({ error: '查询投递日志失败' });
      }
    }
  );

  // ============= 3. 获取指定渠道的提供商配置 =============

  fastify.get(
    '/:channel',
    {
      preHandler: [fastify.optionalAuth],
      schema: {
        tags: ['message-providers'],
        description: '获取指定渠道的消息提供商配置',
        params: {
          type: 'object',
          required: ['channel'],
          properties: {
            channel: { type: 'string' },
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
                  additionalProperties: true,
                },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { channel } = request.params;
      const channelInstance = fastify.message.getChannel(channel);
      if (!channelInstance) {
        return reply.code(404).send({ error: `不支持的消息渠道: ${channel}` });
      }

      try {
        const canManage = await fastify.permission.can(request, 'dashboard.settings');

        if (canManage) {
          const results = await db
            .select()
            .from(messageProviders)
            .where(eq(messageProviders.channel, channel))
            .orderBy(messageProviders.displayOrder);

          const items = results.map((row) => {
            const metadata = fastify.message.getProviderMetadata(channel, row.provider);
            const secretFields = channelInstance.getSecretFields(row.provider);
            return serializeAdminMessageProvider(row, metadata, secretFields);
          });

          return { items };
        }

        // 公开访问仅返回该渠道是否已启用，不泄露具体服务商标识与配置
        const enabled = await channelInstance.isEnabled();
        return {
          items: enabled ? [{ channel, isEnabled: true }] : [],
        };
      } catch (error) {
        fastify.log.error(error, `[消息] 获取${getChannelLabel(channel)}配置失败`);
        return reply.code(500).send({ error: `获取${getChannelLabel(channel)}配置失败` });
      }
    }
  );

  // ============= 4. 更新指定渠道提供商配置（仅管理员）=============

  fastify.patch(
    '/:channel/:provider',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      schema: {
        tags: ['message-providers', 'admin'],
        description: '更新消息提供商配置（仅管理员）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['channel', 'provider'],
          properties: {
            channel: { type: 'string' },
            provider: { type: 'string' },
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
      const { channel, provider } = request.params;
      const updateData = request.body || {};

      const channelInstance = fastify.message.getChannel(channel);
      if (!channelInstance) {
        return reply.code(404).send({ error: `不支持的消息渠道: ${channel}` });
      }

      const channelLabel = getChannelLabel(channel);

      try {
        const [existing] = await db
          .select()
          .from(messageProviders)
          .where(
            and(
              eq(messageProviders.channel, channel),
              eq(messageProviders.provider, provider)
            )
          )
          .limit(1);

        if (!existing) {
          return reply.code(404).send({ error: `${channelLabel}提供商不存在` });
        }

        const secretFields = channelInstance.getSecretFields(provider);
        const existingConfig = parseRawConfig(existing.config);

        const nextStoredConfig =
          updateData.config !== undefined
            ? mergeAndEncryptProviderConfig(existingConfig, updateData.config, secretFields)
            : mergeAndEncryptProviderConfig(existingConfig, {}, secretFields);

        const willBeEnabled =
          updateData.isEnabled !== undefined ? updateData.isEnabled : existing.isEnabled;

        // 启用或处于启用态时，必须可正常解密并通过完整驱动配置校验；
        // 停用态允许保存草稿或关闭服务商，避免密钥轮换/解密失败导致 500 死锁
        if (willBeEnabled) {
          let decryptedCandidate;
          try {
            decryptedCandidate = decryptProviderConfig(nextStoredConfig, secretFields);
          } catch (decryptError) {
            fastify.log.warn(
              decryptError,
              `[消息] ${channel}/${provider} 密钥解密失败（可能因 ENCRYPTION_KEY 变更）`
            );
            return reply.code(400).send({
              error: '已有密钥解密失败（可能因加密密钥已变更），请重新填写敏感密钥并保存后再启用',
            });
          }

          try {
            channelInstance.validateConfig(provider, decryptedCandidate);
          } catch (validationError) {
            return reply.code(400).send({ error: validationError.message });
          }
        } else if (updateData.config !== undefined) {
          // 停用态仍委托驱动校验草稿安全约束（如端口范围、外部端点 SSRF）
          try {
            channelInstance.validateDraftConfig(provider, nextStoredConfig);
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

        if (Object.keys(setData).length > 0) {
          if (updateData.isEnabled === true) {
            // 事务 + 行锁（FOR UPDATE）串行化同渠道并发启用，彻底避免双启用竞态
            updatedRow = await db.transaction(async (tx) => {
              await tx
                .select({ id: messageProviders.id })
                .from(messageProviders)
                .where(eq(messageProviders.channel, channel))
                .for('update');

              await tx
                .update(messageProviders)
                .set({ isEnabled: false })
                .where(
                  and(
                    eq(messageProviders.channel, channel),
                    eq(messageProviders.isEnabled, true)
                  )
                );

              const [row] = await tx
                .update(messageProviders)
                .set(setData)
                .where(
                  and(
                    eq(messageProviders.channel, channel),
                    eq(messageProviders.provider, provider)
                  )
                )
                .returning();

              return row;
            });
          } else {
            const [row] = await db
              .update(messageProviders)
              .set(setData)
              .where(
                and(
                  eq(messageProviders.channel, channel),
                  eq(messageProviders.provider, provider)
                )
              )
              .returning();
            updatedRow = row;
          }
        }

        // 互斥启用时失效整个渠道缓存并释放被停用服务商的连接池；否则仅失效当前提供商
        if (updateData.isEnabled === true) {
          await fastify.message.invalidateCache(channel);
        } else {
          await fastify.message.invalidateCache(channel, provider);
        }

        // 记录审计日志（绝不记录密钥明文）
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
              targetLabel: `发信通道（${channelLabel} / ${updatedRow.displayName || provider}）`,
              ip: request.ip,
              metadata: {
                channel,
                provider,
                isEnabledChanged:
                  updateData.isEnabled !== undefined &&
                  updateData.isEnabled !== existing.isEnabled,
                updatedConfigKeys,
              },
            });
          } catch (oplogErr) {
            fastify.log.warn(oplogErr, `[消息] 写入配置变更审计日志失败: ${channel}/${provider}`);
          }
        }

        fastify.log.info(`[消息] ${channelLabel}提供商 ${provider} 配置已更新`);

        const metadata = fastify.message.getProviderMetadata(channel, provider);
        return {
          message: `${channelLabel}配置已更新`,
          provider: serializeAdminMessageProvider(updatedRow, metadata, secretFields),
        };
      } catch (error) {
        fastify.log.error(error, `[消息] 更新${channelLabel}配置失败`);
        return reply.code(500).send({ error: `更新${channelLabel}配置失败` });
      }
    }
  );

  // ============= 5. 测试指定渠道提供商配置（仅管理员）=============

  fastify.post(
    '/:channel/:provider/test',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      config: { rateLimitTier: 'sensitive' },
      schema: {
        tags: ['message-providers', 'admin'],
        description: '测试消息提供商配置并发送测试消息（仅管理员）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['channel', 'provider'],
          properties: {
            channel: { type: 'string' },
            provider: { type: 'string' },
          },
        },
        body: {
          type: 'object',
          properties: {
            testEmail: { type: 'string' },
            testPhone: { type: 'string' },
            to: { type: 'string' },
            template: { type: 'string' },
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
    async (request, reply) => {
      const { channel, provider } = request.params;
      const body = request.body || {};

      const channelInstance = fastify.message.getChannel(channel);
      if (!channelInstance) {
        return reply.code(404).send({ error: `不支持的消息渠道: ${channel}` });
      }

      const channelLabel = getChannelLabel(channel);

      try {
        const [providerRecord] = await db
          .select()
          .from(messageProviders)
          .where(
            and(
              eq(messageProviders.channel, channel),
              eq(messageProviders.provider, provider)
            )
          )
          .limit(1);

        if (!providerRecord) {
          return reply.code(404).send({ error: `${channelLabel}提供商不存在` });
        }

        let parsedRecord;
        try {
          parsedRecord = channelInstance.parseConfig(providerRecord);
        } catch (decryptError) {
          fastify.log.warn(
            decryptError,
            `[消息] 测试 ${channel}/${provider} 时密钥解密失败`
          );
          return {
            success: false,
            message: '配置密钥解密失败（可能因加密密钥已变更），请重新输入并保存敏感密钥后再测试',
          };
        }

        // 先校验配置完整性
        try {
          channelInstance.validateConfig(provider, parsedRecord.config);
        } catch (validationError) {
          return { success: false, message: validationError.message };
        }

        // ===== 邮件测试发送 =====
        if (channel === 'email') {
          const targetEmail = String(body.testEmail || body.to || '').trim();
          if (!targetEmail) {
            return { success: true, message: '邮件配置验证通过' };
          }

          try {
            const siteContext = await fastify.message.email.getSiteContext();
            const safeProviderName = escapeHtml(providerRecord.displayName || provider);
            const sentAt = new Date().toLocaleString('zh-CN', { hour12: false });

            const html = renderEmailLayout({
              title: '邮件服务测试',
              preheader: `来自 ${providerRecord.displayName || provider} 的测试邮件`,
              brandName: siteContext.siteName,
              eyebrow: '系统测试',
              heading: '邮件服务配置测试成功',
              bodyHtml: `
                <p style="margin: 0 0 14px;">这是一封通过 <strong style="color: #09090b;">${safeProviderName}</strong> 发送的测试邮件。</p>
                <p style="margin: 0 0 14px; color: #52525b;">如果你收到这封邮件，说明当前邮件服务配置正确且可正常投递。</p>
                <p style="margin: 18px 0 0; font-size: 12px; color: #71717a;">发送时间：${escapeHtml(sentAt)}</p>
              `.trim(),
              footerHtml: '本邮件由管理后台「发信通道」测试功能触发。',
            });

            await fastify.message.send({
              channel: 'email',
              to: targetEmail,
              subject: `${siteContext.siteName} - 邮件服务测试`,
              html,
              text: `邮件服务配置测试成功\n\n这是一封通过 ${providerRecord.displayName || provider} 发送的测试邮件。\n发送时间：${sentAt}`,
              provider,
              wait: true,
              meta: {
                scene: 'admin_test',
                userId: request.user.id,
              },
            });

            return { success: true, message: `测试邮件已发送到 ${targetEmail}` };
          } catch (error) {
            fastify.log.error(error, '[消息] 发送测试邮件失败');
            return { success: false, message: `发送测试邮件失败: ${error.message}` };
          }
        }

        // ===== 短信测试发送（复用已配置的业务模板）=====
        if (channel === 'sms') {
          const targetPhone = String(body.testPhone || body.to || '').trim();
          if (!targetPhone) {
            return { success: true, message: '短信配置验证通过' };
          }

          const availableTemplates = listSmsTemplates();
          const templateName =
            body.template || availableTemplates[0]?.name || 'SMS_LOGIN';
          const templateDef = getSmsTemplate(templateName);

          if (!templateDef) {
            return {
              success: false,
              message: `不支持的短信模板: ${templateName}`,
            };
          }

          const templatesMap = parsedRecord.config?.templates || {};
          if (!templatesMap[templateName]) {
            return {
              success: false,
              message: `请先为模板「${templateDef.description} (${templateName})」配置云服务商真实模板 ID 并保存后再测试`,
            };
          }

          // 按模板声明的参数构建测试变量
          const testData = { ...(templateDef.sampleData || {}) };
          for (const param of templateDef.params || []) {
            if (testData[param] === undefined || testData[param] === '') {
              testData[param] = param === 'code' ? '123456' : 'test';
            }
          }

          try {
            await fastify.message.send({
              channel: 'sms',
              to: targetPhone,
              template: templateName,
              data: testData,
              provider,
              wait: true,
              meta: {
                scene: 'admin_test',
                userId: request.user.id,
              },
            });

            return {
              success: true,
              message: `测试短信（${templateDef.description}）已发送到 ${targetPhone}`,
            };
          } catch (error) {
            fastify.log.error(error, '[消息] 发送测试短信失败');
            return { success: false, message: `发送测试短信失败: ${error.message}` };
          }
        }

        return { success: true, message: `${channelLabel}配置验证通过` };
      } catch (error) {
        fastify.log.error(error, `[消息] 测试${channelLabel}配置失败`);
        return reply.code(500).send({ error: `测试${channelLabel}配置失败` });
      }
    }
  );
}
