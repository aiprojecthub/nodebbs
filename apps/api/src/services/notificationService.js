import { and, count, eq, sql } from 'drizzle-orm';
import db from '../db/index.js';
import { notifications } from '../db/schema.js';
import { EVENTS } from '../constants/events.js';

/**
 * 统一站内通知服务（通用底座引擎）
 *
 * 职责：
 * - 通知类型与分类注册表（registerType / registerCategory / listCategories）
 * - 统一单条发送、500 条分块批量发送、基于部分唯一索引的原子幂等去重（ignore / upsert）与撤回（revoke）
 * - 未读计数缓存（Redis + 写操作自动失效）
 * - 服务端驱动的标准展示契约（attachDisplay / formatDisplay），使前端底座零业务硬编码
 * - 异步事件总线广播（EVENTS.NOTIFICATION_CREATED），为多渠道与实时推送提供唯一扩展点
 */

const UNREAD_CACHE_TTL_SECONDS = 60;
const DEFAULT_BATCH_CHUNK_SIZE = 500;
const INVALIDATE_CHUNK_SIZE = 500;
const MAX_CATEGORY_LENGTH = 30;
const MAX_TYPE_LENGTH = 50;
const MAX_TARGET_TYPE_LENGTH = 30;
const MAX_DEDUPE_KEY_LENGTH = 120;
const MAX_ACTION_URL_LENGTH = 500;
const VALID_DEDUPE_MODES = new Set(['none', 'ignore', 'upsert']);

/** @type {Map<string, { key: string, label: string, order: number }>} */
const categoryRegistry = new Map([
  ['interaction', { key: 'interaction', label: '互动', order: 10 }],
  ['social', { key: 'social', label: '私信', order: 20 }],
  ['reward', { key: 'reward', label: '奖励', order: 30 }],
  ['system', { key: 'system', label: '系统', order: 40 }],
]);

/** @type {Map<string, object>} */
const typeRegistry = new Map();

/** 运行时依赖（由 plugins/notification.js 在 Fastify 启动阶段注入） */
const runtime = {
  cache: null,
  eventBus: null,
  log: null,
};

function getUnreadCacheKey(userId) {
  return `notification:unread:${userId}`;
}

/**
 * 绑定 Fastify 运行时基础设施（cache / eventBus / log）
 * 使直接 import notificationService 与使用 fastify.notification 共享同一能力。
 */
function bindRuntime({ cache = null, eventBus = null, log = null } = {}) {
  runtime.cache = cache;
  runtime.eventBus = eventBus;
  runtime.log = log;
}

/**
 * 释放运行时依赖引用（Fastify onClose 时调用）
 */
function unbindRuntime() {
  runtime.cache = null;
  runtime.eventBus = null;
  runtime.log = null;
}

/**
 * 校验并清洗通知跳转链接，仅放行站内相对路径（单 '/' 开头）与 http(s) URL，
 * 拦截 javascript: / data: / 协议相对地址（//evil.com）及控制字符。
 * @param {unknown} raw
 * @returns {string|null}
 */
export function sanitizeActionUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_ACTION_URL_LENGTH) return null;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//')) return null;
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * 统一解析通知去重模式，对非法值立即报错避免静默降级
 * @param {string|null} dedupeKey
 * @param {string|null|undefined} rawMode
 * @returns {'none'|'ignore'|'upsert'}
 */
function resolveDedupeMode(dedupeKey, rawMode) {
  if (rawMode !== undefined && rawMode !== null && !VALID_DEDUPE_MODES.has(rawMode)) {
    throw new Error(`无效的通知去重模式：${rawMode}`);
  }
  if (!dedupeKey) return 'none';
  if (rawMode === undefined || rawMode === null) return 'ignore';
  return rawMode;
}

/**
 * 安全解析 metadata（兼容历史字符串与 jsonb 对象，仅返回纯对象）
 * @param {unknown} raw
 * @returns {object|null}
 */
