import db from '#core/db/index.js';
import { postRevisions, posts, topics } from '#modules/forum/db/schema.js';
import { users } from '#core/db/schema.js';
import { desc, eq, sql } from 'drizzle-orm';

/**
 * 在指定事务或默认连接内，为帖子写入下一版本号的修订快照（对 posts 行加 FOR UPDATE 锁序列化并发版本递增）。
 */
async function insertRevisionInTx(tx, {
  postId,
  topicId,
  editorId,
  previousTitle = null,
  newTitle = null,
  previousContent,
  newContent,
  reason = null,
}) {
  // 对目标帖子行加行锁，防止并发编辑计算到相同 version 触发唯一约束冲突
  await tx
    .select({ id: posts.id })
    .from(posts)
    .where(eq(posts.id, postId))
    .for('update');

  const [{ maxVer }] = await tx
    .select({ maxVer: sql`COALESCE(MAX(${postRevisions.version}), 0)` })
    .from(postRevisions)
    .where(eq(postRevisions.postId, postId));

  const version = Number(maxVer) + 1;

  const [rev] = await tx
    .insert(postRevisions)
    .values({
      postId,
      topicId,
      editorId,
      version,
      previousTitle,
      newTitle,
      previousContent: previousContent ?? '',
      newContent: newContent ?? '',
      reason: reason ? String(reason).slice(0, 255) : null,
    })
    .returning();

  return rev;
}

/**
 * 记录一次帖子/主题编辑快照（用于 Diff 对比与版本回滚）。
 *
 * @param {object} params
 * @param {number} params.postId
 * @param {number} params.topicId
 * @param {number|null} params.editorId
 * @param {string|null} [params.previousTitle]
 * @param {string|null} [params.newTitle]
 * @param {string} params.previousContent
 * @param {string} params.newContent
 * @param {string|null} [params.reason]
 */
export async function recordPostRevision(params) {
  const { previousContent, newContent, previousTitle = null, newTitle = null } = params;

  // 内容与标题均未实质变更时不记录冗余版本
  if (previousContent === newContent && previousTitle === newTitle) {
    return null;
  }

  return db.transaction((tx) => insertRevisionInTx(tx, params));
}

/**
 * 查询某帖子的全部编辑历史（按版本号降序）
 *
 * @param {number} postId
 * @param {number} [limit=50]
 */
export async function listPostRevisions(postId, limit = 50) {
  const rows = await db
    .select({
      id: postRevisions.id,
      postId: postRevisions.postId,
      topicId: postRevisions.topicId,
      version: postRevisions.version,
      previousTitle: postRevisions.previousTitle,
      newTitle: postRevisions.newTitle,
      previousContent: postRevisions.previousContent,
      newContent: postRevisions.newContent,
      reason: postRevisions.reason,
      createdAt: postRevisions.createdAt,
      editorId: postRevisions.editorId,
      editorUsername: users.username,
      editorName: users.name,
      editorAvatar: users.avatar,
    })
    .from(postRevisions)
    .leftJoin(users, eq(postRevisions.editorId, users.id))
    .where(eq(postRevisions.postId, postId))
    .orderBy(desc(postRevisions.version))
    .limit(Math.min(100, Math.max(1, limit)));

  return rows;
}

/**
 * 将帖子原子回滚到指定历史版本的 previousContent（事务内加锁记录快照、更新帖子及首帖标题/审核状态）
 *
 * @param {number} postId
 * @param {number} revisionId
 * @param {number} operatorId
 * @param {{ nextApprovalStatus?: string|null }} [options]
 */
export async function restorePostRevision(postId, revisionId, operatorId, { nextApprovalStatus = null } = {}) {
  return db.transaction(async (tx) => {
    const [rev] = await tx
      .select()
      .from(postRevisions)
      .where(eq(postRevisions.id, revisionId))
      .limit(1);

    if (!rev || rev.postId !== postId) {
      throw Object.assign(new Error('历史版本不存在'), { statusCode: 404 });
    }

    const [post] = await tx
      .select()
      .from(posts)
      .where(eq(posts.id, postId))
      .for('update');

    if (!post || post.isDeleted) {
      throw Object.assign(new Error('帖子不存在'), { statusCode: 404 });
    }

    const [topic] = await tx
      .select({ id: topics.id, title: topics.title })
      .from(topics)
      .where(eq(topics.id, post.topicId))
      .limit(1);

    const restoredContent = rev.previousContent;
    const restoredTitle = post.postNumber === 1 && rev.previousTitle ? rev.previousTitle : null;

    if (post.content !== restoredContent || (restoredTitle && topic && topic.title !== restoredTitle)) {
      await insertRevisionInTx(tx, {
        postId,
        topicId: post.topicId,
        editorId: operatorId,
        previousTitle: post.postNumber === 1 ? topic?.title ?? null : null,
        newTitle: restoredTitle ?? (post.postNumber === 1 ? topic?.title ?? null : null),
        previousContent: post.content,
        newContent: restoredContent,
        reason: `回滚至版本 v${rev.version} 之前`,
      });
    }

    const [updatedPost] = await tx
      .update(posts)
      .set({
        content: restoredContent,
        rawContent: restoredContent,
        editedAt: new Date(),
        editCount: sql`${posts.editCount} + 1`,
        ...(nextApprovalStatus ? { approvalStatus: nextApprovalStatus } : {}),
      })
      .where(eq(posts.id, postId))
      .returning();

    if (topic && (restoredTitle || (post.postNumber === 1 && nextApprovalStatus))) {
      await tx
        .update(topics)
        .set({
          ...(restoredTitle ? { title: restoredTitle } : {}),
          ...(post.postNumber === 1 && nextApprovalStatus ? { approvalStatus: nextApprovalStatus } : {}),
        })
        .where(eq(topics.id, topic.id));
    }

    return { post: updatedPost, restoredTitle };
  });
}
