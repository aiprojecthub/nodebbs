import { maskWebhookUrlForLog } from '../utils/webhook.js';

const REDIS_LOGS_KEY = 'nodebbs:webhook:delivery_logs';
const MAX_DELIVERY_LOGS = 100;
const REDIS_LOGS_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 天无新投递自动过期

/** 进程内环形缓冲降级存储（新记录在前） */
const memoryLogs = [];

function isRedisReady(fastify) {
  return Boolean(fastify?.redis && fastify.redis.status === 'ready');
}

function normalizeLogEntry(entry) {
  const channel = String(entry.channel || 'generic');
  return {
    id: String(entry.id || ''),
    channel,
    event: String(entry.event || ''),
    url: maskWebhookUrlForLog(entry.url || '', channel),
    success: Boolean(entry.success),
    isTest: Boolean(entry.isTest),
    attempt: Number(entry.attempt) || 1,
    maxAttempts: Number(entry.maxAttempts) || 1,
    statusCode: typeof entry.statusCode === 'number' ? entry.statusCode : null,
    durationMs: Number.isFinite(Number(entry.durationMs)) ? Math.max(0, Math.round(Number(entry.durationMs))) : 0,
    error: entry.error ? String(entry.error).slice(0, 300) : null,
    responseSnippet: entry.responseSnippet ? String(entry.responseSnippet).slice(0, 500) : '',
    timestamp: entry.timestamp || new Date().toISOString(),
  };
}

function pushMemoryLog(normalized) {
  memoryLogs.unshift(normalized);
  if (memoryLogs.length > MAX_DELIVERY_LOGS) {
    memoryLogs.length = MAX_DELIVERY_LOGS;
  }
}

/**
 * 写入一条 Webhook 投递摘要记录（Redis 优先，异常自动降级内存缓冲，绝不阻断投递）
 */
export async function recordWebhookDelivery(fastify, entry) {
  const normalized = normalizeLogEntry(entry);

  if (isRedisReady(fastify)) {
    try {
      const serialized = JSON.stringify(normalized);
      await fastify.redis
        .multi()
        .lpush(REDIS_LOGS_KEY, serialized)
        .ltrim(REDIS_LOGS_KEY, 0, MAX_DELIVERY_LOGS - 1)
        .expire(REDIS_LOGS_KEY, REDIS_LOGS_TTL_SECONDS)
        .exec();
      return normalized;
    } catch (error) {
      fastify.log?.warn({ err: error }, '[Webhook] 写入 Redis 投递日志失败，已降级到内存缓冲');
    }
  }

  pushMemoryLog(normalized);
  return normalized;
}

/**
 * 查询近期 Webhook 投递记录
 */
export async function getWebhookDeliveryLogs(fastify, { limit = 50 } = {}) {
  const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 50, 1), MAX_DELIVERY_LOGS);

  if (isRedisReady(fastify)) {
    try {
      const rawItems = await fastify.redis.lrange(REDIS_LOGS_KEY, 0, safeLimit - 1);
      const items = [];
      for (const raw of rawItems) {
        try {
          items.push(JSON.parse(raw));
        } catch {
          // 跳过异常记录
        }
      }
      return {
        items,
        storage: 'redis',
        maxItems: MAX_DELIVERY_LOGS,
      };
    } catch (error) {
      fastify.log?.warn({ err: error }, '[Webhook] 读取 Redis 投递日志失败，回退内存缓冲');
    }
  }

  return {
    items: memoryLogs.slice(0, safeLimit),
    storage: 'memory',
    maxItems: MAX_DELIVERY_LOGS,
  };
}

/**
 * 清空近期 Webhook 投递记录
 */
export async function clearWebhookDeliveryLogs(fastify) {
  memoryLogs.length = 0;

  if (isRedisReady(fastify)) {
    try {
      await fastify.redis.del(REDIS_LOGS_KEY);
      return { storage: 'redis' };
    } catch (error) {
      fastify.log?.warn({ err: error }, '[Webhook] 清空 Redis 投递日志失败');
    }
  }

  return { storage: 'memory' };
}
