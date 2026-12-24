import crypto from 'node:crypto';
import { isEncryptedSecret } from './secretCrypto.js';

export const DEFAULT_WEBHOOK_CHANNEL = 'generic';

/**
 * 规范化 URL 用于前后一致性比对（防止修改推送目标地址时复用原地址密钥导致密钥外泄）
 */
export function normalizeUrlForCompare(raw) {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return '';
  try {
    return new URL(trimmed).href;
  } catch {
    return trimmed;
  }
}

/**
 * 生成通用 Webhook 的防重放 HMAC-SHA256 签名（`sha256=<hex>`）
 * 签名原文：`${timestamp}.${payloadString}`
 */
export function generateSignature(timestamp, payloadString, secret) {
  const digest = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${payloadString}`)
    .digest('hex');
  return `sha256=${digest}`;
}

/**
 * 构建通用 Webhook 标准请求头
 */
export function buildWebhookHeaders({ event, deliveryId, attempt = 1, timestamp, signature }) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'User-Agent': 'NodeBBS-Webhook/2.0',
    'X-Webhook-Event': event,
    'X-Webhook-Delivery': deliveryId,
    'X-Webhook-Attempt': String(attempt),
    'X-Webhook-Timestamp': String(timestamp),
  };

  if (signature) {
    headers['X-Webhook-Signature'] = signature;
  }

  return headers;
}

const BASE_JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'User-Agent': 'NodeBBS-Webhook/2.0',
};

const DISCORD_COLORS = {
  info: 0x3b82f6,
  success: 0x10b981,
  warning: 0xf59e0b,
  danger: 0xef4444,
};

const FEISHU_HEADER_TEMPLATES = {
  info: 'blue',
  success: 'green',
  warning: 'orange',
  danger: 'red',
};

const NTFY_TAGS = {
  info: ['bell'],
  success: ['white_check_mark'],
  warning: ['warning'],
  danger: ['rotating_light'],
};

const NTFY_PRIORITY = {
  info: 3,
  success: 3,
  warning: 4,
  danger: 5,
};

/**
 * 拼接站点绝对链接（当站点配置了合法 http/https 的 site_url 时返回完整链接）
 */
export function buildSiteLink(siteUrl, path) {
  if (!siteUrl || !path) return null;
  const trimmedBase = String(siteUrl).trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmedBase)) return null;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${trimmedBase}${normalizedPath}`;
}

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeMarkdownText(text, { singleLine = false } = {}) {
  let str = String(text ?? '');
  if (singleLine) {
    str = str.replace(/[\r\n]+/g, ' ');
  }
  return str
    .replace(/\\/g, '\\\\')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/([[\]()!*_`~#])/g, '\\$1');
}

function sanitizeMarkdownUrl(url) {
  return String(url ?? '')
    .trim()
    .replace(/[\r\n\s()<>]/g, (ch) => encodeURIComponent(ch));
}

function validateTelegramBotToken(token) {
  const trimmed = typeof token === 'string' ? token.trim() : '';
  if (!trimmed) {
    return '请先填写 Bot Token（必填）';
  }
  if (/[/?#\s\\]/.test(trimmed)) {
    return 'Telegram Bot Token 格式无效，不能包含 /、?、#、\\ 或空白字符';
  }
  return null;
}

function formatIsoTime(iso) {
  try {
    const d = iso ? new Date(iso) : new Date();
    if (Number.isNaN(d.getTime())) return String(iso || '');
    return `${d.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
  } catch {
    return '';
  }
}

function renderMarkdownBody(msg, { includeTitle = false } = {}) {
  const lines = [];
  if (includeTitle) {
    lines.push(`### ${escapeMarkdownText(msg.title, { singleLine: true })}`);
  }
  if (msg.summary) {
    lines.push(escapeMarkdownText(msg.summary));
  }
  if (msg.fields.length > 0) {
    lines.push(
      msg.fields
        .map(
          (f) =>
            `- **${escapeMarkdownText(f.label, { singleLine: true })}**：${escapeMarkdownText(f.value, { singleLine: true })}`
        )
        .join('\n')
    );
  }
  if (msg.url) {
    lines.push(`[查看详情](${sanitizeMarkdownUrl(msg.url)})`);
  }
  return lines.join('\n\n');
}

function renderPlainTextBody(msg) {
  const lines = [];
  if (msg.summary) lines.push(msg.summary);
  for (const f of msg.fields) {
    lines.push(`${f.label}：${f.value}`);
  }
  return lines.join('\n');
}

function parseJsonSafe(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;
  try {
    const parsed = JSON.parse(rawText);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function extractNtfyTopic(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    const segments = parsed.pathname.split('/').filter(Boolean);
    return segments.length > 0 ? decodeURIComponent(segments[segments.length - 1]) : '';
  } catch {
    return '';
  }
}

/**
 * 将事件与业务数据格式化为统一的人类可读通知模型
 */
export function formatWebhookEventMessage({
  event,
  eventMeta = null,
  data = {},
  timestamp = new Date().toISOString(),
  siteName = 'NodeBBS',
  siteUrl = '',
}) {
  const safeSiteName = (typeof siteName === 'string' && siteName.trim()) || 'NodeBBS';

  if (event === 'webhook.test') {
    return {
      title: `[${safeSiteName}] Webhook 连接测试`,
      summary: data?.message || '这是一条来自 NodeBBS 的测试通知，说明当前渠道配置已成功连通。',
      fields: [
        { label: '事件类型', value: 'webhook.test' },
        { label: '发送时间', value: formatIsoTime(timestamp) },
      ],
      url: buildSiteLink(siteUrl, '/dashboard/settings?tab=webhook'),
      level: 'info',
      siteName: safeSiteName,
      event,
      timestamp,
    };
  }

  if (typeof eventMeta?.formatMessage === 'function') {
    try {
      const formatted = eventMeta.formatMessage(data || {}, {
        siteName: safeSiteName,
        siteUrl,
        buildSiteLink: (p) => buildSiteLink(siteUrl, p),
      });
      if (formatted && typeof formatted === 'object' && formatted.title) {
        return {
          title: `[${safeSiteName}] ${formatted.title}`,
          summary: formatted.summary || '',
          fields: Array.isArray(formatted.fields)
            ? formatted.fields.filter(
                (f) => f && f.label && f.value !== undefined && f.value !== null && f.value !== ''
              )
            : [],
          url: formatted.url || null,
          level: formatted.level || 'info',
          siteName: safeSiteName,
          event,
          timestamp,
        };
      }
    } catch {
      // 格式化器异常时平滑回退到默认摘要
    }
  }

  const fallbackFields = [];
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    for (const [k, v] of Object.entries(data).slice(0, 6)) {
      if (v === undefined || v === null || v === '') continue;
      const val = typeof v === 'object' ? JSON.stringify(v) : String(v);
      fallbackFields.push({ label: k, value: val.slice(0, 120) });
    }
  }

  return {
    title: `[${safeSiteName}] ${eventMeta?.label || event}`,
    summary: eventMeta?.description || `触发系统事件：${event}`,
    fields: fallbackFields,
    url: null,
    level: 'info',
    siteName: safeSiteName,
    event,
    timestamp,
  };
}

/**
 * 统一渠道适配器定义（单点收敛元数据、校验、构包、业务响应检查与 URL 脱敏）
 */
const CHANNEL_ADAPTER_LIST = [
  {
    id: 'generic',
    label: '标准通用 Webhook',
    category: '通用',
    description:
      '发送标准事件 JSON 并附带 X-Webhook-* 请求头与 HMAC-SHA256 防重放签名，适合自建后端、n8n、Zapier、Cloudflare Workers',
    defaultUrl: '',
    urlRequired: true,
    urlLabel: 'Webhook URL',
    urlPlaceholder: 'https://your-service.example.com/webhooks/nodebbs',
    secretMode: 'optional',
    secretLabel: 'HMAC-SHA256 签名密钥（可选）',
    secretDescription: '设置后会在 X-Webhook-Signature 请求头中附带 sha256=... 防重放签名',
    extraFields: [],
    buildRequest({ url, secret, event, deliveryId, attempt, genericBodyString }) {
      const requestTimestamp = Math.floor(Date.now() / 1000);
      const signature = secret
        ? generateSignature(requestTimestamp, genericBodyString, secret)
        : null;
      return {
        targetUrl: url.trim(),
        headers: buildWebhookHeaders({
          event,
          deliveryId,
          attempt,
          timestamp: requestTimestamp,
          signature,
        }),
        bodyString: genericBodyString,
      };
    },
  },
  {
    id: 'dingtalk',
    label: '钉钉群机器人',
    category: 'IM 群机器人',
    description: '发送钉钉 Markdown 消息；填写加签密钥后自动在 URL 追加 timestamp 与 sign 参数',
    defaultUrl: '',
    urlRequired: true,
    urlLabel: '钉钉机器人 Webhook URL',
    urlPlaceholder: 'https://oapi.dingtalk.com/robot/send?access_token=...',
    secretMode: 'optional',
    secretLabel: '加签密钥（可选）',
    secretDescription: '对应钉钉自定义机器人安全设置中的「加签」密钥（通常以 SEC 开头）',
    extraFields: [],
    buildRequest({ url, secret, msg }) {
      let targetUrl = url.trim();
      if (secret) {
        const tsMs = Date.now();
        const sign = crypto
          .createHmac('sha256', secret)
          .update(`${tsMs}\n${secret}`)
          .digest('base64');
        const parsed = new URL(targetUrl);
        parsed.searchParams.set('timestamp', String(tsMs));
        parsed.searchParams.set('sign', sign);
        targetUrl = parsed.toString();
      }
      return {
        targetUrl,
        headers: BASE_JSON_HEADERS,
        bodyString: JSON.stringify({
          msgtype: 'markdown',
          markdown: {
            title: msg.title,
            text: renderMarkdownBody(msg, { includeTitle: true }),
          },
        }),
      };
    },
    inspectResponse(rawBody) {
      const body = parseJsonSafe(rawBody);
      if (body && typeof body.errcode === 'number' && body.errcode !== 0) {
        return {
          ok: false,
          error: `钉钉群机器人返回业务错误 (${body.errcode}): ${body.errmsg || '未知错误'}`,
          retryable: body.errcode === -1,
        };
      }
      return { ok: true };
    },
  },
  {
    id: 'feishu',
    label: '飞书群机器人',
    category: 'IM 群机器人',
    description: '发送飞书交互式消息卡片（支持彩色标题与直达链接）；填写密钥后自动注入签名校验字段',
    defaultUrl: '',
    urlRequired: true,
    urlLabel: '飞书机器人 Webhook URL',
    urlPlaceholder: 'https://open.feishu.cn/open-apis/bot/v2/hook/...',
    secretMode: 'optional',
    secretLabel: '签名校验密钥（可选）',
    secretDescription: '对应飞书自定义机器人安全设置中的「签名校验」密钥',
    extraFields: [],
    buildRequest({ url, secret, msg }) {
      const payload = {
        msg_type: 'interactive',
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: FEISHU_HEADER_TEMPLATES[msg.level] || 'blue',
            title: { tag: 'plain_text', content: msg.title },
          },
          elements: [
            { tag: 'markdown', content: renderMarkdownBody(msg, { includeTitle: false }) },
          ],
        },
      };
      if (secret) {
        const tsSec = String(Math.floor(Date.now() / 1000));
        // 飞书官方加签算法：HMAC-SHA256(key = `${timestamp}\n${secret}`, message = "")
        payload.timestamp = tsSec;
        payload.sign = crypto
          .createHmac('sha256', `${tsSec}\n${secret}`)
          .update('')
          .digest('base64');
      }
      return {
        targetUrl: url.trim(),
        headers: BASE_JSON_HEADERS,
        bodyString: JSON.stringify(payload),
      };
    },
    inspectResponse(rawBody) {
      const body = parseJsonSafe(rawBody);
      const code = body?.code ?? body?.StatusCode;
      if (typeof code === 'number' && code !== 0) {
        return {
          ok: false,
          error: `飞书返回业务错误 (${code}): ${body.msg || body.StatusMessage || '未知错误'}`,
          retryable: false,
        };
      }
      return { ok: true };
    },
    maskPathname(pathname) {
      return pathname.replace(/(\/open-apis\/bot\/v2\/hook\/)[^/]+/i, '$1***');
    },
  },
  {
    id: 'wecom',
    label: '企业微信群机器人',
    category: 'IM 群机器人',
    description: '发送企业微信 Markdown 群通知（鉴权 key 已包含在 Webhook URL 中）',
    defaultUrl: '',
    urlRequired: true,
    urlLabel: '企业微信机器人 Webhook URL',
    urlPlaceholder: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...',
    secretMode: 'none',
    secretLabel: '',
    secretDescription: '',
    extraFields: [],
    buildRequest({ url, msg }) {
      return {
        targetUrl: url.trim(),
        headers: BASE_JSON_HEADERS,
        bodyString: JSON.stringify({
          msgtype: 'markdown',
          markdown: { content: renderMarkdownBody(msg, { includeTitle: true }) },
        }),
      };
    },
    inspectResponse(rawBody) {
      const body = parseJsonSafe(rawBody);
      if (body && typeof body.errcode === 'number' && body.errcode !== 0) {
        return {
          ok: false,
          error: `企业微信群机器人返回业务错误 (${body.errcode}): ${body.errmsg || '未知错误'}`,
          retryable: body.errcode === -1,
        };
      }
      return { ok: true };
    },
  },
  {
    id: 'discord',
    label: 'Discord',
    category: 'IM 群机器人',
    description: '发送 Discord Rich Embed 卡片通知，支持彩色边栏、事件字段与原文链接',
    defaultUrl: '',
    urlRequired: true,
    urlLabel: 'Discord Webhook URL',
    urlPlaceholder: 'https://discord.com/api/webhooks/123456789/abcdef...',
    secretMode: 'none',
    secretLabel: '',
    secretDescription: '',
    extraFields: [],
    buildRequest({ url, msg }) {
      const embed = {
        title: msg.title.slice(0, 256),
        description: msg.summary ? msg.summary.slice(0, 4096) : undefined,
        url: msg.url || undefined,
        color: DISCORD_COLORS[msg.level] || DISCORD_COLORS.info,
        timestamp: msg.timestamp,
        fields: msg.fields.slice(0, 10).map((f) => ({
          name: String(f.label).slice(0, 256),
          value: String(f.value).slice(0, 1024),
          inline: String(f.value).length <= 36,
        })),
        footer: { text: `${msg.siteName} · ${msg.event}` },
      };
      return {
        targetUrl: url.trim(),
        headers: BASE_JSON_HEADERS,
        bodyString: JSON.stringify({ embeds: [embed] }),
      };
    },
    maskPathname(pathname) {
      return pathname.replace(/(\/api\/webhooks\/\d+\/)[^/]+/i, '$1***');
    },
  },
  {
    id: 'telegram',
    label: 'Telegram Bot',
    category: 'IM 群机器人',
    description: '通过 Telegram Bot API 发送 HTML 格式消息（留空使用官方地址，也可填写自建反向代理地址）',
    defaultUrl: 'https://api.telegram.org',
    urlRequired: false,
    urlLabel: 'Telegram API 地址（可选）',
    urlPlaceholder: 'https://api.telegram.org（留空默认官方地址）',
    secretMode: 'required',
    secretLabel: 'Bot Token（必填）',
    secretDescription: '由 @BotFather 创建机器人获得的 Token，将静态加密存储且绝不出现在日志中',
    extraFields: [
      {
        key: 'chatId',
        label: 'Chat ID（必填）',
        description: '支持私聊数字 ID、群组 ID（通常以 - 开头）或频道 @username',
        placeholder: '例如 -1001234567890（群组/频道）或个人数字 ID',
        required: true,
        maxLength: 128,
      },
    ],
    validateSecret(secret) {
      return validateTelegramBotToken(secret);
    },
    buildRequest({ url, secret, channelConfig, msg }) {
      const tokenErr = validateTelegramBotToken(secret);
      if (tokenErr) {
        throw new Error(tokenErr);
      }
      const cleanToken = secret.trim();
      const cleanBase = url.trim().replace(/\/+$/, '');
      const htmlLines = [`<b>${escapeHtml(msg.title)}</b>`];
      if (msg.summary) htmlLines.push(escapeHtml(msg.summary));
      if (msg.fields.length > 0) {
        htmlLines.push(
          msg.fields.map((f) => `• <b>${escapeHtml(f.label)}</b>：${escapeHtml(f.value)}`).join('\n')
        );
      }
      if (msg.url) htmlLines.push(`<a href="${escapeHtml(msg.url)}">查看详情</a>`);

      return {
        targetUrl: `${cleanBase}/bot${cleanToken}/sendMessage`,
        headers: BASE_JSON_HEADERS,
        bodyString: JSON.stringify({
          chat_id: String(channelConfig?.chatId || '').trim(),
          text: htmlLines.join('\n\n'),
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
      };
    },
    inspectResponse(rawBody) {
      const body = parseJsonSafe(rawBody);
      if (body && body.ok === false) {
        return {
          ok: false,
          error: `Telegram 返回错误: ${body.description || '未知错误'}`,
          retryable:
            body.error_code === 429 ||
            (typeof body.error_code === 'number' && body.error_code >= 500),
        };
      }
      return { ok: true };
    },
    maskPathname(pathname) {
      return pathname.replace(/\/bot[^/]+(\/|$)/i, '/bot***$1');
    },
  },
  {
    id: 'bark',
    label: 'Bark（iOS 推送）',
    category: '个人推送',
    description: '推送到 Bark 官方或自建服务端，自动携带标题、正文、站点分组与跳转链接',
    defaultUrl: '',
    urlRequired: true,
    urlLabel: 'Bark 推送地址',
    urlPlaceholder: 'https://api.day.app/your_device_key',
    secretMode: 'none',
    secretLabel: '',
    secretDescription: '',
    extraFields: [],
    buildRequest({ url, msg }) {
      return {
        targetUrl: url.trim(),
        headers: BASE_JSON_HEADERS,
        bodyString: JSON.stringify({
          title: msg.title,
          body: renderPlainTextBody(msg) || msg.title,
          group: msg.siteName,
          ...(msg.url ? { url: msg.url } : {}),
        }),
      };
    },
    inspectResponse(rawBody) {
      const body = parseJsonSafe(rawBody);
      if (body && typeof body.code === 'number' && body.code !== 200) {
        return {
          ok: false,
          error: `Bark 返回错误 (${body.code}): ${body.message || '未知错误'}`,
          retryable: body.code >= 500,
        };
      }
      return { ok: true };
    },
    // 官方与自建 Bark 均统一脱敏路径中的 device_key（保留 /push 端点）
    maskPathname(pathname) {
      const segs = pathname.split('/').filter(Boolean);
      if (segs.length === 0) return pathname;
      const last = segs[segs.length - 1];
      if (last === 'push') return pathname;
      segs[segs.length - 1] = last.length > 4 ? `${last.slice(0, 4)}***` : '***';
      return `/${segs.join('/')}`;
    },
  },
  {
    id: 'ntfy',
    label: 'ntfy',
    category: '个人推送',
    description: '推送到 ntfy.sh 或自建 ntfy 实例（采用 JSON 协议发送，完整支持中文标题与点击跳转）',
    defaultUrl: '',
    urlRequired: true,
    urlLabel: 'ntfy 主题地址',
    urlPlaceholder: 'https://ntfy.sh/your-topic-name',
    secretMode: 'optional',
    secretLabel: 'Access Token（可选）',
    secretDescription: '私有主题需鉴权时填写，将通过 Authorization: Bearer 头发送',
    extraFields: [],
    validateUrl(url) {
      if (!extractNtfyTopic(url)) {
        return 'ntfy 地址必须包含主题路径（例如 https://ntfy.sh/your-topic）';
      }
      return null;
    },
    buildRequest({ url, secret, msg }) {
      const topic = extractNtfyTopic(url);
      const parsed = new URL(url.trim());
      const segments = parsed.pathname.split('/').filter(Boolean);
      const parentSegments = segments.slice(0, -1);
      parsed.pathname = parentSegments.length > 0 ? `/${parentSegments.join('/')}/` : '/';
      parsed.search = '';
      parsed.hash = '';

      const headers = secret
        ? { ...BASE_JSON_HEADERS, Authorization: `Bearer ${secret}` }
        : BASE_JSON_HEADERS;

      return {
        targetUrl: parsed.toString(),
        headers,
        bodyString: JSON.stringify({
          topic,
          title: msg.title,
          message: renderMarkdownBody(msg, { includeTitle: false }) || msg.title,
          priority: NTFY_PRIORITY[msg.level] || 3,
          tags: NTFY_TAGS[msg.level] || ['bell'],
          markdown: true,
          ...(msg.url ? { click: msg.url } : {}),
        }),
      };
    },
    // 脱敏 ntfy capability URL 中的主题路径，防止私有主题名泄露至投递日志与审计日志
    maskPathname(pathname) {
      const segs = pathname.split('/').filter(Boolean);
      if (segs.length === 0) return pathname;
      segs[segs.length - 1] = '***';
      return `/${segs.join('/')}`;
    },
  },
  {
    id: 'gotify',
    label: 'Gotify',
    category: '个人推送',
    description: '推送 Markdown 通知到自建 Gotify 服务器；支持将 App Token 填在密钥栏（推荐）或 URL 参数中',
    defaultUrl: '',
    urlRequired: true,
    urlLabel: 'Gotify 服务地址',
    urlPlaceholder: 'https://gotify.example.com（自动补全 /message）',
    secretMode: 'optional',
    secretLabel: 'App Token（推荐填写）',
    secretDescription: '若未在 URL 中携带 ?token=...，请在此填写 Gotify Application Token（通过 X-Gotify-Key 发送）',
    extraFields: [],
    buildRequest({ url, secret, msg }) {
      const parsed = new URL(url.trim());
      if (!parsed.pathname || parsed.pathname === '/' || !parsed.pathname.endsWith('/message')) {
        parsed.pathname = `${parsed.pathname.replace(/\/+$/, '')}/message`;
      }
      const headers = secret
        ? { ...BASE_JSON_HEADERS, 'X-Gotify-Key': secret }
        : BASE_JSON_HEADERS;

      return {
        targetUrl: parsed.toString(),
        headers,
        bodyString: JSON.stringify({
          title: msg.title,
          message: renderMarkdownBody(msg, { includeTitle: false }) || msg.title,
          priority: msg.level === 'danger' ? 8 : msg.level === 'warning' ? 6 : 5,
          extras: {
            'client::display': { contentType: 'text/markdown' },
            ...(msg.url ? { 'client::notification': { click: { url: msg.url } } } : {}),
          },
        }),
      };
    },
  },
  {
    id: 'pushdeer',
    label: 'PushDeer',
    category: '个人推送',
    description: '通过 PushDeer 官方或自建服务端推送 Markdown 消息',
    defaultUrl: 'https://api2.pushdeer.com/message/push',
    urlRequired: false,
    urlLabel: 'PushDeer 推送接口（可选）',
    urlPlaceholder: 'https://api2.pushdeer.com/message/push（留空默认官方地址）',
    secretMode: 'required',
    secretLabel: 'PushKey（必填）',
    secretDescription: '在 PushDeer 客户端生成的 PushKey，将 AES-256-GCM 加密存储',
    extraFields: [],
    buildRequest({ url, secret, msg }) {
      return {
        targetUrl: url.trim(),
        headers: BASE_JSON_HEADERS,
        bodyString: JSON.stringify({
          pushkey: secret,
          text: msg.title,
          desp: renderMarkdownBody(msg, { includeTitle: false }),
          type: 'markdown',
        }),
      };
    },
    inspectResponse(rawBody) {
      const body = parseJsonSafe(rawBody);
      if (body && typeof body.code === 'number' && body.code !== 0) {
        return {
          ok: false,
          error: `PushDeer 返回错误 (${body.code}): ${body.error || '未知错误'}`,
          retryable: false,
        };
      }
      return { ok: true };
    },
  },
  {
    id: 'pushover',
    label: 'Pushover',
    category: '个人推送',
    description: '通过 Pushover API 发送实时推送通知，支持携带跳转链接',
    defaultUrl: 'https://api.pushover.net/1/messages.json',
    urlRequired: false,
    urlLabel: 'Pushover API 地址（可选）',
    urlPlaceholder: 'https://api.pushover.net/1/messages.json（留空默认官方地址）',
    secretMode: 'required',
    secretLabel: 'Application Token（必填）',
    secretDescription: '在 Pushover 控制台创建的 Application API Token，将加密存储',
    extraFields: [
      {
        key: 'userKey',
        label: 'User Key（必填）',
        description: '在 Pushover 控制台首页即可查看，用于指定接收推送的目标账户',
        placeholder: '在 Pushover 首页获取的 30 位 User Key',
        required: true,
        maxLength: 128,
      },
    ],
    buildRequest({ url, secret, channelConfig, msg }) {
      return {
        targetUrl: url.trim(),
        headers: BASE_JSON_HEADERS,
        bodyString: JSON.stringify({
          token: secret,
          user: String(channelConfig?.userKey || '').trim(),
          title: msg.title.slice(0, 250),
          message: (renderPlainTextBody(msg) || msg.title).slice(0, 1024),
          ...(msg.url ? { url: msg.url, url_title: '查看详情' } : {}),
        }),
      };
    },
    inspectResponse(rawBody) {
      const body = parseJsonSafe(rawBody);
      if (body && typeof body.status === 'number' && body.status !== 1) {
        const errMsg = Array.isArray(body.errors) ? body.errors.join('; ') : '未知错误';
        return {
          ok: false,
          error: `Pushover 返回错误: ${errMsg}`,
          retryable: false,
        };
      }
      return { ok: true };
    },
  },
];

export const CHANNEL_ADAPTERS = Object.fromEntries(
  CHANNEL_ADAPTER_LIST.map((adapter) => [adapter.id, adapter])
);

/** 纯 JSON 渠道元数据（供前端渲染，不含服务端函数） */
export const WEBHOOK_CHANNELS = CHANNEL_ADAPTER_LIST.map(
  ({
    buildRequest: _b,
    inspectResponse: _i,
    validateUrl: _v,
    validateSecret: _vs,
    maskPathname: _m,
    ...meta
  }) => meta
);

export function isValidWebhookChannel(channelId) {
  return typeof channelId === 'string' && Object.prototype.hasOwnProperty.call(CHANNEL_ADAPTERS, channelId);
}

export function getWebhookChannelAdapter(channelId) {
  return CHANNEL_ADAPTERS[channelId] || CHANNEL_ADAPTERS[DEFAULT_WEBHOOK_CHANNEL];
}

/**
 * 公共渠道输入前置校验（配置保存与实际投递共用，避免重复校验逻辑）
 * @returns {{ valid: boolean, error?: string, effectiveUrl?: string, cleanedChannelConfig?: object }}
 */
export function validateChannelInputs({
  channel = DEFAULT_WEBHOOK_CHANNEL,
  url = '',
  secret = '',
  channelConfig = {},
  requireActiveFields = true,
  validateUrlFn = null,
}) {
  if (!isValidWebhookChannel(channel)) {
    return { valid: false, error: `不支持的 Webhook 渠道类型: ${String(channel)}` };
  }

  const adapter = getWebhookChannelAdapter(channel);
  const trimmedUrl = typeof url === 'string' ? url.trim() : '';
  const effectiveUrl = trimmedUrl || adapter.defaultUrl || '';

  if (requireActiveFields && adapter.urlRequired && !trimmedUrl) {
    return { valid: false, error: `请先填写有效的 ${adapter.urlLabel}` };
  }

  const urlToCheck = trimmedUrl || (requireActiveFields ? effectiveUrl : '');
  if (urlToCheck) {
    if (typeof validateUrlFn === 'function') {
      try {
        validateUrlFn(urlToCheck);
      } catch (err) {
        return { valid: false, error: err?.message || 'Webhook URL 格式无效' };
      }
    }
    if (typeof adapter.validateUrl === 'function') {
      const channelUrlErr = adapter.validateUrl(urlToCheck);
      if (channelUrlErr) {
        return { valid: false, error: channelUrlErr };
      }
    }
  }

  const rawCfg =
    channelConfig && typeof channelConfig === 'object' && !Array.isArray(channelConfig)
      ? channelConfig
      : {};
  const cleanedChannelConfig = {};
  for (const field of adapter.extraFields || []) {
    const trimmed = typeof rawCfg[field.key] === 'string' ? rawCfg[field.key].trim() : '';
    if (requireActiveFields && field.required && !trimmed) {
      return { valid: false, error: `请先填写 ${field.label}` };
    }
    if (trimmed && field.maxLength && trimmed.length > field.maxLength) {
      return { valid: false, error: `${field.label} 长度不能超过 ${field.maxLength} 个字符` };
    }
    if (trimmed) {
      cleanedChannelConfig[field.key] = trimmed;
    }
  }

  if (requireActiveFields && adapter.secretMode === 'required' && !secret) {
    return { valid: false, error: `请先填写 ${adapter.secretLabel}` };
  }

  // 对明文密钥执行渠道专属格式校验（跳过静态加密密文，由 webhookConfig 在加密前单独校验明文）
  if (
    secret &&
    typeof adapter.validateSecret === 'function' &&
    !isEncryptedSecret(secret)
  ) {
    const secretErr = adapter.validateSecret(secret);
    if (secretErr) {
      return { valid: false, error: secretErr };
    }
  }

  return {
    valid: true,
    effectiveUrl,
    cleanedChannelConfig,
  };
}

/**
 * 按渠道构建最终 HTTP 请求参数（targetUrl / headers / bodyString）
 */
export function buildChannelRequest({
  channel = DEFAULT_WEBHOOK_CHANNEL,
  url,
  secret = '',
  channelConfig = {},
  event,
  eventMeta = null,
  data = {},
  deliveryId,
  attempt = 1,
  genericBodyString,
  eventTimestamp,
  siteName = 'NodeBBS',
  siteUrl = '',
}) {
  const adapter = getWebhookChannelAdapter(channel);
  const msg =
    adapter.id === 'generic'
      ? null
      : formatWebhookEventMessage({
          event,
          eventMeta,
          data,
          timestamp: eventTimestamp,
          siteName,
          siteUrl,
        });

  return adapter.buildRequest({
    url,
    secret,
    channelConfig,
    event,
    deliveryId,
    attempt,
    genericBodyString,
    msg,
  });
}

/**
 * 校验通知渠道在 HTTP 200 下返回的应用级业务错误（入参为未截断的原始响应体）
 */
export function inspectChannelBusinessResponse(channelId, rawBody) {
  const adapter = getWebhookChannelAdapter(channelId);
  if (typeof adapter.inspectResponse !== 'function') {
    return { ok: true };
  }
  return adapter.inspectResponse(rawBody);
}

/**
 * 脱敏用于日志与审计展示的 Webhook URL（按渠道脱敏敏感路径段 + 全部 query 参数）
 */
export function maskChannelUrlForLog(urlString, channelId = null) {
  if (typeof urlString !== 'string' || !urlString.trim()) {
    return '';
  }
  try {
    const parsed = new URL(urlString.trim());
    let pathname = parsed.pathname;

    if (channelId && isValidWebhookChannel(channelId)) {
      const adapter = getWebhookChannelAdapter(channelId);
      if (typeof adapter.maskPathname === 'function') {
        pathname = adapter.maskPathname(pathname);
      }
    } else {
      // 未指定渠道时兜底脱敏常见路径凭据模式
      pathname = pathname
        .replace(/\/bot[^/]+(\/|$)/i, '/bot***$1')
        .replace(/(\/api\/webhooks\/\d+\/)[^/]+/i, '$1***')
        .replace(/(\/open-apis\/bot\/v2\/hook\/)[^/]+/i, '$1***');
      if (parsed.hostname.toLowerCase() === 'api.day.app') {
        pathname = CHANNEL_ADAPTERS.bark.maskPathname(pathname);
      } else if (parsed.hostname.toLowerCase() === 'ntfy.sh') {
        pathname = CHANNEL_ADAPTERS.ntfy.maskPathname(pathname);
      }
    }

    const maskedParams = [];
    for (const [key] of parsed.searchParams.entries()) {
      maskedParams.push(`${key}=***`);
    }
    const querySuffix = maskedParams.length > 0 ? `?${maskedParams.join('&')}` : '';
    return `${parsed.origin}${pathname}${querySuffix}`;
  } catch {
    return urlString.slice(0, 200);
  }
}
