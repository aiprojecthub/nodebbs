import db from '../../db/index.js';
import { systemSettings } from '../../db/schema.js';
import { eq } from 'drizzle-orm';
import {
  ACCESS_LEVEL,
  SETTING_KEYS,
  SETTINGS_MAP,
} from '../../config/systemSettings.js';
import { sendWebhookRequest } from '../../utils/webhook.js';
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
};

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

  for (const [key, value] of Object.entries(settings)) {
    const settingConfig = SETTINGS_MAP[key];
    if (canAccessSetting(settingConfig, canManageSettings)) {
      filtered[key] = value;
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
          value: entry.value,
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

        // 执行配置项自定义校验（如 URL 前缀格式检查）
        let finalValue = value;
        if (typeof settingConfig.validate === 'function') {
          const validation = settingConfig.validate(value);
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

        // 高危配置修改写入操作日志（失败不阻断配置保存）
        if (AUDITED_SETTING_LABELS[key] && fastify.oplog) {
          try {
            const prevLen = typeof existing?.value === 'string' ? existing.value.length : 0;
            const nextLen = typeof stringValue === 'string' ? stringValue.length : 0;
            await fastify.oplog.add({
              action: OPLOG_ACTIONS.SETTING_UPDATE,
              targetType: OPLOG_TARGET_TYPES.SETTING,
              targetId: updated.id,
              moderatorId: request.user.id,
              targetLabel: AUDITED_SETTING_LABELS[key],
              ip: request.ip,
              metadata: {
                key,
                previousLength: prevLen,
                newLength: nextLen,
                ...(valueType === 'json'
                  ? {
                      previousSummary: existing?.value ? existing.value.slice(0, 500) : null,
                      newSummary: stringValue.slice(0, 500),
                    }
                  : {}),
              },
            });
          } catch (oplogError) {
            fastify.log.error(oplogError, `[settings] 记录配置变更审计日志失败: ${key}`);
          }
        }

        return {
          key: updated.key,
          value: finalValue,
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

  // 测试 Webhook 连接
  fastify.post(
    '/webhook/test',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      config: { rateLimitTier: 'sensitive' },
      schema: {
        tags: ['settings'],
        description: '测试 Webhook 连接',
        body: {
          type: 'object',
          properties: {
            url: { type: 'string' },
            secret: { type: 'string' },
          },
          required: ['url'],
        },
      },
    },
    async (request, reply) => {
      const { url, secret } = request.body;

      try {
        const testData = { message: 'This is a test webhook from NodeBBS' };
        const response = await sendWebhookRequest(url, 'webhook.test', testData, { secret, timeout: 5000 });

        if (!response.ok) {
          return reply.code(400).send({
            success: false,
            message: `Webhook 响应错误: ${response.status}`,
          });
        }

        return { success: true, message: 'Webhook 测试成功' };
      } catch (error) {
        fastify.log.error(error, 'Webhook 测试失败');
        return reply.code(400).send({
          success: false,
          message: error.message || 'Webhook 测试失败',
        });
      }
    }
  );
}

export { ACCESS_LEVEL, SETTING_KEYS, SETTINGS_MAP, canAccessSetting };