export function parseNotificationMetadata(raw) {
  if (raw == null) return null;
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed
        : null;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * 注册或更新通知大类元数据
 * @param {string} key
 * @param {{ label: string, order?: number }} def
 */
function registerCategory(key, def) {
  if (!key || !def?.label) return;
  categoryRegistry.set(key, {
    key,
    label: def.label,
    order: typeof def.order === 'number' ? def.order : 100,
  });
}

/**
 * 注册通知类型定义（由底座、扩展或业务模块在初始化时调用）
 * @param {string} type - 唯一通知类型标识
 * @param {object} def
 * @param {string} [def.category='system'] - 所属通知大类
 * @param {string} [def.icon='bell'] - 前端通用语义图标 token
 * @param {string} [def.tone='muted'] - 前端通用语义色 token
 * @param {'user'|'system'|((item: object) => 'user'|'system')} [def.actorMode='user'] - 触发人展示模式
 * @param {(item: object) => ({ text?: string, targetTitle?: string|null, actionUrl?: string|null, actionLabel?: string|null }|null)} [def.format]
 */
function registerType(type, def = {}) {
  if (!type) return;
  const category = def.category || 'system';
  if (!categoryRegistry.has(category)) {
    registerCategory(category, { label: category, order: 100 });
  }
  typeRegistry.set(type, {
    type,
    category,
    icon: def.icon || 'bell',
    tone: def.tone || 'muted',
    actorMode: def.actorMode || 'user',
    format: typeof def.format === 'function' ? def.format : null,
  });
}

/**
 * 列出当前活跃的通知分类（仅返回已被至少一个类型使用的分类，避免未启用扩展出现空分类）
 * @returns {Array<{ key: string, label: string }>}
 */
function listCategories() {
  const usedCategories = new Set();
  for (const def of typeRegistry.values()) {
    usedCategories.add(def.category);
  }
  if (usedCategories.size === 0) {
    usedCategories.add('system');
  }
  return Array.from(usedCategories)
    .map((key) => categoryRegistry.get(key) || { key, label: key, order: 100 })
    .sort((a, b) => a.order - b.order)
    .map(({ key, label }) => ({ key, label }));
}

/**
 * 标准化通知数据（底座不硬编码任何业务目标类型）
 * @param {object} options
 */
function normalizeNotification(options) {
  const {
    userId,
    type,
    category,
    message,
    triggeredByUserId = null,
    targetType = null,
    targetId = null,
    actionUrl = null,
    dedupeKey = null,
    topicId = null,
    postId = null,
    metadata = null,
  } = options || {};

  if (!userId || !type || !message) {
    throw new Error('通知缺少必填字段：userId, type, message');
  }

  const typeDef = typeRegistry.get(type);
  const resolvedCategory = String(category || typeDef?.category || 'system').slice(0, MAX_CATEGORY_LENGTH);
  const resolvedType = String(type).slice(0, MAX_TYPE_LENGTH);
  const resolvedTargetType = targetType ? String(targetType).slice(0, MAX_TARGET_TYPE_LENGTH) : null;
  const resolvedDedupeKey = dedupeKey ? String(dedupeKey).slice(0, MAX_DEDUPE_KEY_LENGTH) : null;
  const parsedMeta = parseNotificationMetadata(metadata);

  return {
    userId,
    category: resolvedCategory,
    type: resolvedType,
    message,
    triggeredByUserId,
    targetType: resolvedTargetType,
    targetId: targetId ?? null,
    actionUrl: sanitizeActionUrl(actionUrl),
    dedupeKey: resolvedDedupeKey,
    metadata: parsedMeta ? { ...parsedMeta } : null,
    isRead: false,
    readAt: null,
    // @deprecated 历史兼容列，仅原样透传，Contract 阶段移除
    topicId: topicId ?? null,
    postId: postId ?? null,
  };
}

/**
 * 批量失效用户未读计数缓存（分批清理避免大批量广播触发 redis.del 参数栈溢出）
 * @param {number|number[]} userIds
 */
async function invalidateUnreadCache(userIds) {
  if (!runtime.cache) return;
  const list = Array.isArray(userIds) ? userIds : [userIds];
  const uniqueIds = [...new Set(list.filter((id) => id != null))];
  if (uniqueIds.length === 0) return;
  for (let i = 0; i < uniqueIds.length; i += INVALIDATE_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + INVALIDATE_CHUNK_SIZE);
    await runtime.cache.invalidate(chunk.map(getUnreadCacheKey));
  }
}

/**
 * 获取用户未读通知数量（带 Redis 缓存，命中部分索引 notifications_user_unread_idx）
 * @param {number} userId
 * @returns {Promise<number>}
 */
async function getUnreadCount(userId) {
  const fetcher = async () => {
    const [{ count: unread }] = await db
      .select({ count: count() })
      .from(notifications)
      .where(
        and(eq(notifications.userId, userId), eq(notifications.isRead, false))
      );
    return Number(unread || 0);
  };

  if (!runtime.cache) {
    return fetcher();
  }

  const value = await runtime.cache.remember(
    getUnreadCacheKey(userId),
    UNREAD_CACHE_TTL_SECONDS,
    fetcher
  );
  return Number(value || 0);
}

/**
 * 异步广播通知创建事件（使用 setImmediate 避免监听器阻塞主写入返回）
 * @param {object[]} records
 */
