import db from '#core/db/index.js';
import { postReactions } from '#modules/forum/db/schema.js';
import { and, eq, inArray, sql } from 'drizzle-orm';

/** 允许的精选社区表情反应白名单（保持专业克制的视觉秩序） */
export const ALLOWED_REACTION_EMOJIS = ['👍', '❤️', '🎉', '🚀', '👀', '💡'];
const ALLOWED_SET = new Set(ALLOWED_REACTION_EMOJIS);

/**
 * 批量查询一批帖子的表情反应聚合结果（单次 SQL，无 N+1）
 *
 * @param {number[]} postIds
 * @param {number|null} [currentUserId=null]
 * @returns {Promise<Map<number, Array<{ emoji: string, count: number, reacted: boolean }>>>}
 */
export async function getReactionsByPostIds(postIds, currentUserId = null) {
  const result = new Map();
  if (!Array.isArray(postIds) || postIds.length === 0) return result;

  const rows = await db
    .select({
      postId: postReactions.postId,
      emoji: postReactions.emoji,
      count: sql`count(*)::int`,
      reacted: currentUserId
        ? sql`bool_or(${postReactions.userId} = ${currentUserId})`
        : sql`false`,
    })
    .from(postReactions)
    .where(inArray(postReactions.postId, postIds))
    .groupBy(postReactions.postId, postReactions.emoji);

  for (const r of rows) {
    if (!result.has(r.postId)) result.set(r.postId, []);
    result.get(r.postId).push({
      emoji: r.emoji,
      count: Number(r.count),
      reacted: Boolean(r.reacted),
    });
  }

  // 按白名单顺序排列，保证 UI 位置稳定不跳动
  for (const list of result.values()) {
    list.sort(
      (a, b) => ALLOWED_REACTION_EMOJIS.indexOf(a.emoji) - ALLOWED_REACTION_EMOJIS.indexOf(b.emoji)
    );
  }

  return result;
}

/**
 * 切换（添加或取消）某帖子的指定表情反应
 *
 * @param {number} postId
 * @param {number} userId
 * @param {string} emoji
 * @returns {Promise<{ added: boolean, reactions: Array<{ emoji: string, count: number, reacted: boolean }> }>}
 */
export async function togglePostReaction(postId, userId, emoji) {
  if (!ALLOWED_SET.has(emoji)) {
    throw Object.assign(new Error('不支持该表情反应'), { statusCode: 400 });
  }

  const deleted = await db
    .delete(postReactions)
    .where(
      and(
        eq(postReactions.postId, postId),
        eq(postReactions.userId, userId),
        eq(postReactions.emoji, emoji)
      )
    )
    .returning({ id: postReactions.id });

  let added = false;
  if (deleted.length === 0) {
    await db
      .insert(postReactions)
      .values({ postId, userId, emoji })
      .onConflictDoNothing();
    added = true;
  }

  const map = await getReactionsByPostIds([postId], userId);
  return { added, reactions: map.get(postId) || [] };
}
