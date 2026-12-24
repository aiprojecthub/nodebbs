import { decryptSecret, encryptSecret, isEncryptedSecret, maskSecret } from './secretCrypto.js';
import {
  DEFAULT_RETRY_COUNT,
  DEFAULT_TIMEOUT_MS,
  MAX_RETRY_LIMIT,
  MAX_TIMEOUT_MS,
  MIN_RETRY_COUNT,
  MIN_TIMEOUT_MS,
  maskWebhookUrlForLog,
  validateWebhookUrl,
} from './webhook.js';
import {
  DEFAULT_WEBHOOK_CHANNEL,
  getWebhookChannelAdapter,
  isValidWebhookChannel,
  normalizeUrlForCompare,
  validateChannelInputs,
} from './webhookChannels.js';

const MAX_EVENTS_COUNT = 100;
const MAX_SECRET_LENGTH = 512;
const EVENT_NAME_REGEX = /^[a-z0-9_.-]{1,64}$/;

export const DEFAULT_WEBHOOK_CONFIG = {
  channel: DEFAULT_WEBHOOK_CHANNEL,
  channelConfig: {},
  enabled: false,
  url: '',
  secret: '',
  events: [],
  retryCount: DEFAULT_RETRY_COUNT,
  timeout: DEFAULT_TIMEOUT_MS,
};

export const DEFAULT_WEBHOOK_CONFIG_JSON = JSON.stringify(DEFAULT_WEBHOOK_CONFIG);

function normalizeChannelConfig(channelId, rawChannelConfig) {
  const adapter = getWebhookChannelAdapter(channelId);
  const src =
    rawChannelConfig && typeof rawChannelConfig === 'object' && !Array.isArray(rawChannelConfig)
      ? rawChannelConfig
      : {};
  const result = {};
  for (const field of adapter.extraFields || []) {
    const val = typeof src[field.key] === 'string' ? src[field.key].trim() : '';
    if (val) {
      result[field.key] = val;
    }
  }
  return result;
}

/**
 * 规范化运行时读取到的 Webhook 原始配置（用于投递引擎内部读取，保留 secret 密文）
 */
export function normalizeWebhookConfig(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const channel = isValidWebhookChannel(src.channel) ? src.channel : DEFAULT_WEBHOOK_CHANNEL;

  const parsedRetry =
    src.retryCount === undefined || src.retryCount === null || src.retryCount === ''
      ? DEFAULT_RETRY_COUNT
      : Number(src.retryCount);
  const retryCount = Number.isInteger(parsedRetry)
    ? Math.min(Math.max(parsedRetry, MIN_RETRY_COUNT), MAX_RETRY_LIMIT)
    : DEFAULT_RETRY_COUNT;

  const parsedTimeout =
    src.timeout === undefined || src.timeout === null || src.timeout === ''
      ? DEFAULT_TIMEOUT_MS
      : Number(src.timeout);
  const timeout = Number.isFinite(parsedTimeout)
    ? Math.min(Math.max(Math.round(parsedTimeout), MIN_TIMEOUT_MS), MAX_TIMEOUT_MS)
    : DEFAULT_TIMEOUT_MS;

  const events = Array.isArray(src.events)
    ? Array.from(
        new Set(
          src.events
            .filter((item) => typeof item === 'string')
            .map((item) => item.trim())
            .filter(Boolean)
        )
      )
    : [];

  return {
    channel,
    channelConfig: normalizeChannelConfig(channel, src.channelConfig),
    enabled: Boolean(src.enabled),
    url: typeof src.url === 'string' ? src.url.trim() : '',
    secret: typeof src.secret === 'string' ? src.secret : '',
    events,
    retryCount,
    timeout,
  };
}

/**
 * 解密配置中保存的凭据/签名密钥明文（兼容历史明文；异常时返回空串不崩溃）
 */
export function resolveWebhookSecret(rawConfig, logger) {
  const stored = rawConfig?.secret;
  if (typeof stored !== 'string' || !stored) {
    return '';
  }
  try {
    return decryptSecret(stored) || '';
  } catch (error) {
    if (logger?.warn) {
      logger.warn({ err: error }, '[Webhook] 解密已保存密钥失败，本次将跳过密钥');
    }
    return '';
  }
}

/**
 * 脱敏 Webhook 配置用于管理端 API 响应（绝不返回 secret 明文或密文）
 */
export function sanitizeWebhookConfigForResponse(rawConfig) {
  const normalized = normalizeWebhookConfig(rawConfig);
  const storedSecret = normalized.secret;
  const hasSecret = Boolean(storedSecret);

  return {
    channel: normalized.channel,
    channelConfig: normalized.channelConfig,
    enabled: normalized.enabled,
    url: normalized.url,
    hasSecret,
    secretMasked: hasSecret ? maskSecret(storedSecret) : null,
    events: normalized.events,
    retryCount: normalized.retryCount,
    timeout: normalized.timeout,
  };
}

/**
 * 构建写入 oplogs 审计日志的安全摘要（绝不记录密钥明文/密文，且按渠道脱敏 URL 凭据）
 */
export function buildWebhookAuditSummary(prevRaw, nextRaw) {
  const prev = normalizeWebhookConfig(prevRaw);
  const next = normalizeWebhookConfig(nextRaw);

  let secretAction = 'unchanged';
  if (!next.secret && prev.secret) {
    secretAction = 'cleared';
  } else if (next.secret && next.secret !== prev.secret) {
    secretAction = 'updated';
  }

  return {
    channel: next.channel,
    previousChannel: prev.channel,
    enabled: next.enabled,
    previousEnabled: prev.enabled,
    url: maskWebhookUrlForLog(next.url, next.channel),
    previousUrl: maskWebhookUrlForLog(prev.url, prev.channel),
    eventCount: next.events.length,
    events: next.events,
    retryCount: next.retryCount,
    timeout: next.timeout,
    hasSecret: Boolean(next.secret),
    secretAction,
  };
}

