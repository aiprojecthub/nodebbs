/**
 * 预签名上传一次性票据存储
 *
 * 用于闭环 /upload/presign -> 客户端直传 -> /upload/confirm：
 * - 绑定 userId、key、category、filename、provider、expectedSize、maxSizeBytes、mimetype
 * - /upload/confirm 先读取校验归属权与 headObject 真实大小，成功落库后再删除票据：
 *   1. 防止未授权请求猜 key 提前撞毁合法用户票据
 *   2. 防止对象存储短暂 5xx / 最终一致性延迟导致无法重试
 *   3. 并发双提交由数据库 (provider, storage_key) 唯一索引原子兜底防重放
 * - 仅使用标准 Redis GET/SETEX/DEL（兼容 Redis 5/6/7 及 Valkey），不可用时降级为进程内 TTL Map
 */

const TICKET_KEY_PREFIX = 'upload:presign:ticket:';
const MAX_MEMORY_TICKETS = 10000;

/** @type {Map<string, { data: object, expiresAt: number }>} */
const memoryTickets = new Map();

function pruneExpiredMemoryTickets() {
  const now = Date.now();
  for (const [k, entry] of memoryTickets.entries()) {
    if (entry.expiresAt <= now) {
      memoryTickets.delete(k);
    }
  }
}

function enforceMemoryTicketLimit() {
  if (memoryTickets.size < MAX_MEMORY_TICKETS) return;
  pruneExpiredMemoryTickets();
  while (memoryTickets.size >= MAX_MEMORY_TICKETS) {
    const oldestKey = memoryTickets.keys().next().value;
    if (oldestKey === undefined) break;
    memoryTickets.delete(oldestKey);
  }
}

/**
 * 保存预签名上传票据
 * @param {import('fastify').FastifyInstance} fastify
 * @param {string} storageKey
 * @param {object} payload
 * @param {number} [ttlSeconds=720]
 */
export async function savePresignTicket(fastify, storageKey, payload, ttlSeconds = 720) {
  const redisKey = `${TICKET_KEY_PREFIX}${storageKey}`;
  const serialized = JSON.stringify(payload);

  if (fastify.redis) {
    try {
      await fastify.redis.setex(redisKey, ttlSeconds, serialized);
      return;
    } catch (error) {
      fastify.log.warn(error, '[存储] Redis 写入预签名票据失败，降级使用内存票据');
    }
  }

  enforceMemoryTicketLimit();
  memoryTickets.set(storageKey, {
    data: payload,
    expiresAt: Date.now() + ttlSeconds * 1000,
  });
}

/**
 * 读取预签名上传票据（不删除，供归属校验与对象存储核验阶段使用，允许瞬时故障重试）
 * @param {import('fastify').FastifyInstance} fastify
 * @param {string} storageKey
 * @returns {Promise<object|null>}
 */
export async function getPresignTicket(fastify, storageKey) {
  const redisKey = `${TICKET_KEY_PREFIX}${storageKey}`;

  if (fastify.redis) {
    try {
      const raw = await fastify.redis.get(redisKey);
      if (raw) {
        return JSON.parse(raw);
      }
    } catch (error) {
      fastify.log.warn(error, '[存储] Redis 读取预签名票据失败，回退检查内存票据');
    }
  }

  const entry = memoryTickets.get(storageKey);
  if (!entry) return null;

  if (entry.expiresAt <= Date.now()) {
    memoryTickets.delete(storageKey);
    return null;
  }
  return entry.data;
}

/**
 * 删除已确认完成（或校验失败已清理对象）的预签名上传票据
 * @param {import('fastify').FastifyInstance} fastify
 * @param {string} storageKey
 */
export async function deletePresignTicket(fastify, storageKey) {
  const redisKey = `${TICKET_KEY_PREFIX}${storageKey}`;
  memoryTickets.delete(storageKey);

  if (fastify.redis) {
    try {
      await fastify.redis.del(redisKey);
    } catch (error) {
      fastify.log.warn(error, '[存储] Redis 删除预签名票据失败');
    }
  }
}
