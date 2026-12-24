import fp from 'fastify-plugin';
import { EVENTS } from '../constants/events.js';
import { createWebhookEnvelope, sendWebhookRequest } from '../utils/webhook.js';
import { normalizeWebhookConfig, resolveWebhookSecret } from '../utils/webhookConfig.js';
import { getWebhookChannelAdapter } from '../utils/webhookChannels.js';
import { recordWebhookDelivery } from '../services/webhookDeliveryLog.js';

const MAX_CONCURRENCY = 5;
const MAX_QUEUE_SIZE = 200;
const BASE_RETRY_DELAY_MS = 1000;
const MAX_RETRY_DELAY_MS = 30000;

const REGISTER_METHOD_LABELS = {
  password: '邮箱密码',
  phone: '手机验证码',
};

const MODERATION_MODE_LABELS = {
  gate: '先审后发',
  stage: '变更暂存',
};

const MODERATION_OPERATION_LABELS = {
  create: '新建',
  edit: '修改',
  resubmit: '重新提交',
};

const MODERATION_TRIGGER_LABELS = {
  manual: '全量先审',
  auto_screener: '风控预审触发',
  resubmit: '用户重新提交',
};

function formatRegisterMethod(method) {
  if (!method) return '未知';
  if (REGISTER_METHOD_LABELS[method]) return REGISTER_METHOD_LABELS[method];
  if (String(method).startsWith('oauth:')) {
    return `第三方登录 (${String(method).slice('oauth:'.length)})`;
  }
  return String(method);
}

/**
 * 底座内置可对外订阅的 Webhook 事件元数据（含内置渠道可读消息格式化器）
 */
