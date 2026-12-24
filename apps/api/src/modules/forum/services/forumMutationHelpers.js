/**
 * 论坛模块共享的事务内写操作、计数重算、审核取消与实时存活状态批量探测工具。
 *
 * 供 topics/index.js、posts/index.js、coreIntegrations.js、moderationAdapters.js 复用，
 * 保证软删/批量删/举报处置/恢复在标签计数、话题回复数、最新回复与待审项清理上行为完全一致。
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import db from '#core/db/index.js';
import { createServiceError } from '#core/utils/http-helpers.js';
import { posts, tags, topics, topicTags } from '../db/schema.js';
import { getPostHref } from '../utils/postHelpers.js';

/**
 * 事务内批量扣减「已过审且尚未软删」话题关联的标签 topicCount（按 tagId 聚合，防下溢为负）。
 * 调用方应仅传入满足 `!isDeleted && approvalStatus === 'approved'` 的 topicIds。
 * @param {object} tx
 * @param {number|number[]} topicIds
 */
export async function decrementTopicTagCountsIfApprovedInTx(tx, topicIds) {
  const ids = Array.isArray(topicIds) ? topicIds : [topicIds];
  if (ids.length === 0) return;

  const relatedTags = await tx
    .select({ tagId: topicTags.tagId })
    .from(topicTags)
    .where(inArray(topicTags.topicId, ids));

  if (relatedTags.length === 0) return;

  const tagCountMap = new Map();
  for (const row of relatedTags) {
    tagCountMap.set(row.tagId, (tagCountMap.get(row.tagId) || 0) + 1);
  }

  for (const [tagId, delta] of tagCountMap.entries()) {
    await tx
      .update(tags)
      .set({ topicCount: sql`GREATEST(${tags.topicCount} - ${delta}, 0)` })
      .where(eq(tags.id, tagId));
  }
}

/**
 * 事务内逻辑删除单个话题：防重复扣减，且仅对 approvalStatus === 'approved' 的话题扣减标签计数。
 * @param {object} tx
 * @param {number} topicId
 * @returns {Promise<{ deleted: boolean, approvalStatus: string|null }>}
 */
export async function softDeleteTopicInTx(tx, topicId) {
  const updated = await tx
    .update(topics)
    .set({ isDeleted: true })
    .where(and(eq(topics.id, topicId), eq(topics.isDeleted, false)))
    .returning({ id: topics.id, approvalStatus: topics.approvalStatus });

  if (updated.length === 0) {
    return { deleted: false, approvalStatus: null };
  }

  if (updated[0].approvalStatus === 'approved') {
    await decrementTopicTagCountsIfApprovedInTx(tx, [topicId]);
  }

  return { deleted: true, approvalStatus: updated[0].approvalStatus };
}

/**
 * 取消话题及其下属回复的全部待审队列项（彻底删除时应传入删除前预查的 preQueriedChildPostIds）。
 */
export async function cancelTopicAndChildPostsModeration(
  fastify,
  topicIds,
  {
    topicReason = '话题已删除',
    postReason = '所属话题已删除',
    preQueriedChildPostIds = null,
  } = {}
) {
  if (!fastify?.moderation) return;
  const ids = (Array.isArray(topicIds) ? topicIds : [topicIds]).filter(Boolean);
  if (ids.length === 0) return;

  const childPostIds = Array.isArray(preQueriedChildPostIds)
    ? preQueriedChildPostIds
    : (await db.select({ id: posts.id }).from(posts).where(inArray(posts.topicId, ids))).map(
        (p) => p.id
      );

  await fastify.moderation
    .cancelPendingBatch({ targetType: 'topic', targetIds: ids, reason: topicReason })
    .catch(() => {});

  if (childPostIds.length > 0) {
    await fastify.moderation
      .cancelPendingBatch({ targetType: 'post', targetIds: childPostIds, reason: postReason })
      .catch(() => {});
  }
}

