import { eq, sql } from 'drizzle-orm';
import { posts, topics } from '../db/schema.js';

/**
 * 生成话题/楼层的前端跳转链接（1 楼主楼指向 /topic/:id，其余楼层指向 /topic/:id/:postNumber）
 * @param {number|string|null|undefined} topicId
 * @param {number|null|undefined} postNumber
 * @returns {string|null}
 */
export function getPostHref(topicId, postNumber) {
  if (!topicId) return null;
  return postNumber > 1 ? `/topic/${topicId}/${postNumber}` : `/topic/${topicId}`;
}

/**
 * 在已持有话题级事务咨询锁的事务内，读取该话题当前已分配过的最大楼层号基数。
 * 取 topics.highestPostNumber 与 posts 表实际 MAX(postNumber) 的较大值，
 * 既防硬删末楼复用楼层号，又兜底外部/种子直接插库场景。
 *
 * @param {object} tx - Drizzle 事务实例
 * @param {number} topicId - 话题 ID
 * @param {number} [minBase=0] - 最小下界（发回复传 0，合并话题传 1）
 * @returns {Promise<number>}
 */
export async function getHighestPostNumberBase(tx, topicId, minBase = 0) {
  const [topicRow] = await tx
    .select({ highestPostNumber: topics.highestPostNumber })
    .from(topics)
    .where(eq(topics.id, topicId))
    .limit(1);

  const [{ maxPostNumber }] = await tx
    .select({ maxPostNumber: sql`COALESCE(MAX(${posts.postNumber}), ${minBase})` })
    .from(posts)
    .where(eq(posts.topicId, topicId));

  return Math.max(
    Number(topicRow?.highestPostNumber ?? minBase),
    Number(maxPostNumber),
  );
}