const CORE_WEBHOOK_EVENTS = [
  {
    event: EVENTS.USER_REGISTERED,
    label: '用户注册',
    description: '新用户通过密码、手机号或第三方登录完成注册时触发',
    group: 'user',
    source: 'core',
    formatMessage(data, { buildSiteLink }) {
      const displayName = data.name && data.name !== data.username
        ? `${data.name} (@${data.username})`
        : `@${data.username || data.userId}`;
      return {
        title: `新用户注册：${displayName}`,
        summary: `有新用户完成了账号注册。`,
        fields: [
          { label: '用户', value: displayName },
          { label: '用户 ID', value: String(data.userId ?? '-') },
          { label: '注册方式', value: formatRegisterMethod(data.method) },
        ],
        url: data.username ? buildSiteLink(`/users/${data.username}`) : null,
        level: 'success',
      };
    },
  },
  {
    event: EVENTS.USER_BANNED,
    label: '用户封禁',
    description: '管理员封禁用户账号时触发',
    group: 'user',
    source: 'core',
    formatMessage(data, { buildSiteLink }) {
      return {
        title: `用户被封禁：@${data.username || data.userId}`,
        summary: data.reason ? `封禁原因：${data.reason}` : '管理员已对该用户执行封禁操作。',
        fields: [
          { label: '用户', value: `@${data.username || data.userId}` },
          { label: '操作管理员 ID', value: String(data.bannedBy ?? '-') },
          { label: '封禁期限', value: data.bannedUntil ? String(data.bannedUntil) : '永久封禁' },
        ],
        url: buildSiteLink('/dashboard/users'),
        level: 'warning',
      };
    },
  },
  {
    event: EVENTS.USER_UNBANNED,
    label: '用户解封',
    description: '管理员解除用户账号封禁时触发',
    group: 'user',
    source: 'core',
    formatMessage(data, { buildSiteLink }) {
      return {
        title: `用户已解封：@${data.username || data.userId}`,
        summary: '管理员已解除该用户的封禁状态。',
        fields: [
          { label: '用户', value: `@${data.username || data.userId}` },
          { label: '操作管理员 ID', value: String(data.unbannedBy ?? '-') },
        ],
        url: data.username ? buildSiteLink(`/users/${data.username}`) : null,
        level: 'info',
      };
    },
  },
  {
    event: EVENTS.USER_DELETION_REQUESTED,
    label: '用户注销申请',
    description: '用户自助申请注销账号进入冷静期时触发',
    group: 'user',
    source: 'core',
    formatMessage(data, { buildSiteLink }) {
      return {
        title: `用户申请注销：@${data.username || data.userId}`,
        summary: '该用户已提交账号注销申请并进入冷静期。',
        fields: [
          { label: '用户', value: `@${data.username || data.userId}` },
          { label: '用户 ID', value: String(data.userId ?? '-') },
        ],
        url: buildSiteLink('/dashboard/users'),
        level: 'warning',
      };
    },
  },
  {
    event: EVENTS.USER_DELETED,
    label: '用户已删除',
    description: '用户账号完成匿名化或彻底删除时触发',
    group: 'user',
    source: 'core',
    formatMessage(data) {
      return {
        title: `用户账号已清理：@${data.username || data.userId}`,
        summary: '该用户账号已完成匿名化或彻底删除处理。',
        fields: [
          { label: '原用户名', value: `@${data.username || '-'}` },
          { label: '用户 ID', value: String(data.userId ?? '-') },
        ],
        url: null,
        level: 'warning',
      };
    },
  },
  {
    event: EVENTS.REPORT_CREATED,
    label: '新举报提交',
    description: '用户提交新的违规举报时触发，适合接入审核告警机器人',
    group: 'moderation',
    source: 'core',
    formatMessage(data, { buildSiteLink }) {
      const caseTag = data.caseId ? `案件 #${data.caseId}` : `#${data.id ?? '-'}`;
      return {
        title: `收到新举报 (${caseTag})`,
        summary: data.reason
          ? `举报原因：${String(data.reason).slice(0, 200)}`
          : '收到一条新的违规举报，请及时处理。',
        fields: [
          { label: '举报类型', value: String(data.reportType || '-') },
          { label: '目标 ID', value: String(data.targetId ?? '-') },
          { label: '原因分类', value: String(data.reasonCategory || '-') },
          { label: '严重级别', value: String(data.severity || 'low') },
          { label: '累计举报人数', value: String(data.reportCount ?? 1) },
          { label: '举报人 ID', value: String(data.reporterId ?? '-') },
        ],
        url: buildSiteLink('/dashboard/reports'),
        level: 'danger',
      };
    },
  },
  {
    event: EVENTS.REPORT_CASE_RESOLVED,
    label: '举报案件结案',
    description: '管理员处理或驳回举报案件时触发，可用于外部治理审计归档',
    group: 'moderation',
    source: 'core',
    formatMessage(data, { buildSiteLink }) {
      const verdictText = data.verdict === 'resolve' ? '确认违规并处理' : '驳回举报';
      const actionLabels = Array.isArray(data.resolutionActions)
        ? data.resolutionActions.map((a) => a.label || a.key).filter(Boolean).join('、')
        : '';
      return {
        title: `举报案件已结案 (#${data.caseId ?? '-'})`,
        summary: `处理结果：${verdictText}${actionLabels ? `（${actionLabels}）` : ''}`,
        fields: [
          { label: '案件 ID', value: String(data.caseId ?? '-') },
          { label: '举报类型', value: String(data.reportType || '-') },
          { label: '目标 ID', value: String(data.targetId ?? '-') },
          { label: '处理管理员 ID', value: String(data.resolvedBy ?? '-') },
        ],
        url: buildSiteLink('/dashboard/reports'),
        level: data.verdict === 'resolve' ? 'warning' : 'info',
      };
    },
  },
  {
    event: EVENTS.MODERATION_ITEM_CREATED,
    label: '待审核项入队',
    description: '有新的内容或资料变更进入人工审核队列时触发，适合接入审核告警机器人',
    group: 'moderation',
    source: 'core',
    formatMessage(data, { buildSiteLink }) {
      const modeText = MODERATION_MODE_LABELS[data.mode] || String(data.mode || '-');
      const opText = MODERATION_OPERATION_LABELS[data.operation] || String(data.operation || '-');
      const triggerText =
        MODERATION_TRIGGER_LABELS[data.triggerSource] || String(data.triggerSource || '-');
      return {
        title: `新待审核项入队 (#${data.id ?? '-'})`,
        summary: `有新的 ${data.targetType || '内容'}（${opText} / ${modeText}）等待审核。`,
        fields: [
          { label: '审核项 ID', value: String(data.id ?? '-') },
          { label: '目标类型', value: String(data.targetType || '-') },
          { label: '目标 ID', value: String(data.targetId ?? '-') },
          { label: '操作类型', value: opText },
          { label: '审核模式', value: modeText },
          { label: '触发来源', value: triggerText },
          { label: '提交者 ID', value: String(data.submittedBy ?? '-') },
          ...(data.scopeKey ? [{ label: '审核范围', value: String(data.scopeKey) }] : []),
        ],
        url: buildSiteLink('/dashboard/moderation'),
        level: 'warning',
      };
    },
  },
  {
    event: EVENTS.MODERATION_ITEM_REVIEWED,
    label: '审核项审批完成',
    description: '审核员通过或驳回待审核项时触发，可用于外部内容治理审计归档',
    group: 'moderation',
    source: 'core',
    formatMessage(data, { buildSiteLink }) {
      const approved = data.action === 'approve' || data.status === 'approved';
      const verdictText = approved ? '审核通过' : '审核驳回';
      const actionLabels = Array.isArray(data.resolutionActions)
        ? data.resolutionActions.map((a) => a.label || a.key).filter(Boolean).join('、')
        : '';
      const summaryParts = [`处理结果：${verdictText}`];
      if (actionLabels) summaryParts.push(`联动处置：${actionLabels}`);
      if (data.reason) summaryParts.push(`原因：${String(data.reason).slice(0, 200)}`);
      return {
        title: `审核项已处理 (#${data.id ?? '-'} · ${verdictText})`,
        summary: summaryParts.join('；'),
        fields: [
          { label: '审核项 ID', value: String(data.id ?? '-') },
          { label: '目标类型', value: String(data.targetType || '-') },
          { label: '目标 ID', value: String(data.targetId ?? '-') },
          { label: '处理结果', value: verdictText },
          { label: '提交者 ID', value: String(data.submittedBy ?? '-') },
          { label: '审核员 ID', value: String(data.reviewedBy ?? '-') },
        ],
        url: buildSiteLink('/dashboard/moderation'),
        level: approved ? 'success' : 'warning',
      };
    },
  },
];