function emitCreated(records) {
  if (!runtime.eventBus || !Array.isArray(records) || records.length === 0) {
    return;
  }
  const payloads = records
    .filter((r) => r && r.id != null)
    .map((record) => ({
      id: record.id,
      userId: record.userId,
      category: record.category,
      type: record.type,
      targetType: record.targetType,
      targetId: record.targetId,
      triggeredByUserId: record.triggeredByUserId,
      createdAt: record.createdAt,
    }));

  if (payloads.length === 0) return;

  setImmediate(() => {
    for (const payload of payloads) {
      runtime.eventBus?.emit(EVENTS.NOTIFICATION_CREATED, payload);
    }
  });
}

/**
 * 批内按 (userId, dedupeKey) 去重，防止同一批 ON CONFLICT DO UPDATE 重复命中同一行报错
 * @param {object[]} valuesList
 * @param {'first'|'last'} keep
 */
function deduplicateInMemory(valuesList, keep = 'last') {
  const map = new Map();
  for (const row of valuesList) {
    const key = `${row.userId}:${row.dedupeKey}`;
    if (keep === 'first' && map.has(key)) continue;
    map.set(key, row);
  }
  return Array.from(map.values());
}

/**
 * 按策略分块原子写入数据库（依托部分唯一索引 notifications_user_dedupe_idx）
 * 每提交一个分块即执行回调，避免大批量中途失败导致已提交分块漏清缓存或漏发事件。
 * @param {object[]} valuesList
 * @param {'none'|'ignore'|'upsert'} mode
 * @param {number} chunkSize
 * @param {(rows: object[]) => Promise<void>} [onChunkCommitted]
 * @returns {Promise<object[]>}
 */
async function executeChunkedInsert(valuesList, mode, chunkSize, onChunkCommitted) {
  if (valuesList.length === 0) return [];

  const prepared =
    mode === 'ignore'
      ? deduplicateInMemory(valuesList, 'first')
      : mode === 'upsert'
        ? deduplicateInMemory(valuesList, 'last')
        : valuesList;

  const inserted = [];
  for (let i = 0; i < prepared.length; i += chunkSize) {
    const chunk = prepared.slice(i, i + chunkSize);
    let rows;

    if (mode === 'ignore') {
      rows = await db
        .insert(notifications)
        .values(chunk)
        .onConflictDoNothing({
          target: [notifications.userId, notifications.dedupeKey],
          // 注意：Drizzle 的 onConflictDoNothing 使用 where（而非 onConflictDoUpdate 的 targetWhere）匹配部分唯一索引
          where: sql`${notifications.dedupeKey} IS NOT NULL`,
        })
        .returning();
    } else if (mode === 'upsert') {
      rows = await db
        .insert(notifications)
        .values(chunk)
        .onConflictDoUpdate({
          target: [notifications.userId, notifications.dedupeKey],
          targetWhere: sql`${notifications.dedupeKey} IS NOT NULL`,
          set: {
            category: sql`excluded.category`,
            type: sql`excluded.type`,
            message: sql`excluded.message`,
            triggeredByUserId: sql`excluded.triggered_by_user_id`,
            targetType: sql`excluded.target_type`,
            targetId: sql`excluded.target_id`,
            actionUrl: sql`excluded.action_url`,
            metadata: sql`excluded.metadata`,
            topicId: sql`excluded.topic_id`,
            postId: sql`excluded.post_id`,
            isRead: false,
            readAt: null,
            createdAt: sql`now()`,
            updatedAt: sql`now()`,
          },
        })
        .returning();
    } else {
      rows = await db.insert(notifications).values(chunk).returning();
    }

    if (rows && rows.length > 0) {
      inserted.push(...rows);
      if (onChunkCommitted) {
        await onChunkCommitted(rows);
      }
    }
  }

  return inserted;
}

/**
 * 发送单条通知（支持基于部分唯一索引的原子 ignore / upsert 去重）
 * 传入 dedupeKey 且未显式指定 dedupeMode 时默认按 'ignore' 处理，避免误触唯一索引报错。
 * @param {object} options
 * @param {'none'|'ignore'|'upsert'} [options.dedupeMode]
 * @returns {Promise<object|null>}
 */
async function send(options) {
  const values = normalizeNotification(options);
  const mode = resolveDedupeMode(values.dedupeKey, options?.dedupeMode);

  const rows = await executeChunkedInsert([values], mode, 1);
  if (rows.length === 0) {
    return null;
  }

  await invalidateUnreadCache(values.userId);
  emitCreated(rows);
  return rows[0];
}

/**
 * 批量发送通知（按去重模式分组 + 500 条分块原子写入，彻底避免 N+1）
 * @param {object[]} notificationList
 * @param {{ chunkSize?: number }} [opts]
 * @returns {Promise<object[]>}
 */
