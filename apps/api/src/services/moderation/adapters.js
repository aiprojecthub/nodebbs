/**
 * 底座内置审核适配器（通用字段暂存工厂与用户资料适配器）。
 * 业务模块（如 forum）与扩展（如 rewards）自行通过 fastify.moderation.register() 注入适配器。
 */
import { and, eq, inArray, ne } from 'drizzle-orm';
import db from '../../db/index.js';
import { files, moderationItems, users } from '../../db/schema.js';
import { isUserEffectivelyBanned } from '../user/index.js';
import { truncateText } from '../../utils/normalization.js';
import {
  MAX_SNAPSHOT_CONTENT_LENGTH,
  MAX_SNAPSHOT_EXCERPT_LENGTH,
  MODERATION_ITEM_MODES,
  MODERATION_MODES,
  MODERATION_STATUSES,
  normalizeSnapshot,
} from './constants.js';

/**
 * 通用字段暂存适配器工厂（kind = 'stage'）。
 *
 * 待审期间线上字段保持旧值，新值暂存于 moderation_items.payload；
 * 审核通过时在事务内通过 applyValue 写回业务行，驳回时丢弃新值并触发可选 onCleanup。
 */
export function createFieldAdapter({
  type,
  label,
  field,
  applyValue,
  describe,
  onApproved,
  onRejected,
  onCancelled,
  onCleanup,
  batchGetLiveStatus,
  oplogTarget,
  diffKind = 'text',
  badgeVariant = 'secondary',
  defaultMode = MODERATION_MODES.OFF,
  globalFallbackPermission = null,
}) {
  const apply = async (dbx, targetId, payload, item) => {
    await applyValue(dbx, targetId, payload?.value ?? null, item);
  };

  return {
    type,
    label,
    kind: MODERATION_ITEM_MODES.STAGE,
    field,
    diffKind,
    badgeVariant,
    defaultMode,
    supportsCategoryScope: false,
    globalFallbackPermission,

    apply,

    async settle(dbx, item, action) {
      if (action === 'approve') {
        await apply(dbx, item.targetId, item.payload, item);
      }
    },

    describe(item) {
      if (describe) {
        return normalizeSnapshot(describe(item));
      }
      const s = item.snapshot || {};
      // 若 snapshot 已是新声明式结构（含 diff / media / excerpt），直接归一化保留
      if (s.diff || s.media || Array.isArray(s.meta)) {
        return normalizeSnapshot(s);
      }
      // 兼容存量旧格式快照（{ field, old, new, username, href, meta }）
      const newVal = s.new ?? item.payload?.value ?? null;
      const oldVal = s.old ?? null;
      const meta = [];
      if (s.username) {
        meta.push({ label: '用户', value: `@${s.username}` });
      }
      return normalizeSnapshot({
        title: s.title || null,
        excerpt: typeof newVal === 'string' && diffKind !== 'image'
          ? truncateText(newVal, MAX_SNAPSHOT_EXCERPT_LENGTH)
          : null,
        content: typeof newVal === 'string' && diffKind !== 'image'
          ? truncateText(newVal, MAX_SNAPSHOT_CONTENT_LENGTH)
          : null,
        href: s.href ?? (s.username ? `/users/${s.username}` : null),
        hrefLabel: s.hrefLabel ?? (s.username ? '查看用户主页' : null),
        diff: {
          kind: diffKind,
          before: oldVal,
          after: newVal,
        },
        media:
          diffKind === 'image' && newVal
            ? [{ type: 'image', url: newVal, label: '待审图片' }]
            : null,
        meta,
      });
    },

    ...(onApproved ? { onApproved } : {}),
    ...(onRejected ? { onRejected } : {}),
    ...(onCancelled ? { onCancelled } : {}),
    ...(onCleanup ? { onCleanup } : {}),
    ...(batchGetLiveStatus ? { batchGetLiveStatus } : {}),
    ...(oplogTarget ? { oplogTarget } : {}),
  };
}

/**
 * 批量探测用户实时状态（供用户资料类审核适配器复用）
 */
async function batchGetUserLiveStatus(userIds) {
  const map = new Map();
  if (!userIds || userIds.length === 0) return map;

  const rows = await db
    .select({
      id: users.id,
      isDeleted: users.isDeleted,
      isBanned: users.isBanned,
      bannedUntil: users.bannedUntil,
    })
    .from(users)
    .where(inArray(users.id, userIds));

  for (const row of rows) {
    if (row.isDeleted) {
      map.set(row.id, { exists: false, isDeleted: true, label: '用户已注销', variant: 'destructive' });
    } else if (isUserEffectivelyBanned(row)) {
      map.set(row.id, { exists: true, isBanned: true, label: '用户已封禁', variant: 'warning' });
    } else {
      map.set(row.id, { exists: true, isDeleted: false, isBanned: false, label: '正常', variant: 'default' });
    }
  }

  for (const id of userIds) {
    if (!map.has(id)) {
      map.set(id, { exists: false, isDeleted: true, label: '用户不存在', variant: 'destructive' });
    }
  }

  return map;
}

/**
 * 安全清理被驳回/被覆盖/被取消的暂存头像文件（仅清理本站托管且未被当前线上头像引用的文件）
 */