/**
 * 计算带 ±20% 随机抖动的指数退避延迟（封顶 30s）
 */
function computeBackoffDelayMs(attempt, retryAfterMs) {
  if (typeof retryAfterMs === 'number' && retryAfterMs > 0) {
    return Math.min(Math.max(retryAfterMs, BASE_RETRY_DELAY_MS), MAX_RETRY_DELAY_MS);
  }
  const base = Math.min(BASE_RETRY_DELAY_MS * 2 ** Math.max(0, attempt - 1), MAX_RETRY_DELAY_MS);
  const jitterFactor = 0.8 + Math.random() * 0.4; // [0.8, 1.2]
  return Math.min(Math.max(Math.round(base * jitterFactor), BASE_RETRY_DELAY_MS), MAX_RETRY_DELAY_MS);
}

/**
 * Webhook 监听器插件
 * - 注册底座自带的 Webhook 事件元数据
 * - 在 onReady 阶段动态挂载所有通过 fastify.webhookEvents 注册的事件监听
 * - 支持通用 Webhook 与 10 种内置通知渠道协议适配、并发限流、智能重试与投递日志记录
 */
async function webhookListenerPlugin(fastify) {
  if (fastify.webhookEvents) {
    fastify.webhookEvents.registerMany(CORE_WEBHOOK_EVENTS);
  }

  let isClosing = false;
  let activeCount = 0;
  const pendingQueue = [];
  const activeTimers = new Set();

  function drainQueue() {
    if (isClosing) return;
    while (activeCount < MAX_CONCURRENCY && pendingQueue.length > 0) {
      const job = pendingQueue.shift();
      activeCount += 1;
      executeDelivery(job)
        .catch((error) => {
          fastify.log.error({ err: error, event: job.event }, '[Webhook] 执行投递任务异常');
        })
        .finally(() => {
          activeCount -= 1;
          drainQueue();
        });
    }
  }

  function enqueueDelivery(job) {
    if (isClosing) return;
    if (pendingQueue.length + activeTimers.size >= MAX_QUEUE_SIZE) {
      fastify.log.warn(
        {
          event: job.event,
          deliveryId: job.envelope.deliveryId,
          queueSize: pendingQueue.length,
          scheduledRetries: activeTimers.size,
        },
        '[Webhook] 投递队列已满，丢弃本次事件投递'
      );
      recordWebhookDelivery(fastify, {
        id: job.envelope.deliveryId,
        channel: job.lastChannel || 'generic',
        event: job.event,
        url: job.lastUrl || '',
        success: false,
        isTest: false,
        attempt: job.attempt,
        maxAttempts: job.maxAttempts,
        statusCode: null,
        durationMs: 0,
        error: `投递队列已满（上限 ${MAX_QUEUE_SIZE}），本次事件已丢弃`,
        responseSnippet: '',
      }).catch(() => {});
      return;
    }

    pendingQueue.push(job);
    drainQueue();
  }

  async function executeDelivery(job) {
    if (isClosing) return;

    const rawConfig = await fastify.settings.get('webhook_config', {});
    const config = normalizeWebhookConfig(rawConfig);
    const channelMeta = getWebhookChannelAdapter(config.channel);
    const effectiveUrl = config.url || channelMeta.defaultUrl || '';

    if (!config.enabled || !effectiveUrl || !config.events.includes(job.event)) {
      return;
    }

    job.lastUrl = effectiveUrl;
    job.lastChannel = config.channel;
    const maxAttempts = config.retryCount + 1;
    job.maxAttempts = maxAttempts;

    const secret = resolveWebhookSecret(config, fastify.log);
    const eventMeta = fastify.webhookEvents?.get(job.event) || null;
    const [siteName, siteUrl] = await Promise.all([
      fastify.settings.get('site_name', 'NodeBBS'),
      fastify.settings.get('site_url', ''),
    ]);

    const result = await sendWebhookRequest(effectiveUrl, job.event, job.payload, {
      channel: config.channel,
      channelConfig: config.channelConfig,
      secret,
      timeout: config.timeout,
      deliveryId: job.envelope.deliveryId,
      attempt: job.attempt,
      bodyString: job.envelope.bodyString,
      eventTimestamp: job.envelope.eventTimestamp,
      eventMeta,
      siteName,
      siteUrl,
    });

    await recordWebhookDelivery(fastify, {
      id: result.deliveryId,
      channel: config.channel,
      event: job.event,
      url: effectiveUrl,
      success: result.ok,
      isTest: false,
      attempt: job.attempt,
      maxAttempts,
      statusCode: result.statusCode,
      durationMs: result.durationMs,
      error: result.error,
      responseSnippet: result.responseSnippet,
    });

    if (result.ok) {
      fastify.log.info(
        {
          channel: config.channel,
          event: job.event,
          deliveryId: result.deliveryId,
          statusCode: result.statusCode,
          durationMs: result.durationMs,
        },
        `[Webhook] 事件 ${job.event} 发送成功 (${config.channel})`
      );
      return;
    }

    fastify.log.warn(
      {
        channel: config.channel,
        event: job.event,
        deliveryId: result.deliveryId,
        attempt: job.attempt,
        maxAttempts,
        statusCode: result.statusCode,
        retryable: result.retryable,
        error: result.error,
      },
      `[Webhook] 事件 ${job.event} 发送失败 (第 ${job.attempt}/${maxAttempts} 次)`
    );

    if (!isClosing && result.retryable && job.attempt < maxAttempts) {
      if (pendingQueue.length + activeTimers.size >= MAX_QUEUE_SIZE) {
        fastify.log.warn(
          {
            channel: config.channel,
            event: job.event,
            deliveryId: result.deliveryId,
            attempt: job.attempt,
            maxAttempts,
            queueSize: pendingQueue.length,
            scheduledRetries: activeTimers.size,
          },
          '[Webhook] 投递队列与待重试任务已达上限，放弃后续重试'
        );
        return;
      }
      const delayMs = computeBackoffDelayMs(job.attempt, result.retryAfterMs);
      const timer = setTimeout(() => {
        activeTimers.delete(timer);
        enqueueDelivery({
          ...job,
          attempt: job.attempt + 1,
        });
      }, delayMs);
      if (typeof timer.unref === 'function') {
        timer.unref();
      }
      activeTimers.add(timer);
    }
  }

  async function handleEvent(event, payload) {
    if (isClosing) return;

    const rawConfig = await fastify.settings.get('webhook_config', {});
    const config = normalizeWebhookConfig(rawConfig);
    const channelMeta = getWebhookChannelAdapter(config.channel);
    const effectiveUrl = config.url || channelMeta.defaultUrl || '';

    if (!config.enabled || !effectiveUrl || !config.events.includes(event)) {
      return;
    }

    const envelope = createWebhookEnvelope(event, payload);
    enqueueDelivery({
      event,
      payload,
      envelope,
      attempt: 1,
      maxAttempts: config.retryCount + 1,
      lastUrl: effectiveUrl,
      lastChannel: config.channel,
    });
  }

  const subscribedEvents = new Set();

  // 所有扩展与业务模块加载完成后，统一为已注册的 Webhook 事件挂载监听
  fastify.addHook('onReady', async () => {
    const registeredEvents = fastify.webhookEvents
      ? fastify.webhookEvents.list().map((item) => item.event)
      : Object.values(EVENTS);

    for (const event of registeredEvents) {
      if (subscribedEvents.has(event)) continue;
      subscribedEvents.add(event);

      fastify.eventBus.on(
        event,
        async (payload) => {
          handleEvent(event, payload).catch((error) => {
            fastify.log.error({ err: error, event }, `[Webhook] 处理事件 ${event} 时出错`);
          });
        },
        { source: 'webhook' }
      );
    }

    fastify.log.info(`[Webhook] 监听器已就绪，已挂载 ${subscribedEvents.size} 个可订阅事件`);
  });

  // 优雅停机时清理所有未触发的重试定时器与待执行队列
  fastify.addHook('onClose', async () => {
    isClosing = true;
    for (const timer of activeTimers) {
      clearTimeout(timer);
    }
    activeTimers.clear();
    pendingQueue.length = 0;
  });
}

export default fp(webhookListenerPlugin, {
  name: 'webhook-listener',
  dependencies: ['event-bus', 'settings', 'registries'],
});
