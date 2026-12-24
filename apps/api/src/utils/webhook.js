import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import crypto from 'node:crypto';
import { isDev } from '../config/env.js';
import { isBlockedHost } from './urlValidation.js';
import {
  DEFAULT_WEBHOOK_CHANNEL,
  buildChannelRequest,
  buildWebhookHeaders,
  generateSignature,
  inspectChannelBusinessResponse,
  isValidWebhookChannel,
  maskChannelUrlForLog,
  validateChannelInputs,
} from './webhookChannels.js';

export { generateSignature, buildWebhookHeaders };

/** 重试次数边界 */
export const MIN_RETRY_COUNT = 0;
export const MAX_RETRY_LIMIT = 10;
export const DEFAULT_RETRY_COUNT = 3;

/** 超时时间边界（毫秒） */
export const MIN_TIMEOUT_MS = 1000;
export const MAX_TIMEOUT_MS = 30000;
export const DEFAULT_TIMEOUT_MS = 5000;

/** 原始响应体最大读取字节（用于完整解析业务 JSON 错误码）与日志展示摘要上限 */
const MAX_RESPONSE_BYTES = 16384;
const MAX_SNIPPET_CHARS = 500;
const MAX_URL_LENGTH = 2048;

/**
 * 判断主机名或 IP 是否为环回地址（localhost / 127.0.0.1 / ::1）
 */
function isLoopbackHost(hostname) {
  const host = String(hostname || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '::ffff:127.0.0.1'
  );
}

/**
 * 判断主机名或解析出的 IP 是否被当前环境允许访问
 * - 生产环境：严格拒绝所有本地、私网与云元数据地址
 * - 开发环境：仅额外放行环回地址（localhost / 127.0.0.1 / ::1），仍拦截其他私网与云元数据
 */
function isAllowedWebhookHost(hostOrIp) {
  if (!isBlockedHost(hostOrIp)) {
    return true;
  }
  return isDev && isLoopbackHost(hostOrIp);
}

/**
 * 静态校验 Webhook URL 是否合法且安全（防止 SSRF / 凭据嵌入 / 非 HTTP 协议）
 * @param {string} urlString
 * @returns {URL}
 */
export function validateWebhookUrl(urlString) {
  if (typeof urlString !== 'string' || !urlString.trim()) {
    throw new Error('请填写 Webhook URL');
  }

  const trimmed = urlString.trim();
  if (trimmed.length > MAX_URL_LENGTH) {
    throw new Error(`Webhook URL 长度不能超过 ${MAX_URL_LENGTH} 个字符`);
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('无效的 Webhook URL 格式');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Webhook URL 仅支持 http 或 https 协议');
  }

  if (parsed.username || parsed.password) {
    throw new Error('Webhook URL 不允许包含用户名或密码');
  }

  if (!isAllowedWebhookHost(parsed.hostname)) {
    throw new Error('Webhook URL 不允许指向本地、内网或云元数据地址');
  }

  return parsed;
}

/**
 * 脱敏用于日志与审计展示的 Webhook URL
 */
export function maskWebhookUrlForLog(urlString, channelId = null) {
  return maskChannelUrlForLog(urlString, channelId);
}

/**
 * 构造单次事件的固定请求体字符串与 deliveryId（供首次与重试复用，保证幂等）
 */
export function createWebhookEnvelope(event, data, { deliveryId, eventTimestamp } = {}) {
  const id = deliveryId || crypto.randomUUID();
  const timestamp = eventTimestamp || new Date().toISOString();
  const payload = {
    id,
    event,
    timestamp,
    data,
  };
  return {
    deliveryId: id,
    eventTimestamp: timestamp,
    bodyString: JSON.stringify(payload),
  };
}

/**
 * 解析 HTTP 429 的 Retry-After 头（仅采纳数值秒，限制在 1s ~ 30s）
 */
function parseRetryAfterMs(headerValue) {
  if (!headerValue) return null;
  const seconds = Number(headerValue);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.min(Math.max(Math.round(seconds * 1000), 1000), 30000);
}

/**
 * 判断 HTTP 状态码是否值得重试
 * 仅重试 408 / 429 / 5xx；3xx 与常规 4xx 属于配置或客户端错误，不重试
 */
export function isRetryableHttpStatus(statusCode) {
  return statusCode === 408 || statusCode === 429 || (statusCode >= 500 && statusCode <= 599);
}

function makeSecurityError(message) {
  return Object.assign(new Error(message), { isWebhookSecurityError: true });
}

/**
 * 建连期安全 DNS 解析回调：解析全部 A/AAAA 记录、逐一校验并固定连接已通过校验的 IP，
 * 从底层 socket 彻底消除 DNS Rebinding TOCTOU 窗口，同时保留完整 TLS SNI 与证书校验。
 */