/**
 * 判断两个 Webhook 地址在给定渠道默认地址规则下是否指向同一有效目标地址
 */
export function isSameEffectiveWebhookUrl(urlA, urlB, adapter) {
  const effA = (typeof urlA === 'string' && urlA.trim()) || adapter?.defaultUrl || '';
  const effB = (typeof urlB === 'string' && urlB.trim()) || adapter?.defaultUrl || '';
  if (!effA && !effB) return true;
  if (!effA || !effB) return false;
  return normalizeUrlForCompare(effA) === normalizeUrlForCompare(effB);
}

/**
 * 校验并规范化 PATCH /api/settings/webhook_config 的提交值
 */
export function validateWebhookConfig(value, context = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { valid: false, error: 'Webhook 配置必须是 JSON 对象' };
  }

  const existing = normalizeWebhookConfig(context.existingValue);
  const channel = value.channel === undefined ? existing.channel : value.channel;

  if (!isValidWebhookChannel(channel)) {
    return { valid: false, error: `不支持的 Webhook 渠道类型: ${String(channel)}` };
  }
  const adapter = getWebhookChannelAdapter(channel);

  if (typeof value.enabled !== 'boolean') {
    return { valid: false, error: 'enabled 必须为布尔值' };
  }
  const enabled = value.enabled;

  // 先解析密钥更新语义，以便与公共渠道校验复用
  let storedSecret = '';
  const url = typeof value.url === 'string' ? value.url.trim() : '';
  const isSameChannel = channel === existing.channel;
  if (adapter.secretMode === 'none' || value.clearSecret === true) {
    storedSecret = '';
  } else if (typeof value.secret === 'string' && value.secret.trim() !== '') {
    const newSecret = value.secret.trim();
    if (newSecret.length > MAX_SECRET_LENGTH) {
      return {
        valid: false,
        error: `${adapter.secretLabel || '密钥'}长度不能超过 ${MAX_SECRET_LENGTH} 个字符`,
      };
    }
    if (typeof adapter.validateSecret === 'function') {
      const secretErr = adapter.validateSecret(newSecret);
      if (secretErr) {
        return { valid: false, error: secretErr };
      }
    }
    storedSecret = encryptSecret(newSecret);
  } else if (isSameChannel && existing.secret) {
    if (!isSameEffectiveWebhookUrl(url, existing.url, adapter)) {
      return {
        valid: false,
        error: '修改推送地址后请重新填写密钥，或点击「清除」清空已保存密钥',
      };
    }
    storedSecret = isEncryptedSecret(existing.secret)
      ? existing.secret
      : encryptSecret(existing.secret);
  }

  // 复用公共渠道前置校验（URL 静态 SSRF + 渠道专属 URL 规则 + extraFields + 必填凭据）
  const channelCheck = validateChannelInputs({
    channel,
    url,
    secret: storedSecret,
    channelConfig: value.channelConfig,
    requireActiveFields: enabled,
    validateUrlFn: validateWebhookUrl,
  });
  if (!channelCheck.valid) {
    return { valid: false, error: channelCheck.error };
  }

  if (!Array.isArray(value.events)) {
    return { valid: false, error: '订阅事件列表必须是数组' };
  }
  if (value.events.length > MAX_EVENTS_COUNT) {
    return { valid: false, error: `订阅事件数量不能超过 ${MAX_EVENTS_COUNT} 个` };
  }
  const normalizedEvents = [];
  const seenEvents = new Set();
  for (const item of value.events) {
    if (typeof item !== 'string') {
      return { valid: false, error: '订阅事件项必须为字符串' };
    }
    const trimmed = item.trim();
    if (!EVENT_NAME_REGEX.test(trimmed)) {
      return { valid: false, error: `无效的事件名称: ${trimmed || '(空)'}` };
    }
    if (!seenEvents.has(trimmed)) {
      seenEvents.add(trimmed);
      normalizedEvents.push(trimmed);
    }
  }

  const retryCountRaw = value.retryCount ?? DEFAULT_RETRY_COUNT;
  if (
    typeof retryCountRaw !== 'number' ||
    !Number.isInteger(retryCountRaw) ||
    retryCountRaw < MIN_RETRY_COUNT ||
    retryCountRaw > MAX_RETRY_LIMIT
  ) {
    return {
      valid: false,
      error: `重试次数必须是 ${MIN_RETRY_COUNT} 到 ${MAX_RETRY_LIMIT} 之间的整数`,
    };
  }

  const timeoutRaw = value.timeout ?? DEFAULT_TIMEOUT_MS;
  if (
    typeof timeoutRaw !== 'number' ||
    !Number.isInteger(timeoutRaw) ||
    timeoutRaw < MIN_TIMEOUT_MS ||
    timeoutRaw > MAX_TIMEOUT_MS
  ) {
    return {
      valid: false,
      error: `超时时间必须是 ${MIN_TIMEOUT_MS} 到 ${MAX_TIMEOUT_MS} 毫秒之间的整数`,
    };
  }

  return {
    valid: true,
    value: {
      channel,
      channelConfig: channelCheck.cleanedChannelConfig,
      enabled,
      url,
      secret: storedSecret,
      events: normalizedEvents,
      retryCount: retryCountRaw,
      timeout: timeoutRaw,
    },
  };
}