async function sendBatch(notificationList, opts = {}) {
  if (!notificationList || notificationList.length === 0) {
    return [];
  }

  const chunkSize =
    opts.chunkSize && opts.chunkSize > 0
      ? opts.chunkSize
      : DEFAULT_BATCH_CHUNK_SIZE;

  const groups = {
    none: [],
    ignore: [],
    upsert: [],
  };

  for (const item of notificationList) {
    const values = normalizeNotification(item);
    const mode = resolveDedupeMode(values.dedupeKey, item?.dedupeMode);
    groups[mode].push(values);
  }

  const results = [];
  const handleChunkCommitted = async (rows) => {
    await invalidateUnreadCache(rows.map((r) => r.userId));
    emitCreated(rows);
  };

  for (const mode of ['none', 'ignore', 'upsert']) {
    if (groups[mode].length === 0) continue;
    const rows = await executeChunkedInsert(
      groups[mode],
      mode,
      chunkSize,
      handleChunkCommitted
    );
    results.push(...rows);
  }

  return results;
}

/**
 * 按 dedupeKey 撤回通知（例如取消点赞时撤回未读通知；建议尽量传入 userId 以命中 (user_id, dedupe_key) 复合索引）
 * @param {{ userId?: number, dedupeKey: string, unreadOnly?: boolean }} options
 * @returns {Promise<number>} 撤回的记录数
 */
async function revoke({ userId, dedupeKey, unreadOnly = true } = {}) {
  if (!dedupeKey) return 0;

  const conditions = [eq(notifications.dedupeKey, dedupeKey)];
  if (userId != null) {
    conditions.push(eq(notifications.userId, userId));
  }
  if (unreadOnly) {
    conditions.push(eq(notifications.isRead, false));
  }

  const deleted = await db
    .delete(notifications)
    .where(and(...conditions))
    .returning({ userId: notifications.userId, isRead: notifications.isRead });

  const unreadUserIds = deleted
    .filter((r) => !r.isRead)
    .map((r) => r.userId);
  if (unreadUserIds.length > 0) {
    await invalidateUnreadCache(unreadUserIds);
  }

  return deleted.length;
}

/**
 * 将单条通知对象格式化为前端通用展示契约 `display`
 * （底座零业务硬编码的核心：业务/扩展通过 registerType 提供 format）
 * @param {object} item
 * @returns {object}
 */
function formatDisplay(item) {
  const meta = parseNotificationMetadata(item.metadata);
  item.metadata = meta;

  const typeDef = typeRegistry.get(item.type);
  const category = item.category || typeDef?.category || 'system';

  let custom = null;
  if (typeDef?.format) {
    try {
      custom = typeDef.format(item) || null;
    } catch (error) {
      runtime.log?.error(
        error,
        `[通知] formatDisplay 执行失败 (type=${item.type}, id=${item.id})`
      );
    }
  }

  const rawActorMode =
    typeof typeDef?.actorMode === 'function'
      ? typeDef.actorMode(item)
      : typeDef?.actorMode;

  let actor = null;
  const explicitlySuppressedActor =
    custom != null &&
    Object.prototype.hasOwnProperty.call(custom, 'actor') &&
    custom.actor === null;

  if (rawActorMode !== 'system' && !explicitlySuppressedActor) {
    if (custom?.actor && custom.actor.name) {
      actor = {
        name: custom.actor.name,
        avatar: custom.actor.avatar || null,
        href: sanitizeActionUrl(custom.actor.href),
      };
    } else if (
      item.triggeredByUserId &&
      (item.triggeredByName || item.triggeredByUsername)
    ) {
      actor = {
        name: item.triggeredByName || item.triggeredByUsername,
        avatar: item.triggeredByAvatar || null,
        href: item.triggeredByUsername ? `/users/${item.triggeredByUsername}` : null,
      };
    }
  }

  const actorMode = actor ? 'user' : 'system';

  return {
    category,
    icon: custom?.icon || typeDef?.icon || 'bell',
    tone: custom?.tone || typeDef?.tone || 'muted',
    actorMode,
    actor,
    text: custom?.text || item.message || '发送了一条通知',
    targetTitle: custom?.targetTitle ?? null,
    actionUrl: sanitizeActionUrl(custom?.actionUrl ?? item.actionUrl ?? meta?.link ?? null),
    actionLabel: custom?.actionLabel ?? null,
  };
}

/**
 * 批量为通知列表补充 display 契约（并在清理内部临时字段前完成格式化）
 * @param {object[]} items
 */
function attachDisplay(items) {
  if (!Array.isArray(items) || items.length === 0) return items;
  for (const item of items) {
    item.display = formatDisplay(item);
    if ('enriched' in item) {
      delete item.enriched;
    }
  }
  return items;
}

export const notificationService = {
  bindRuntime,
  unbindRuntime,
  registerCategory,
  registerType,
  listCategories,
  send,
  sendBatch,
  revoke,
  getUnreadCount,
  invalidateUnreadCache,
  formatDisplay,
  attachDisplay,
  parseMetadata: parseNotificationMetadata,
  sanitizeActionUrl,
};

export default notificationService;