function createSafeLookup() {
  return (hostname, options, callback) => {
    const cb = typeof options === 'function' ? options : callback;
    const opts = typeof options === 'object' && options !== null ? options : {};

    const cleanHost = String(hostname || '').replace(/^\[|\]$/g, '');
    const ipVersion = net.isIP(cleanHost);
    if (ipVersion) {
      if (!isAllowedWebhookHost(cleanHost)) {
        return cb(makeSecurityError('Webhook URL 不允许指向本地、内网或云元数据地址'));
      }
      if (opts.all) {
        return cb(null, [{ address: cleanHost, family: ipVersion }]);
      }
      return cb(null, cleanHost, ipVersion);
    }

    dns
      .lookup(cleanHost, { all: true, verbatim: true })
      .then((addresses) => {
        if (!Array.isArray(addresses) || addresses.length === 0) {
          return cb(new Error(`Webhook 目标域名未解析到有效地址: ${cleanHost}`));
        }
        for (const record of addresses) {
          if (!record?.address || !isAllowedWebhookHost(record.address)) {
            return cb(makeSecurityError('Webhook 目标域名解析到受限的本地或内网地址，已拦截'));
          }
        }
        if (opts.all) {
          return cb(null, addresses);
        }
        return cb(null, addresses[0].address, addresses[0].family);
      })
      .catch((err) => {
        const reason = err?.code || err?.message || 'DNS 解析失败';
        const dnsErr = new Error(`无法解析 Webhook 目标域名: ${cleanHost} (${reason})`);
        if (err?.code) {
          dnsErr.code = err.code;
        }
        cb(dnsErr);
      });
  };
}

/**
 * 使用原生 http/https 发起带安全 DNS 固定与有界响应读取的单次 POST 请求（天然不跟随 3xx 重定向）
 */
function postWithPinnedSafeLookup(targetUrl, headers, bodyString, timeoutMs) {
  const parsed = validateWebhookUrl(targetUrl);
  const bodyBuffer = Buffer.from(bodyString, 'utf8');
  const transport = parsed.protocol === 'https:' ? https : http;

  return new Promise((resolve, reject) => {
    let settled = false;
    let timedOut = false;

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(value);
    };

    const req = transport.request(
      parsed,
      {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Length': String(bodyBuffer.byteLength),
        },
        lookup: createSafeLookup(),
      },
      (res) => {
        const chunks = [];
        let totalBytes = 0;

        const finalizeResponse = () => {
          const rawBody = chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : '';
          finish(null, {
            statusCode: res.statusCode || 0,
            headers: res.headers || {},
            rawBody,
          });
        };

        res.on('data', (chunk) => {
          if (totalBytes < MAX_RESPONSE_BYTES) {
            const remaining = MAX_RESPONSE_BYTES - totalBytes;
            chunks.push(chunk.byteLength > remaining ? chunk.subarray(0, remaining) : chunk);
            totalBytes += Math.min(chunk.byteLength, remaining);
          }
          if (totalBytes >= MAX_RESPONSE_BYTES) {
            // 先锁定并交付已收到的完整响应，再销毁流，防止 socket reset 覆盖已完成的 HTTP 200
            finalizeResponse();
            res.destroy();
          }
        });

        res.on('end', finalizeResponse);
        res.on('close', finalizeResponse);
        res.on('error', (err) => {
          if (totalBytes >= MAX_RESPONSE_BYTES) {
            finalizeResponse();
          } else {
            finish(err);
          }
        });
      }
    );

    const timer = setTimeout(() => {
      timedOut = true;
      req.destroy(Object.assign(new Error('Request timeout'), { name: 'AbortError' }));
    }, timeoutMs);

    req.on('error', (err) => {
      if (timedOut) {
        finish(Object.assign(new Error('Request timeout'), { name: 'AbortError' }));
      } else {
        finish(err);
      }
    });

    req.end(bodyBuffer);
  });
}

function toResponseSnippet(rawBody) {
  if (!rawBody) return '';
  const compact = rawBody.replace(/\s+/g, ' ').trim();
  return compact.length > MAX_SNIPPET_CHARS
    ? `${compact.slice(0, MAX_SNIPPET_CHARS)}...`
    : compact;
}

/**
 * 发送单次 Webhook 请求，按渠道适配协议并返回完整结构化投递结果
 */
