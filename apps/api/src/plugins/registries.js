import fp from 'fastify-plugin';

/**
 * 底座通用扩展点注册表插件
 *
 * 为 extensions 和 modules 提供统一的依赖反转注册接口，
 * 使 core 无需反向 import 业务表或业务服务即可汇总统计、站点地图、举报目标及用户删除前清理。
 */
async function registriesPlugin(fastify) {
  // ============ 1. 管理后台统计注册表 ============
  const dashboardProviders = new Map();

  fastify.decorate('dashboardStats', {
    /**
     * 注册统计提供者
     * @param {string} name - 唯一标识
     * @param {(context?: { scope: 'dashboard' | 'public' }) => Promise<Record<string, number>>} provider - 返回需要合并到统计响应的字段
     */
    register(name, provider) {
      dashboardProviders.set(name, provider);
      fastify.log.debug(`[扩展点] dashboardStats 已注册: ${name}`);
    },
    async collect(context = {}) {
      const ctx = { scope: 'dashboard', ...context };
      const merged = {};
      await Promise.all(
        Array.from(dashboardProviders.entries()).map(async ([name, provider]) => {
          try {
            const partial = await provider(ctx);
            if (partial && typeof partial === 'object') {
              Object.assign(merged, partial);
            }
          } catch (error) {
            fastify.log.error(error, `[扩展点] dashboardStats:${name} 执行失败`);
          }
        })
      );
      return merged;
    },
  });

  // ============ 2. Sitemap 扩展点注册表 ============
  const sitemapStatsProviders = new Map();
  const sitemapTaxonomyProviders = new Map();

  fastify.decorate('sitemap', {
    /**
     * 注册 sitemap 分片统计提供者（合并进 /api/sitemap/stats）
     * @param {string} name
     * @param {(request: object) => Promise<Record<string, any>>} provider
     */
    registerStats(name, provider) {
      sitemapStatsProviders.set(name, provider);
      fastify.log.debug(`[扩展点] sitemap.stats 已注册: ${name}`);
    },
    /**
     * 注册 sitemap 分类/标签等目录提供者（合并进 /api/sitemap/taxonomy）
     * @param {string} name
     * @param {(request: object) => Promise<Record<string, any>>} provider
     */
    registerTaxonomy(name, provider) {
      sitemapTaxonomyProviders.set(name, provider);
      fastify.log.debug(`[扩展点] sitemap.taxonomy 已注册: ${name}`);
    },
    async collectStats(request) {
      const merged = {};
      await Promise.all(
        Array.from(sitemapStatsProviders.entries()).map(async ([name, provider]) => {
          try {
            const partial = await provider(request);
            if (partial && typeof partial === 'object') {
              Object.assign(merged, partial);
            }
          } catch (error) {
            fastify.log.error(error, `[扩展点] sitemap.stats:${name} 执行失败`);
          }
        })
      );
      return merged;
    },
    async collectTaxonomy(request) {
      const merged = {};
      await Promise.all(
        Array.from(sitemapTaxonomyProviders.entries()).map(async ([name, provider]) => {
          try {
            const partial = await provider(request);
            if (partial && typeof partial === 'object') {
              Object.assign(merged, partial);
            }
          } catch (error) {
            fastify.log.error(error, `[扩展点] sitemap.taxonomy:${name} 执行失败`);
          }
        })
      );
      return merged;
    },
  });

  // ============ 3. 举报目标注册表 ============
  const reportTargets = new Map();

  fastify.decorate('reports', {
    /**
     * 注册可被举报的目标类型
     * @param {string} type - 目标类型标识（如 'user' | 'topic' | 'post'）
     * @param {object} handler
     * @param {string} handler.label - 展示名称（用于通知文案）
     * @param {(targetId: number, context?: { reporterId?: number }) => Promise<{ exists: boolean, name?: string }>} handler.exists
     * @param {(targetId: number, context?: { reportId?: number, reporterId?: number }) => Promise<object|null>} handler.getDetail
     * @param {(report: object) => Promise<void>} [handler.onReportCreated]
     * @param {(targetId: number) => Promise<object>} [handler.getNotificationMeta]
     */
    registerTarget(type, handler) {
      reportTargets.set(type, handler);
      fastify.log.debug(`[扩展点] reports.target 已注册: ${type}`);
    },
    hasTarget(type) {
      return reportTargets.has(type);
    },
    getTarget(type) {
      return reportTargets.get(type) || null;
    },
    listTargetTypes() {
      return Array.from(reportTargets.keys());
    },
  });

  // ============ 4. 用户生命周期同步钩子 ============
  const beforeDeleteHooks = new Map();
  const afterDeleteHooks = new Map();

  fastify.decorate('userLifecycle', {
    /**
     * 注册用户硬删除前的同步清理钩子（避免外键约束冲突，或采集删除快照写入 context）
     * @param {string} name
     * @param {(userId: number, context?: object) => Promise<void>} hook
     */
    registerBeforeDelete(name, hook) {
      beforeDeleteHooks.set(name, hook);
      fastify.log.debug(`[扩展点] userLifecycle.beforeDelete 已注册: ${name}`);
    },
    /**
     * 注册用户硬删除成功后的善后清理钩子（如不可逆的对象存储物理文件删除）
     * @param {string} name
     * @param {(userId: number, context?: object) => Promise<void>} hook
     */
    registerAfterDelete(name, hook) {
      afterDeleteHooks.set(name, hook);
      fastify.log.debug(`[扩展点] userLifecycle.afterDelete 已注册: ${name}`);
    },
    async runBeforeDelete(userId, context = {}) {
      for (const [name, hook] of beforeDeleteHooks.entries()) {
        try {
          await hook(userId, context);
        } catch (error) {
          fastify.log.error(error, `[扩展点] userLifecycle.beforeDelete:${name} 执行失败`);
          throw error;
        }
      }
    },
    async runAfterDelete(userId, context = {}) {
      for (const [name, hook] of afterDeleteHooks.entries()) {
        try {
          await hook(userId, context);
        } catch (error) {
          // 数据库用户记录已删除，善后钩子失败仅告警不阻断响应
          fastify.log.error(error, `[扩展点] userLifecycle.afterDelete:${name} 执行失败`);
        }
      }
    },
  });

  // ============ 4.5 角色生命周期同步钩子与托管角色注册表 ============
  const beforeRoleDeleteHooks = new Map();
  const managedRoleProviders = new Map();

  fastify.decorate('roleLifecycle', {
    /**
     * 注册角色删除前的同步清理/拦截钩子（如 invitations 清理关联规则、membership 阻止删除已绑定角色）
     * @param {string} name
     * @param {(role: object) => Promise<void>} hook
     */
    registerBeforeDelete(name, hook) {
      beforeRoleDeleteHooks.set(name, hook);
      fastify.log.debug(`[扩展点] roleLifecycle.beforeDelete 已注册: ${name}`);
    },
    async runBeforeDelete(role) {
      for (const [name, hook] of beforeRoleDeleteHooks.entries()) {
        try {
          await hook(role);
        } catch (error) {
          fastify.log.error(error, `[扩展点] roleLifecycle.beforeDelete:${name} 执行失败`);
          throw error;
        }
      }
    },
    /**
     * 注册托管角色提供者（返回由扩展自动授予/回收的角色 ID 列表，防止后台通用用户角色编辑误覆盖）
     * @param {string} name
     * @param {() => Promise<Array<{ roleId: number, label?: string } | number>>} provider
     */
    registerManagedRoleProvider(name, provider) {
      managedRoleProviders.set(name, provider);
      fastify.log.debug(`[扩展点] roleLifecycle.managedRoleProvider 已注册: ${name}`);
    },
    async getManagedRoles() {
      const result = new Map();
      for (const [name, provider] of managedRoleProviders.entries()) {
        try {
          const items = await provider();
          if (!Array.isArray(items)) continue;
          for (const item of items) {
            if (typeof item === 'number') {
              result.set(item, { roleId: item, source: name, label: name });
            } else if (item && typeof item.roleId === 'number') {
              result.set(item.roleId, {
                roleId: item.roleId,
                source: name,
                label: item.label || name,
              });
            }
          }
        } catch (error) {
          fastify.log.error(error, `[扩展点] roleLifecycle.managedRoleProvider:${name} 执行失败`);
        }
      }
      return result;
    },
  });

  // ============ 5. 操作日志目标批量解析注册表 ============
  const oplogResolvers = new Map();

  fastify.decorate('oplogTargets', {
    /**
     * 注册操作日志目标类型的批量详情解析器（避免 core oplogs 路由跨表 JOIN 业务表）
     * @param {string} targetType - 如 'topic' | 'post'
     * @param {(ids: number[], logsByTargetId: Map<number, object>) => Promise<Map<number, object>>} resolver
     */
    register(targetType, resolver) {
      oplogResolvers.set(targetType, resolver);
      fastify.log.debug(`[扩展点] oplogTargets 已注册: ${targetType}`);
    },
    get(targetType) {
      return oplogResolvers.get(targetType) || null;
    },
  });

  // ============ 6. 通知列表批量增强注册表 ============
  const notificationEnrichers = new Map();

  fastify.decorate('notificationEnricher', {
    /**
     * 注册通知列表批量增强器（如 forum 按 topicId 批量回填 topicTitle，避免 core 跨表 JOIN）
     * @param {string} name
     * @param {(items: object[]) => Promise<void>} enricher
     */
    register(name, enricher) {
      notificationEnrichers.set(name, enricher);
      fastify.log.debug(`[扩展点] notificationEnricher 已注册: ${name}`);
    },
    async enrich(items) {
      if (!items || items.length === 0) return items;
      await Promise.all(
        Array.from(notificationEnrichers.entries()).map(async ([name, enricher]) => {
          try {
            await enricher(items);
          } catch (error) {
            fastify.log.error(error, `[扩展点] notificationEnricher:${name} 执行失败`);
          }
        })
      );
      return items;
    },
  });

  // ============ 7. 已启用扩展状态注册表 ============
  const enabledExtensions = new Map();

  fastify.decorate('extensions', {
    register(descriptor) {
      enabledExtensions.set(descriptor.id, {
        id: descriptor.id,
        name: descriptor.name || descriptor.id,
        dependencies: descriptor.dependencies || [],
      });
    },
    has(id) {
      return enabledExtensions.has(id);
    },
    list() {
      return Array.from(enabledExtensions.values());
    },
    listIds() {
      return Array.from(enabledExtensions.keys());
    },
  });

  // ============ 8. Webhook 可订阅事件注册表 ============
  const WEBHOOK_GROUP_ORDER = [
    { key: 'user', label: '用户与账号' },
    { key: 'moderation', label: '举报与审核' },
    { key: 'content', label: '社区内容' },
    { key: 'commerce', label: '交易与支付' },
    { key: 'other', label: '其他事件' },
  ];
  const WEBHOOK_GROUP_LABELS = Object.fromEntries(
    WEBHOOK_GROUP_ORDER.map((g) => [g.key, g.label])
  );
  const webhookEventRegistry = new Map();

  const registerWebhookEvent = (def) => {
    if (!def || typeof def.event !== 'string' || !def.event.trim()) {
      return;
    }
    const event = def.event.trim();
    const group = typeof def.group === 'string' && def.group.trim() ? def.group.trim() : 'other';
    const entry = {
      event,
      label: def.label || event,
      description: def.description || '',
      group,
      groupLabel: def.groupLabel || WEBHOOK_GROUP_LABELS[group] || group,
      source: def.source || 'core',
      formatMessage: typeof def.formatMessage === 'function' ? def.formatMessage : null,
    };
    webhookEventRegistry.set(event, entry);
    fastify.log.debug(`[扩展点] webhookEvents 已注册: ${event} (${entry.source})`);
  };

  const toPublicWebhookEvent = ({ formatMessage: _ignored, ...rest }) => rest;

  fastify.decorate('webhookEvents', {
    /**
     * 注册单个可对外订阅的 Webhook 事件元信息（可附带 formatMessage 供内置通知渠道格式化）
     * @param {{ event: string, label: string, description?: string, group?: string, groupLabel?: string, source?: string, formatMessage?: Function }} def
     */
    register: registerWebhookEvent,
    /**
     * 批量注册 Webhook 事件元信息
     * @param {Array<object>} defs
     */
    registerMany(defs) {
      if (!Array.isArray(defs)) return;
      for (const def of defs) {
        registerWebhookEvent(def);
      }
    },
    has(event) {
      return webhookEventRegistry.has(event);
    },
    get(event) {
      return webhookEventRegistry.get(event) || null;
    },
    list() {
      return Array.from(webhookEventRegistry.values()).map(toPublicWebhookEvent);
    },
    listGrouped() {
      const groupedMap = new Map();
      for (const item of webhookEventRegistry.values()) {
        if (!groupedMap.has(item.group)) {
          groupedMap.set(item.group, {
            key: item.group,
            label: item.groupLabel,
            events: [],
          });
        }
        groupedMap.get(item.group).events.push(toPublicWebhookEvent(item));
      }

      const ordered = [];
      for (const preset of WEBHOOK_GROUP_ORDER) {
        const group = groupedMap.get(preset.key);
        if (group && group.events.length > 0) {
          ordered.push(group);
          groupedMap.delete(preset.key);
        }
      }
      for (const remaining of groupedMap.values()) {
        if (remaining.events.length > 0) {
          ordered.push(remaining);
        }
      }
      return ordered;
    },
  });
}

export default fp(registriesPlugin, {
  name: 'registries',
  dependencies: [],
});
