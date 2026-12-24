import db from '../../db/index.js';
import { systemSettings } from '../../db/schema.js';
import { eq } from 'drizzle-orm';
import {
  ACCESS_LEVEL,
  SETTING_KEYS,
  SETTINGS_MAP,
} from '../../config/systemSettings.js';
import { sendWebhookRequest, DEFAULT_TIMEOUT_MS } from '../../utils/webhook.js';
import {
  WEBHOOK_CHANNELS,
  getWebhookChannelAdapter,
  isValidWebhookChannel,
} from '../../utils/webhookChannels.js';
import {
  buildWebhookAuditSummary,
  isSameEffectiveWebhookUrl,
  normalizeWebhookConfig,
  resolveWebhookSecret,
  sanitizeWebhookConfigForResponse,
} from '../../utils/webhookConfig.js';
import {
  clearWebhookDeliveryLogs,
  getWebhookDeliveryLogs,
  recordWebhookDelivery,
} from '../../services/webhookDeliveryLog.js';
import { OPLOG_ACTIONS, OPLOG_TARGET_TYPES } from '../../constants/oplog.js';

// 高危/代码注入/安全防护类系统配置：修改后写入操作日志以供审计追溯
const AUDITED_SETTING_LABELS = {
  site_analytics_config: '站点统计配置',
  site_analytics_scripts: '站点统计自定义脚本',
  site_footer_html: '页脚自定义 HTML',
  rate_limit_config: '分级访问限速配置',
  rate_limit_enabled: '访问限速总开关（旧版兼容键）',
  rate_limit_window_ms: '访问限速时间窗口（旧版兼容键）',
  rate_limit_max_requests: '访问限速最大请求数（旧版兼容键）',
  rate_limit_auth_multiplier: '访问限速已登录倍数（旧版兼容键）',
  webhook_config: 'Webhook 集成配置',
};

/**
 * 对管理端接口响应中的敏感配置值做脱敏处理（不修改底层缓存引用）
 */
function sanitizeSettingValueForResponse(key, value) {
  if (key === 'webhook_config') {
    return sanitizeWebhookConfigForResponse(value);
  }
  return value;
}

/**
 * 检查用户是否有权限访问某个设置
 */
function canAccessSetting(setting, canManageSettings) {
  if (!setting) return false;

  const { accessLevel } = setting;

  // 公开设置所有人都可以访问
  if (accessLevel === ACCESS_LEVEL.PUBLIC) {
    return true;
  }

  // 管理员级别设置（与 PATCH /:key 的 dashboard.settings 权限保持一致）
  if (accessLevel === ACCESS_LEVEL.ADMIN) {
    return Boolean(canManageSettings);
  }

  return false;
}

/**
 * 根据用户权限过滤设置
 */
function filterSettingsByAccess(settings, canManageSettings) {
  const filtered = {};

  for (const [key, entry] of Object.entries(settings)) {
    const settingConfig = SETTINGS_MAP[key];
    if (canAccessSetting(settingConfig, canManageSettings)) {
      filtered[key] = {
        ...entry,
        value: sanitizeSettingValueForResponse(key, entry.value),
      };
    }
  }

  return filtered;
}