export async function sendWebhookRequest(
  url,
  event,
  data,
  {
    channel = DEFAULT_WEBHOOK_CHANNEL,
    channelConfig = {},
    secret = '',
    timeout = DEFAULT_TIMEOUT_MS,
    deliveryId,
    attempt = 1,
    bodyString,
    eventTimestamp,
    eventMeta = null,
    siteName = 'NodeBBS',
    siteUrl = '',
  } = {}
) {
  const effectiveChannel = isValidWebhookChannel(channel) ? channel : DEFAULT_WEBHOOK_CHANNEL;

  const envelope = bodyString
    ? {
        deliveryId: deliveryId || crypto.randomUUID(),
        eventTimestamp: eventTimestamp || new Date().toISOString(),
        bodyString,
      }
    : createWebhookEnvelope(event, data, { deliveryId, eventTimestamp });

  const startedAt = Date.now();
  const safeTimeout = Math.min(
    Math.max(
      Number.isFinite(Number(timeout)) ? Math.round(Number(timeout)) : DEFAULT_TIMEOUT_MS,
      MIN_TIMEOUT_MS
    ),
    MAX_TIMEOUT_MS
  );

  const makeFail = (error, extras = {}) => ({
    ok: false,
    channel: effectiveChannel,
    deliveryId: envelope.deliveryId,
    attempt,
    statusCode: null,
    durationMs: Date.now() - startedAt,
    responseSnippet: '',
    retryable: false,
    retryAfterMs: null,
    error,
    ...extras,
  });

  // 1. 复用公共渠道前置参数校验
  const inputCheck = validateChannelInputs({
    channel: effectiveChannel,
    url,
    secret,
    channelConfig,
    requireActiveFields: true,
    validateUrlFn: validateWebhookUrl,
  });
  if (!inputCheck.valid) {
    return makeFail(inputCheck.error || 'Webhook 参数校验失败');
  }

  // 2. 按渠道构造最终目标地址、请求头与请求体
  let requestSpec;
  try {
    requestSpec = buildChannelRequest({
      channel: effectiveChannel,
      url: inputCheck.effectiveUrl,
      secret,
      channelConfig: inputCheck.cleanedChannelConfig,
      event,
      eventMeta,
      data,
      deliveryId: envelope.deliveryId,
      attempt,
      genericBodyString: envelope.bodyString,
      eventTimestamp: envelope.eventTimestamp,
      siteName,
      siteUrl,
    });
  } catch (err) {
    return makeFail(err?.message || '构建 Webhook 请求失败');
  }

  // 3. 发起 POST 请求（建连期安全 DNS 固定 + 不跟随 3xx + 有界读取 16KB 原始体）
  try {
    const response = await postWithPinnedSafeLookup(
      requestSpec.targetUrl,
      requestSpec.headers,
      requestSpec.bodyString,
      safeTimeout
    );

    const durationMs = Date.now() - startedAt;
    const statusCode = response.statusCode;
    const responseSnippet = toResponseSnippet(response.rawBody);

    if (statusCode >= 300 && statusCode < 400) {
      return makeFail(`Webhook 端点返回重定向 (HTTP ${statusCode})，出于安全策略已拒绝跟随`, {
        statusCode,
        durationMs,
        responseSnippet,
        retryable: false,
      });
    }

    if (statusCode < 200 || statusCode >= 300) {
      const retryable = isRetryableHttpStatus(statusCode);
      const retryAfterMs =
        statusCode === 429 ? parseRetryAfterMs(response.headers['retry-after']) : null;
      return makeFail(`Webhook 响应错误: HTTP ${statusCode}`, {
        statusCode,
        durationMs,
        responseSnippet,
        retryable,
        retryAfterMs,
      });
    }

    // 使用未截断的完整 rawBody（上限 16KB）检查渠道应用级业务错误码，避免截断误判
    const bizCheck = inspectChannelBusinessResponse(effectiveChannel, response.rawBody);
    if (!bizCheck.ok) {
      return makeFail(bizCheck.error || '渠道返回业务错误', {
        statusCode,
        durationMs,
        responseSnippet,
        retryable: Boolean(bizCheck.retryable),
      });
    }

    return {
      ok: true,
      channel: effectiveChannel,
      deliveryId: envelope.deliveryId,
      attempt,
      statusCode,
      durationMs,
      responseSnippet,
      retryable: false,
      retryAfterMs: null,
      error: null,
    };
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    if (err?.isWebhookSecurityError) {
      return makeFail(err.message || 'Webhook URL 安全校验失败', {
        durationMs,
        retryable: false,
      });
    }
    const isTimeout = err?.name === 'AbortError';
    const message = isTimeout
      ? `Webhook 请求超时（超过 ${safeTimeout}ms）`
      : `Webhook 网络请求失败: ${err?.cause?.message || err?.message || '未知错误'}`;

    return makeFail(message, {
      durationMs,
      retryable: true,
    });
  }
}