/**
 * 事务内重算删除回复后的话题公开统计：
 * - 加 pg_advisory_xact_lock(7001, topicId) 防止与新增/审批并发错乱
 * - postCount 按已过审被删条数扣减，下限为 1（保留主帖）
 * - lastPostAt / lastPostUserId 仅从 isDeleted=false 且 approvalStatus='approved' 的回复重算
 * - 若被删回复包含已采纳最佳答案，一并清空 acceptedPostId / solvedAt
 */
export async function recalcTopicPostCountersAfterDeleteInTx(
  tx,
  { topicId, decrementCount = 0, clearedAcceptedPostIds = [] }
) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(7001, ${topicId}::int)`);

  if (Array.isArray(clearedAcceptedPostIds) && clearedAcceptedPostIds.length > 0) {
    await tx
      .update(topics)
      .set({ acceptedPostId: null, solvedAt: null })
      .where(and(eq(topics.id, topicId), inArray(topics.acceptedPostId, clearedAcceptedPostIds)));
  }

  const [latestPost] = await tx
    .select({ createdAt: posts.createdAt, userId: posts.userId })
    .from(posts)
    .where(
      and(
        eq(posts.topicId, topicId),
        eq(posts.isDeleted, false),
        eq(posts.approvalStatus, 'approved')
      )
    )
    .orderBy(desc(posts.postNumber))
    .limit(1);

  await tx
    .update(topics)
    .set({
      ...(decrementCount > 0
        ? { postCount: sql`GREATEST(${topics.postCount} - ${decrementCount}, 1)` }
        : {}),
      ...(latestPost
        ? { lastPostAt: latestPost.createdAt, lastPostUserId: latestPost.userId }
        : {}),
      updatedAt: sql`${topics.updatedAt}`,
    })
    .where(eq(topics.id, topicId));
}

/**
 * 事务内逻辑删除单条回复（加行锁防并发重复扣减，拒绝主帖 postNumber=1）。
 * @returns {Promise<{ deleted: boolean, post: object|null }>}
 */
export async function softDeletePostInTx(tx, { postId, deletedBy }) {
  const [lockedPost] = await tx
    .select({
      id: posts.id,
      topicId: posts.topicId,
      postNumber: posts.postNumber,
      isDeleted: posts.isDeleted,
      approvalStatus: posts.approvalStatus,
    })
    .from(posts)
    .where(eq(posts.id, postId))
    .for('update')
    .limit(1);

  if (!lockedPost || lockedPost.isDeleted) {
    return { deleted: false, post: lockedPost || null };
  }

  if (lockedPost.postNumber === 1) {
    throw createServiceError(400, '不能通过删除回复来删除主题首帖，请直接处置对应话题');
  }

  await tx
    .update(posts)
    .set({
      isDeleted: true,
      deletedAt: new Date(),
      deletedBy,
    })
    .where(eq(posts.id, postId));

  await recalcTopicPostCountersAfterDeleteInTx(tx, {
    topicId: lockedPost.topicId,
    decrementCount: lockedPost.approvalStatus === 'approved' ? 1 : 0,
    clearedAcceptedPostIds: [postId],
  });

  return { deleted: true, post: lockedPost };
}

/**
 * 批量探测话题实时状态（举报与审核共用，缺失/硬删 ID 显式返回 isDeleted: true）。
 * @param {number[]} targetIds
 * @returns {Promise<Map<number, object>>}
 */
export async function batchGetTopicLiveStatus(targetIds) {
  const map = new Map();
  if (!targetIds || targetIds.length === 0) return map;

  const rows = await db
    .select({
      id: topics.id,
      isDeleted: topics.isDeleted,
      isClosed: topics.isClosed,
      approvalStatus: topics.approvalStatus,
    })
    .from(topics)
    .where(inArray(topics.id, targetIds));

  for (const row of rows) {
    if (row.isDeleted) {
      map.set(row.id, {
        exists: false,
        isDeleted: true,
        isClosed: Boolean(row.isClosed),
        approvalStatus: row.approvalStatus,
        statusLabel: '已删除',
        label: '话题已删除',
        variant: 'destructive',
        href: null,
      });
    } else if (row.isClosed) {
      map.set(row.id, {
        exists: true,
        isDeleted: false,
        isClosed: true,
        approvalStatus: row.approvalStatus,
        statusLabel: '已锁定',
        label: '已关闭',
        variant: 'warning',
        href: `/topic/${row.id}`,
      });
    } else {
      map.set(row.id, {
        exists: true,
        isDeleted: false,
        isClosed: false,
        approvalStatus: row.approvalStatus,
        statusLabel: null,
        label: '正常',
        variant: 'default',
        href: `/topic/${row.id}`,
      });
    }
  }

  for (const id of targetIds) {
    if (!map.has(id)) {
      map.set(id, {
        exists: false,
        isDeleted: true,
        isClosed: false,
        statusLabel: '已删除',
        label: '话题不存在',
        variant: 'destructive',
        href: null,
      });
    }
  }

  return map;
}

/**
 * 批量探测回复实时状态（举报与审核共用，缺失/硬删 ID 显式返回 isDeleted: true）。
 * @param {number[]} targetIds
 * @returns {Promise<Map<number, object>>}
 */
export async function batchGetPostLiveStatus(targetIds) {
  const map = new Map();
  if (!targetIds || targetIds.length === 0) return map;

  const rows = await db
    .select({
      id: posts.id,
      topicId: posts.topicId,
      postNumber: posts.postNumber,
      isDeleted: posts.isDeleted,
      approvalStatus: posts.approvalStatus,
    })
    .from(posts)
    .where(inArray(posts.id, targetIds));

  for (const row of rows) {
    if (row.isDeleted) {
      map.set(row.id, {
        exists: false,
        isDeleted: true,
        approvalStatus: row.approvalStatus,
        statusLabel: '已删除',
        label: '回复已删除',
        variant: 'destructive',
        href: null,
      });
    } else {
      map.set(row.id, {
        exists: true,
        isDeleted: false,
        approvalStatus: row.approvalStatus,
        statusLabel: null,
        label: '正常',
        variant: 'default',
        href: getPostHref(row.topicId, row.postNumber),
      });
    }
  }

  for (const id of targetIds) {
    if (!map.has(id)) {
      map.set(id, {
        exists: false,
        isDeleted: true,
        statusLabel: '已删除',
        label: '回复不存在',
        variant: 'destructive',
        href: null,
      });
    }
  }

  return map;
}

/**
 * 话题切换版块时，同步更新该话题（可选）及其下属所有待审回复的审核分权作用域 scopeKey。
 * @param {object} fastify
 * @param {{ topicId: number, categoryId: number, includeTopic?: boolean }} params
 */
export async function syncTopicModerationScope(
  fastify,
  { topicId, categoryId, includeTopic = true }
) {
  if (!fastify.moderation || !topicId || !categoryId) return;
  const nextScopeKey = `category:${categoryId}`;

  if (includeTopic) {
    await fastify.moderation
      .updatePendingItem({
        targetType: 'topic',
        targetId: topicId,
        scopeKey: nextScopeKey,
      })
      .catch((err) => fastify.log.warn(err, '[内容审核] 同步待审话题 scopeKey 失败'));
  }

  const childPostIds = (
    await db.select({ id: posts.id }).from(posts).where(eq(posts.topicId, topicId))
  ).map((p) => p.id);

  if (childPostIds.length > 0) {
    await fastify.moderation
      .updatePendingScopeBatch({
        targetType: 'post',
        targetIds: childPostIds,
        scopeKey: nextScopeKey,
      })
      .catch((err) => fastify.log.warn(err, '[内容审核] 批量同步待审回复 scopeKey 失败'));
  }
}
