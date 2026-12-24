export const DEFAULT_CHANNEL = 'generic';
export const DEFAULT_RETRY_COUNT = 3;
export const DEFAULT_TIMEOUT_MS = 5000;

export const FALLBACK_CHANNEL_META = {
  id: 'generic',
  label: '标准通用 Webhook',
  category: '通用',
  description: '发送标准事件 JSON 并附带 X-Webhook-* 请求头与 HMAC-SHA256 防重放签名',
  defaultUrl: '',
  urlRequired: true,
  urlLabel: 'Webhook URL',
  urlPlaceholder: 'https://your-service.example.com/webhooks/nodebbs',
  secretMode: 'optional',
  secretLabel: 'HMAC-SHA256 签名密钥（可选）',
  secretDescription: '设置后会在 X-Webhook-Signature 请求头中附带 sha256=... 防重放签名',
  extraFields: [],
};

export const WEBHOOK_HEADERS_DOC = [
  ['X-Webhook-Event', '事件名（如 topic.created，测试为 webhook.test）'],
  ['X-Webhook-Delivery', '单次事件唯一 UUID v4，重试保持不变，用于幂等去重'],
  ['X-Webhook-Attempt', '投递序号（首次为 1，每次重试递增）'],
  ['X-Webhook-Timestamp', '本次发包的 Unix 秒级时间戳，用于防重放时间窗校验'],
  ['X-Webhook-Signature', '配置密钥时附带：sha256=HMAC_SHA256(secret, "${timestamp}.${rawBody}")'],
];

export const VERIFY_SAMPLE_CODE = `import crypto from 'node:crypto';

/**
 * NodeBBS Webhook 验签示例（防篡改 + 5 分钟防重放）
 * rawBody 必须是未经 JSON.parse 重新序列化的原始 UTF-8 请求体字符串
 */
export function verifyNodeBBSWebhook(headers, rawBody, secret, toleranceSec = 300) {
  const timestamp = headers['x-webhook-timestamp'];
  const signature = headers['x-webhook-signature'];
  const deliveryId = headers['x-webhook-delivery'];

  if (!timestamp || !signature) return { ok: false, reason: 'missing_headers' };

  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - Number(timestamp)) > toleranceSec) {
    return { ok: false, reason: 'timestamp_expired' };
  }

  const expected =
    'sha256=' +
    crypto
      .createHmac('sha256', secret)
      .update(\`\${timestamp}.\${rawBody}\`)
      .digest('hex');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { ok: false, reason: 'invalid_signature' };
  }

  return { ok: true, deliveryId };
}`;

export const SAMPLE_PAYLOAD_JSON = `{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "event": "topic.created",
  "timestamp": "2026-12-21T15:05:14.000Z",
  "data": {
    "id": 42,
    "userId": 7,
    "title": "示例话题标题",
    "slug": "example-topic",
    "categoryId": 1,
    "createdAt": "2026-12-21T15:05:14.000Z"
  }
}`;

export function generateRandomSecret() {
  const bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  return `whsec_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** 清理空字符串键，避免输入框填写再清空后产生 `{ key: '' } !== {}` 假脏状态 */
export function cleanChannelConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const cleaned = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string' && v.trim() !== '') {
      cleaned[k] = v.trim();
    }
  }
  return cleaned;
}

export function normalizeSavedWebhookConfig(raw) {
  const cfg = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const retryCount =
    typeof cfg.retryCount === 'number' && Number.isInteger(cfg.retryCount)
      ? cfg.retryCount
      : DEFAULT_RETRY_COUNT;
  const timeout =
    typeof cfg.timeout === 'number' && Number.isFinite(cfg.timeout)
      ? Math.round(cfg.timeout)
      : DEFAULT_TIMEOUT_MS;

  return {
    channel: typeof cfg.channel === 'string' && cfg.channel ? cfg.channel : DEFAULT_CHANNEL,
    channelConfig: cleanChannelConfig(cfg.channelConfig),
    enabled: Boolean(cfg.enabled),
    url: typeof cfg.url === 'string' ? cfg.url : '',
    hasSecret: Boolean(cfg.hasSecret),
    secretMasked: typeof cfg.secretMasked === 'string' ? cfg.secretMasked : null,
    events: Array.isArray(cfg.events) ? cfg.events : [],
    retryCount,
    timeout,
  };
}

export function isValidHttpUrlPrefix(value) {
  if (!value) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function normalizeEffectiveUrl(rawUrl, channelMeta) {
  const trimmed = (typeof rawUrl === 'string' ? rawUrl.trim() : '') || channelMeta?.defaultUrl || '';
  if (!trimmed) return '';
  try {
    return new URL(trimmed).href;
  } catch {
    return trimmed;
  }
}