export default async function settingsRoutes(fastify) {
  async function hasSettingsAccess(request) {
    if (!request.user) return false;
    if (request.user.isAdmin || request.user.role === 'admin') return true;
    if (fastify.permission) {
      return fastify.permission.hasAnyPermission(request.user.id, ['dashboard.settings']);
    }
    return false;
  }

  // 获取所有系统配置（根据用户权限过滤）
  fastify.get(
    '/',
    {
      preHandler: [fastify.optionalAuth],
      schema: {
        tags: ['settings'],
        description: '获取所有系统配置（根据用户角色返回不同的设置）',
      },
    },
    async (request, reply) => {
      try {
        const formattedSettings = await fastify.settings.getDetailedSettings();

        const canManageSettings = await hasSettingsAccess(request);
        const filteredSettings = filterSettingsByAccess(
          formattedSettings,
          canManageSettings
        );

        return filteredSettings;
      } catch (error) {
        fastify.log.error(error, 'Error fetching settings');
        return reply.code(500).send({ error: '获取系统配置失败' });
      }
    }
  );

  // 获取特定配置（根据权限控制访问）
  fastify.get(
    '/:key',
    {
      preHandler: [fastify.optionalAuth],
      schema: {
        tags: ['settings'],
        description: '获取特定系统配置（根据用户角色判断访问权限）',
        params: {
          type: 'object',
          required: ['key'],
          properties: {
            key: { type: 'string' },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const { key } = request.params;

        // 检查设置是否在定义的列表中
        const settingConfig = SETTINGS_MAP[key];
        if (!settingConfig) {
          return reply.code(404).send({ error: '配置项不存在' });
        }

        // 检查用户是否有权限访问此设置
        const canManageSettings = await hasSettingsAccess(request);
        if (!canAccessSetting(settingConfig, canManageSettings)) {
          return reply.code(403).send({ error: '无权访问此配置项' });
        }

        const detailedSettings = await fastify.settings.getDetailedSettings();
        const entry = detailedSettings[key];

        return {
          key,
          value: sanitizeSettingValueForResponse(key, entry.value),
          valueType: entry.valueType,
          description: entry.description,
        };
      } catch (error) {
        fastify.log.error(error, 'Error fetching setting');
        return reply.code(500).send({ error: '获取配置失败' });
      }
    }
  );

  // 更新配置（仅管理员）
  fastify.patch(
    '/:key',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      schema: {
        tags: ['settings'],
        description: '更新系统配置（仅管理员）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['key'],
          properties: {
            key: { type: 'string' },
          },
        },
        body: {
          type: 'object',
          required: ['value'],
          // Don't specify value type in schema, validate in handler
        },
      },
    },
    async (request, reply) => {
      try {
        const { key } = request.params;
        const { value } = request.body;

        if (value === undefined) {
          return reply.code(400).send({ error: '缺少 value 参数' });
        }

        // 检查设置是否在定义的列表中
        const settingConfig = SETTINGS_MAP[key];
        if (!settingConfig) {
          return reply.code(404).send({ error: '配置项不存在或不允许修改' });
        }

        // 获取现有配置（若数据库尚未 seed 该新增配置项，则按 SETTING_KEYS 定义插入）
        const [existing] = await db
          .select()
          .from(systemSettings)
          .where(eq(systemSettings.key, key))
          .limit(1);

        const valueType = existing ? existing.valueType : settingConfig.valueType;

        // 验证值类型
        let stringValue;
        if (valueType === 'boolean') {
          if (typeof value !== 'boolean') {
            return reply.code(400).send({ error: '值类型必须为 boolean' });
          }
          stringValue = value.toString();
        } else if (valueType === 'number') {
          if (typeof value !== 'number' || isNaN(value)) {
            return reply.code(400).send({ error: '值类型必须为 number' });
          }
          stringValue = value.toString();
        } else if (valueType === 'json') {
          if (typeof value !== 'object' && !Array.isArray(value)) {
            return reply.code(400).send({ error: '值类型必须为 json (object or array)' });
          }
          stringValue = JSON.stringify(value);
        } else {
          if (typeof value !== 'string') {
            return reply.code(400).send({ error: '值类型必须为 string' });
          }
          stringValue = value;
        }

        // 验证枚举类型的值
        if (settingConfig.validValues && !settingConfig.validValues.includes(value)) {
          return reply.code(400).send({
            error: `值必须是以下之一: ${settingConfig.validValues.join(', ')}`,
          });
        }

        // 解析已有值（供含密钥保留语义的配置校验使用）
        let existingParsedValue;
        if (existing) {
          if (valueType === 'json') {
            try {
              existingParsedValue = JSON.parse(existing.value);
            } catch {
              existingParsedValue = undefined;
            }
          } else {
            existingParsedValue = existing.value;
          }
        }

        // 执行配置项自定义校验（如 URL 前缀格式检查、Webhook 密钥保留与加密）
        let finalValue = value;
        if (typeof settingConfig.validate === 'function') {
          const validation = settingConfig.validate(value, {
            existingValue: existingParsedValue,
          });
          if (!validation.valid) {
            return reply.code(400).send({
              error: validation.error || '配置值格式无效',
            });
          }
          if (validation.value !== undefined) {
            finalValue = validation.value;
            stringValue =
              valueType === 'json'
                ? JSON.stringify(validation.value)
                : String(validation.value);
          }
        }

        // 更新或插入配置
        let updated;
        if (existing) {
          [updated] = await db
            .update(systemSettings)
            .set({
              value: stringValue,
              updatedBy: request.user.id,
            })
            .where(eq(systemSettings.key, key))
            .returning();
        } else {
          [updated] = await db
            .insert(systemSettings)
            .values({
              key,
              value: stringValue,
              valueType: settingConfig.valueType,
              description: settingConfig.description,
              updatedBy: request.user.id,
            })
            .returning();
        }

        // 清除缓存
        fastify.settings.clearCache();

        // 高危配置修改写入操作日志（失败不阻断配置保存；含密钥配置严格脱敏）
        if (AUDITED_SETTING_LABELS[key] && fastify.oplog) {
          try {
            const prevLen = typeof existing?.value === 'string' ? existing.value.length : 0;
            const nextLen = typeof stringValue === 'string' ? stringValue.length : 0;
            const auditMetadata =
              key === 'webhook_config'
                ? {
                    key,
                    ...buildWebhookAuditSummary(existingParsedValue, finalValue),
                  }
                : {
                    key,
                    previousLength: prevLen,
                    newLength: nextLen,
                    ...(valueType === 'json'
                      ? {
                          previousSummary: existing?.value ? existing.value.slice(0, 500) : null,
                          newSummary: stringValue.slice(0, 500),
                        }
                      : {}),
                  };

            await fastify.oplog.add({
              action: OPLOG_ACTIONS.SETTING_UPDATE,
              targetType: OPLOG_TARGET_TYPES.SETTING,
              targetId: updated.id,
              moderatorId: request.user.id,
              targetLabel: AUDITED_SETTING_LABELS[key],
              ip: request.ip,
              metadata: auditMetadata,
            });
          } catch (oplogError) {
            fastify.log.error(oplogError, `[settings] 记录配置变更审计日志失败: ${key}`);
          }
        }

        return {
          key: updated.key,
          value: sanitizeSettingValueForResponse(updated.key, finalValue),
          valueType: updated.valueType,
          description: updated.description,
          updatedAt: updated.updatedAt,
        };
      } catch (error) {
        fastify.log.error(error, 'Error updating setting');
        return reply.code(500).send({ error: '更新配置失败' });
      }
    }
  );

  // 应急重置访问限速计数（按 IP / 用户 ID / 全量清理 Redis 计数）
  fastify.post(
    '/rate-limit/reset',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      schema: {
        tags: ['settings'],
        description: '应急重置访问限速计数（仅管理员）',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          required: ['scope'],
          properties: {
            scope: { type: 'string', enum: ['ip', 'user', 'all'] },
            target: { type: 'string' },
            tier: { type: 'string', enum: ['all', 'read', 'write', 'auth', 'sensitive'] },
          },
        },
      },
    },
    async (request, reply) => {
      const { scope, target = '', tier = 'all' } = request.body || {};

      if (!fastify.rateLimitAdmin?.resetCounters) {
        return reply.code(503).send({ error: '限速服务尚未初始化' });
      }

      try {
        const result = await fastify.rateLimitAdmin.resetCounters({
          scope,
          target,
          tier,
        });

        if (fastify.oplog) {
          try {
            await fastify.oplog.add({
              action: OPLOG_ACTIONS.SETTING_UPDATE,
              targetType: OPLOG_TARGET_TYPES.SETTING,
              targetId: 0,
              moderatorId: request.user.id,
              targetLabel: '应急重置访问限速计数',
              ip: request.ip,
              metadata: {
                scope,
                target: scope === 'all' ? '*' : String(target).trim(),
                tier,
                cleared: result.cleared,
                storage: result.storage,
              },
            });
          } catch (oplogError) {
            fastify.log.error(oplogError, '[settings] 记录限速重置审计日志失败');
          }
        }

        return {
          success: true,
          cleared: result.cleared,
          storage: result.storage,
          message:
            result.storage === 'memory'
              ? '当前未启用 Redis 分布式存储，无法跨实例清理内存计数'
              : `已清理 ${result.cleared} 条限速计数记录`,
        };
      } catch (error) {
        if (error?.statusCode >= 400 && error.statusCode < 500) {
          return reply.code(error.statusCode).send({ error: error.message || '参数无效' });
        }
        fastify.log.error(error, '[settings] 重置访问限速计数失败');
        return reply.code(500).send({ error: '重置限速计数失败，请稍后重试或检查 Redis 状态' });
      }
    }
  );

  // 获取当前已注册的可订阅 Webhook 事件目录（按业务分组）及内置渠道元数据
  fastify.get(
    '/webhook/events',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      schema: {
        tags: ['settings'],
        description: '获取可订阅的 Webhook 事件列表与内置渠道元数据',
        security: [{ bearerAuth: [] }],
      },
    },
    async () => {
      const groups = fastify.webhookEvents ? fastify.webhookEvents.listGrouped() : [];
      const events = fastify.webhookEvents ? fastify.webhookEvents.list() : [];
      return { groups, events, channels: WEBHOOK_CHANNELS };
    }
  );

  // 获取近期 Webhook 投递记录（Redis 优先，内存环形缓冲降级）
  fastify.get(
    '/webhook/logs',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      schema: {
        tags: ['settings'],
        description: '获取近期 Webhook 投递摘要记录',
        security: [{ bearerAuth: [] }],
        querystring: {
          type: 'object',
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: 100 },
          },
        },
      },
    },
    async (request) => {
      const limit = request.query?.limit ?? 50;
      return await getWebhookDeliveryLogs(fastify, { limit });
    }
  );

  // 清空近期 Webhook 投递记录
  fastify.delete(
    '/webhook/logs',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      config: { rateLimitTier: 'sensitive' },
      schema: {
        tags: ['settings'],
        description: '清空近期 Webhook 投递摘要记录',
        security: [{ bearerAuth: [] }],
      },
    },
    async () => {
      const result = await clearWebhookDeliveryLogs(fastify);
      return { success: true, ...result };
    }
  );

  // 测试 Webhook 连接（支持切换渠道预览测试、复用同渠道已保存加密密钥、返回详细诊断信息）
  fastify.post(
    '/webhook/test',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      config: { rateLimitTier: 'sensitive' },
      schema: {
        tags: ['settings'],
        description: '测试 Webhook 连接并返回投递诊断信息',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          properties: {
            channel: { type: 'string' },
            channelConfig: { type: 'object' },
            url: { type: 'string' },
            secret: { type: 'string' },
            useSavedSecret: { type: 'boolean' },
            timeout: { type: 'integer', minimum: 1000, maximum: 30000 },
          },
        },
      },
    },
    async (request, reply) => {
      const {
        channel,
        channelConfig,
        url,
        secret,
        useSavedSecret = true,
        timeout,
      } = request.body || {};

      const savedRaw = await fastify.settings.get('webhook_config', {});
      const savedConfig = normalizeWebhookConfig(savedRaw);

      const effectiveChannel =
        channel === undefined ? savedConfig.channel : channel;
      if (!isValidWebhookChannel(effectiveChannel)) {
        return reply.code(400).send({ error: `不支持的 Webhook 渠道类型: ${String(effectiveChannel)}` });
      }
      const channelMeta = getWebhookChannelAdapter(effectiveChannel);

      const rawUrl =
        url === undefined && effectiveChannel === savedConfig.channel
          ? savedConfig.url
          : (url ?? '');
      const effectiveUrl =
        (typeof rawUrl === 'string' && rawUrl.trim()) || channelMeta.defaultUrl || '';
      const isSameEffectiveUrl =
        effectiveChannel === savedConfig.channel &&
        Boolean(effectiveUrl) &&
        isSameEffectiveWebhookUrl(rawUrl, savedConfig.url, channelMeta);

      let effectiveSecret = '';
      if (channelMeta.secretMode !== 'none') {
        if (typeof secret === 'string' && secret.trim() !== '') {
          effectiveSecret = secret.trim();
        } else if (useSavedSecret && effectiveChannel === savedConfig.channel) {
          if (savedConfig.secret) {
            if (!isSameEffectiveUrl) {
              return reply.code(400).send({
                error: '修改推送地址后请重新填写密钥，不可直接复用已保存密钥',
              });
            }
            effectiveSecret = resolveWebhookSecret(savedConfig, fastify.log);
          }
        }
      }

      const effectiveChannelConfig =
        channelConfig && typeof channelConfig === 'object'
          ? channelConfig
          : effectiveChannel === savedConfig.channel
            ? savedConfig.channelConfig
            : {};

      const effectiveTimeout = timeout ?? savedConfig.timeout ?? DEFAULT_TIMEOUT_MS;
      const [siteName, siteUrl] = await Promise.all([
        fastify.settings.get('site_name', 'NodeBBS'),
        fastify.settings.get('site_url', ''),
      ]);

      const testData = {
        message: '这是一条来自 NodeBBS 的 Webhook 连接测试通知',
        triggeredByUserId: request.user.id,
      };

      const result = await sendWebhookRequest(effectiveUrl, 'webhook.test', testData, {
        channel: effectiveChannel,
        channelConfig: effectiveChannelConfig,
        secret: effectiveSecret,
        timeout: effectiveTimeout,
        attempt: 1,
        siteName,
        siteUrl,
      });

      await recordWebhookDelivery(fastify, {
        id: result.deliveryId,
        channel: effectiveChannel,
        event: 'webhook.test',
        url: effectiveUrl,
        success: result.ok,
        isTest: true,
        attempt: 1,
        maxAttempts: 1,
        statusCode: result.statusCode,
        durationMs: result.durationMs,
        error: result.error,
        responseSnippet: result.responseSnippet,
      });

      if (!result.ok) {
        return reply.code(400).send({
          success: false,
          channel: effectiveChannel,
          error: result.error || 'Webhook 测试失败',
          deliveryId: result.deliveryId,
          statusCode: result.statusCode,
          durationMs: result.durationMs,
          responseSnippet: result.responseSnippet,
        });
      }

      return {
        success: true,
        channel: effectiveChannel,
        message: 'Webhook 测试成功',
        deliveryId: result.deliveryId,
        statusCode: result.statusCode,
        durationMs: result.durationMs,
        responseSnippet: result.responseSnippet,
      };
    }
  );
}

export { ACCESS_LEVEL, SETTING_KEYS, SETTINGS_MAP, canAccessSetting };