async function cleanupStagedAvatarFile(fastify, item) {
  const stagedUrl = item?.payload?.value;
  if (!stagedUrl || typeof stagedUrl !== 'string' || !fastify?.storage) return;

  try {
    // 1. 确认线上头像当前未引用该 URL
    const [u] = await db
      .select({ avatar: users.avatar })
      .from(users)
      .where(eq(users.id, item.targetId))
      .limit(1);
    if (u?.avatar === stagedUrl) return;

    // 2. 确认没有其他活跃待审项引用该 URL
    const [otherPending] = await db
      .select({ id: moderationItems.id })
      .from(moderationItems)
      .where(
        and(
          eq(moderationItems.targetType, 'user_avatar'),
          eq(moderationItems.targetId, item.targetId),
          eq(moderationItems.status, MODERATION_STATUSES.PENDING),
          ne(moderationItems.id, item.id)
        )
      )
      .limit(1);
    if (otherPending) return;

    // 3. 在 files 表定位归属于该用户的 avatars 文件记录，避免误删外链或他人文件
    const [fileRecord] = await db
      .select({
        id: files.id,
        storageKey: files.storageKey,
        category: files.category,
        filename: files.filename,
        provider: files.provider,
      })
      .from(files)
      .where(
        and(
          eq(files.url, stagedUrl),
          eq(files.userId, item.targetId),
          eq(files.category, 'avatars')
        )
      )
      .limit(1);

    if (!fileRecord) return;

    const storageKey = fileRecord.storageKey || `${fileRecord.category}/${fileRecord.filename}`;
    await fastify.storage.delete(storageKey, fileRecord.provider || undefined).catch((err) => {
      fastify.log.warn(err, `[内容审核] 删除孤儿暂存头像对象失败: ${storageKey}`);
    });
    await db.delete(files).where(eq(files.id, fileRecord.id));
  } catch (err) {
    fastify.log.warn(err, `[内容审核] 清理孤儿暂存头像失败 (item#${item?.id})`);
  }
}

/**
 * 密码注册与 OAuth 注册共用的初始自定义昵称入队工具（消除两处重复快照构造）
 */
export async function stageInitialUserName({
  moderation,
  userId,
  username,
  fallbackName,
  trimmedName,
  evalResult,
  sourceLabel = '注册昵称',
}) {
  return moderation.stageChange({
    targetType: 'user_name',
    targetId: userId,
    operation: 'create',
    field: 'name',
    value: trimmedName,
    oldValue: fallbackName,
    submittedBy: userId,
    triggerSource: evalResult?.triggerSource || 'manual',
    riskSignals: evalResult?.riskSignals || null,
    snapshot: {
      title: `${username} ${sourceLabel}`,
      excerpt: trimmedName,
      content: trimmedName,
      href: `/users/${username}`,
      hrefLabel: '查看用户主页',
      diff: { kind: 'text', before: fallbackName, after: trimmedName },
      meta: [{ label: '用户', value: `@${username}` }],
    },
  });
}

export function createUserNameAdapter(fastify) {
  return createFieldAdapter({
    type: 'user_name',
    label: '用户昵称',
    field: 'name',
    diffKind: 'text',
    globalFallbackPermission: 'dashboard.users',
    applyValue: async (dbx, userId, value) => {
      await dbx.update(users).set({ name: value }).where(eq(users.id, userId));
    },
    onApproved: async (item) => {
      if (fastify?.clearUserCache && item?.targetId) {
        await fastify.clearUserCache(item.targetId);
      }
    },
    batchGetLiveStatus: batchGetUserLiveStatus,
    oplogTarget: (item) => ({ targetType: 'user', targetId: item.targetId, targetLabel: '昵称审核' }),
  });
}

export function createUserBioAdapter(fastify) {
  return createFieldAdapter({
    type: 'user_bio',
    label: '用户简介',
    field: 'bio',
    diffKind: 'text',
    globalFallbackPermission: 'dashboard.users',
    applyValue: async (dbx, userId, value) => {
      await dbx.update(users).set({ bio: value }).where(eq(users.id, userId));
    },
    onApproved: async (item) => {
      if (fastify?.clearUserCache && item?.targetId) {
        await fastify.clearUserCache(item.targetId);
      }
    },
    batchGetLiveStatus: batchGetUserLiveStatus,
    oplogTarget: (item) => ({ targetType: 'user', targetId: item.targetId, targetLabel: '简介审核' }),
  });
}

export function createUserAvatarAdapter(fastify) {
  return createFieldAdapter({
    type: 'user_avatar',
    label: '用户头像',
    field: 'avatar',
    diffKind: 'image',
    globalFallbackPermission: 'dashboard.users',
    applyValue: async (dbx, userId, value) => {
      await dbx.update(users).set({ avatar: value }).where(eq(users.id, userId));
    },
    onApproved: async (item) => {
      if (fastify?.clearUserCache && item?.targetId) {
        await fastify.clearUserCache(item.targetId);
      }
    },
    onCleanup: async (item) => {
      await cleanupStagedAvatarFile(fastify, item);
    },
    batchGetLiveStatus: batchGetUserLiveStatus,
    oplogTarget: (item) => ({ targetType: 'user', targetId: item.targetId, targetLabel: '头像审核' }),
  });
}
