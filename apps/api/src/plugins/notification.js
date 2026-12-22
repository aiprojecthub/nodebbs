import fp from 'fastify-plugin';
import notificationService from '../services/notificationService.js';

/**
 * 站内通知底座插件
 *
 * 职责：
 * - 将 notificationService 绑定 Fastify 运行时（cache / eventBus / log）并注册为 fastify.notification
 * - 注册底座通用通知类型（system / report_* / moderation_*）
 * - 扩展与业务模块通过 fastify.notification.registerType(...) 自行注册所属通知类型与展示格式化器
 */
async function notificationPlugin(fastify) {
  notificationService.bindRuntime({
    cache: fastify.cache || null,
    eventBus: fastify.eventBus || null,
    log: fastify.log,
  });

  // 注册底座通用系统通知
  notificationService.registerType('system', {
    category: 'system',
    icon: 'bell',
    tone: 'info',
    actorMode: 'system',
    format(item) {
      return {
        text: item.message || '系统通知',
        actionUrl: item.actionUrl || item.metadata?.link || null,
        actionLabel: item.metadata?.actionLabel || null,
      };
    },
  });

  // 解析举报结果跳转链接（优先读持久化 actionUrl/link，否则委托对应举报目标处理器）
  const resolveReportAction = (item) => {
    const meta = item.metadata || {};
    const directUrl = item.actionUrl || meta.actionUrl || meta.link || null;
    if (directUrl) {
      return {
        actionUrl: directUrl,
        actionLabel: meta.actionLabel || '查看详情',
      };
    }

    // 底座自有举报目标：用户
    if (meta.reportType === 'user' && meta.targetUsername) {
      return {
        actionUrl: `/users/${meta.targetUsername}`,
        actionLabel: '查看用户',
      };
    }

    // 业务模块注册的举报目标（如 forum 的 topic / post）
    const targetHandler = meta.reportType
      ? fastify.reports?.getTarget(meta.reportType)
      : null;
    if (targetHandler?.buildNotificationLink) {
      const resolved = targetHandler.buildNotificationLink(meta);
      if (resolved?.actionUrl) {
        return resolved;
      }
    }

    return { actionUrl: null, actionLabel: null };
  };

  notificationService.registerType('report_resolved', {
    category: 'system',
    icon: 'check-circle',
    tone: 'success',
    actorMode: 'system',
    format(item) {
      const { actionUrl, actionLabel } = resolveReportAction(item);
      return {
        text: item.message || '你的举报已处理',
        actionUrl,
        actionLabel,
      };
    },
  });

  notificationService.registerType('report_dismissed', {
    category: 'system',
    icon: 'bell',
    tone: 'muted',
    actorMode: 'system',
    format(item) {
      const { actionUrl, actionLabel } = resolveReportAction(item);
      return {
        text: item.message || '你的举报已驳回',
        actionUrl,
        actionLabel,
      };
    },
  });

  notificationService.registerType('report_action_taken', {
    category: 'system',
    icon: 'alert-circle',
    tone: 'danger',
    actorMode: 'system',
    format(item) {
      return {
        text: item.message || '管理员已对您的违规内容或行为进行了处理，请遵守社区规范',
        actionUrl: item.actionUrl || null,
        actionLabel: item.actionUrl ? '查看详情' : null,
      };
    },
  });

  notificationService.registerType('moderation_approved', {
    category: 'system',
    icon: 'check-circle',
    tone: 'success',
    actorMode: 'system',
    format(item) {
      const actionUrl = item.actionUrl || item.metadata?.link || null;
      return {
        text: item.message || '你提交的内容已通过审核',
        actionUrl,
        actionLabel: actionUrl ? '查看内容' : null,
      };
    },
  });

  notificationService.registerType('moderation_rejected', {
    category: 'system',
    icon: 'alert-circle',
    tone: 'danger',
    actorMode: 'system',
    format(item) {
      const actionUrl = item.actionUrl || item.metadata?.link || null;
      return {
        text: item.message || '你提交的内容未通过审核',
        actionUrl,
        actionLabel: actionUrl ? '查看内容' : null,
      };
    },
  });

  fastify.decorate('notification', notificationService);

  fastify.addHook('onClose', async () => {
    notificationService.unbindRuntime();
  });

  fastify.log.info('[通知] 站内通知底座插件已注册');
}

export default fp(notificationPlugin, {
  name: 'notification',
  dependencies: ['db', 'redis', 'event-bus', 'registries'],
});
