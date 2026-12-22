import db from '#core/db/index.js';
import { postRevisions, posts, topics } from '#modules/forum/db/schema.js';
import { users } from '#core/db/schema.js';
import { and, count, desc, eq, gt, inArray, sql } from 'drizzle-orm';

/** 单帖最多保留的编辑历史条数（超出后自动裁剪最旧快照，控制库容） */
export const MAX_REVISIONS_PER_POST = 5;

/**
 * 裁剪单帖超出上限的最旧编辑历史（兼容事务 tx 与默认连接 db）
 *
 * @param {object} executor - Drizzle tx 或 db 实例
 * @param {number} postId
 * @param {number} [maxPerPost=MAX_REVISIONS_PER_POST]
 * @returns {Promise<number>} 删除条数
 */
async function prunePostRevisions(executor, postId, maxPerPost = MAX_REVISIONS_PER_POST) {
  const obsoleteRows = await executor
    .select({ id: postRevisions.id })
    .from(postRevisions)
    .where(eq(postRevisions.postId, postId))
    .orderBy(desc(postRevisions.version), desc(postRevisions.id))
    .offset(maxPerPost);

  if (obsoleteRows.length === 0) {
    return 0;
  }

  const res = await executor
    .delete(postRevisions)
    .where(inArray(postRevisions.id, obsoleteRows.map((r) => r.id)));

  return res.rowCount ?? obsoleteRows.length;
}

/**
 * 在指定事务或默认连接内，为帖子写入下一版本号的修订快照（对 posts 行加 FOR UPDATE 锁序列化并发版本递增），
 * 并自动裁剪超出 MAX_REVISIONS_PER_POST 的最旧记录。
 */
export async function insertRevisionInTx(tx, {
  postId,
  topicId,
  editorId,
  previousTitle = null,
  newTitle = null,
  previousContent,
  newContent,
  reason = null,
}) {
  // 对目标帖子行加行锁，序列化并发编辑/恢复/删除，并读取 editCount 防止删除/清空后版本号回退复用
  const [lockedPost] = await tx
    .select({ id: posts.id, editCount: posts.editCount })
    .from(posts)
    .where(eq(posts.id, postId))
    .for('update');

  const [{ maxVer }] = await tx
    .select({ maxVer: sql`COALESCE(MAX(${postRevisions.version}), 0)` })
    .from(postRevisions)
    .where(eq(postRevisions.postId, postId));

  // 取现有最大版本号与历史 editCount 的较大值 + 1：
  // 即使删除了最新快照或清空全部历史，后续编辑也不会复用旧版本号或误生成 v1
  const version = Math.max(Number(maxVer), Number(lockedPost?.editCount ?? 0)) + 1;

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

  // 裁剪超出上限的旧快照，单帖仅保留最近 MAX_REVISIONS_PER_POST 条
  await prunePostRevisions(tx, postId, MAX_REVISIONS_PER_POST);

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
 * 查询某帖子的编辑历史（按版本号降序，默认最多返回 MAX_REVISIONS_PER_POST 条）
 *
 * @param {number} postId
 * @param {number} [limit=MAX_REVISIONS_PER_POST]
 */
export async function listPostRevisions(postId, limit = MAX_REVISIONS_PER_POST) {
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
    .orderBy(desc(postRevisions.version), desc(postRevisions.id))
    .limit(Math.min(100, Math.max(1, limit)));

  return rows;
}

/**
 * 读取指定历史版本快照（供已过审内容恢复进入 stage 暂存审核前预览目标内容）
 */
export async function getPostRevisionById(postId, revisionId) {
  const [rev] = await db
    .select()
    .from(postRevisions)
    .where(and(eq(postRevisions.id, revisionId), eq(postRevisions.postId, postId)))
    .limit(1);
  return rev || null;
}

/**
 * 将帖子原子恢复到指定历史版本的 previousContent（先锁 posts 行再查 rev，防止与删除/清空并发复活已删快照）
 *
 * @param {number} postId
 * @param {number} revisionId
 * @param {number} operatorId
 * @param {{ nextApprovalStatus?: string|null }} [options]
 */
export async function restorePostRevision(postId, revisionId, operatorId, { nextApprovalStatus = null } = {}) {
  return db.transaction(async (tx) => {
    // 必须先对 posts 行加 FOR UPDATE 锁，再读取目标快照，
    // 确保与 deletePostRevision / clearPostRevisions 严格串行，杜绝已删敏感快照被并发复活
    const [post] = await tx
      .select()
      .from(posts)
      .where(eq(posts.id, postId))
      .for('update');

    if (!post || post.isDeleted) {
      throw Object.assign(new Error('帖子不存在'), { statusCode: 404 });
    }

    const [rev] = await tx
      .select()
      .from(postRevisions)
      .where(and(eq(postRevisions.id, revisionId), eq(postRevisions.postId, postId)))
      .limit(1);

    if (!rev) {
      throw Object.assign(new Error('历史版本不存在'), { statusCode: 404 });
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
        reason: rev.version === 1 ? '恢复至初始版本' : `恢复至 v${rev.version} 修改前`,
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

    return { post: updatedPost, restoredTitle, restoredVersion: rev.version };
  });
}

/**
 * 物理删除单条帖子编辑历史（事务内加锁 posts 行，与并发编辑/恢复串行，彻底抹除敏感/违规快照）
 *
 * @param {number} postId
 * @param {number} revisionId
 */
export async function deletePostRevision(postId, revisionId) {
  return db.transaction(async (tx) => {
    await tx
      .select({ id: posts.id })
      .from(posts)
      .where(eq(posts.id, postId))
      .for('update');

    const [deleted] = await tx
      .delete(postRevisions)
      .where(and(eq(postRevisions.id, revisionId), eq(postRevisions.postId, postId)))
      .returning({
        id: postRevisions.id,
        version: postRevisions.version,
      });

    if (!deleted) {
      throw Object.assign(new Error('历史版本不存在'), { statusCode: 404 });
    }

    return deleted;
  });
}

/**
 * 物理清空某帖子的全部编辑历史（事务内加锁 posts 行，防止与并发编辑交错残留）
 *
 * @param {number} postId
 */
export async function clearPostRevisions(postId) {
  return db.transaction(async (tx) => {
    await tx
      .select({ id: posts.id })
      .from(posts)
      .where(eq(posts.id, postId))
      .for('update');

    const deleted = await tx
      .delete(postRevisions)
      .where(eq(postRevisions.postId, postId))
      .returning({ id: postRevisions.id });

    return { deletedCount: deleted.length };
  });
}

/**
 * 定时清理任务：裁剪存量帖子中超出 MAX_REVISIONS_PER_POST 条的旧编辑历史，
 * 由 modules/forum/index.js 注册到 fastify.cleanup 调度器。
 *
 * @param {number} [maxPerPost=MAX_REVISIONS_PER_POST]
 * @returns {Promise<number>} 清理的记录数
 */
export async function cleanupExcessPostRevisions(maxPerPost = MAX_REVISIONS_PER_POST) {
  const oversizedPosts = await db
    .select({ postId: postRevisions.postId })
    .from(postRevisions)
    .groupBy(postRevisions.postId)
    .having(gt(count(), maxPerPost));

  if (oversizedPosts.length === 0) {
    return 0;
  }

  let deletedTotal = 0;
  for (const { postId } of oversizedPosts) {
    deletedTotal += await prunePostRevisions(db, postId, maxPerPost);
  }

  return deletedTotal;
}
