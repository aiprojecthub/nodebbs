/**
 * 论坛内容首次审核通过后的统一发布副作用 & 预扣积分退还工具。
 *
 * 约定：创建直通（无需审核）与人工审批通过复用同一套副作用逻辑，
 * 杜绝开启审核后丢通知、丢 SSE、或公开计数漂移。
 */
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import db from '#core/db/index.js';
import { users, blockedUsers } from '#core/db/schema.js';
import { EVENTS } from '#core/constants/events.js';
import {
  posts,
  subscriptions,
  tags,
  topics,
  topicTags,
} from '#modules/forum/db/schema.js';
import { dispatchMentionNotifications } from './mentionService.js';
import { publishTopicEvent } from './topicStreamService.js';

const DEFAULT_CURRENCY_CODE = 'credits';

async function isBlocked(userId1, userId2) {
  if (!userId1 || !userId2 || !blockedUsers) return false;
  const [blockRelation] = await db
    .select({ id: blockedUsers.id })
    .from(blockedUsers)
    .where(
      or(
        and(eq(blockedUsers.userId, userId1), eq(blockedUsers.blockedUserId, userId2)),
        and(eq(blockedUsers.userId, userId2), eq(blockedUsers.blockedUserId, userId1))
      )
    )
    .limit(1);
  return !!blockRelation;
}

/**
 * 事务内递增话题已绑定标签的公开 topicCount（首次过审时调用）。
 */
export async function incrementTopicTagCountsInTx(tx, topicId) {
  const bound = await tx
    .select({ tagId: topicTags.tagId })
    .from(topicTags)
    .where(eq(topicTags.topicId, topicId));

  for (const row of bound) {
    await tx
      .update(tags)
      .set({ topicCount: sql`${tags.topicCount} + 1` })
      .where(eq(tags.id, row.tagId));
  }
}

/**
 * 事务内更新回复所属话题的公开统计（postCount / lastPostAt / lastPostUserId）。
 */
export async function applyApprovedPostCountersInTx(tx, post) {
  if (!post || post.postNumber <= 1) return;

  await tx.execute(sql`SELECT pg_advisory_xact_lock(7001, ${post.topicId}::int)`);

  const [latestPost] = await tx
    .select({ createdAt: posts.createdAt, userId: posts.userId })
    .from(posts)
    .where(
      and(
        eq(posts.topicId, post.topicId),
        eq(posts.isDeleted, false),
        eq(posts.approvalStatus, 'approved')
      )
    )
    .orderBy(desc(posts.postNumber))
    .limit(1);

  await tx
    .update(topics)
    .set({
      postCount: sql`${topics.postCount} + 1`,
      ...(latestPost
        ? {
            lastPostAt: latestPost.createdAt,
            lastPostUserId: latestPost.userId,
          }
        : {
            lastPostAt: post.createdAt,
            lastPostUserId: post.userId,
          }),
      updatedAt: sql`${topics.updatedAt}`,
    })
    .where(eq(topics.id, post.topicId));
}

/**
 * 话题首次审核通过后的领域副作用（发 TOPIC_CREATED 事件 + 主帖 @mention 通知）。
 */
export async function publishApprovedTopicEffects(fastify, topicId) {
  const [topic] = await db
    .select()
    .from(topics)
    .where(eq(topics.id, topicId))
    .limit(1);

  if (!topic || topic.isDeleted) return;

  if (fastify.eventBus) {
    fastify.eventBus.emit(EVENTS.TOPIC_CREATED, {
      id: topic.id,
      userId: topic.userId,
      title: topic.title,
      slug: topic.slug,
      categoryId: topic.categoryId,
      createdAt: topic.createdAt,
    });
  }

  const [[firstPost], [author]] = await Promise.all([
    db
      .select({ id: posts.id, content: posts.content })
      .from(posts)
      .where(and(eq(posts.topicId, topic.id), eq(posts.postNumber, 1)))
      .limit(1),
    db
      .select({ id: users.id, username: users.username, name: users.name })
      .from(users)
      .where(eq(users.id, topic.userId))
      .limit(1),
  ]);

  if (firstPost?.content && author && fastify.notification) {
    dispatchMentionNotifications({
      notification: fastify.notification,
      content: firstPost.content,
      authorId: author.id,
      authorName: author.name || author.username,
      authorUsername: author.username,
      topicId: topic.id,
      topicTitle: topic.title,
      categoryId: topic.categoryId,
      permission: fastify.permission,
      postId: firstPost.id,
    }).catch((err) => fastify.log.error(err, '发送话题 @mention 通知失败'));
  }
}

/**
 * 回复首次审核通过后的领域副作用（发 POST_CREATED 事件 + 楼主/被回复者/watching 订阅者/@mention 通知 + SSE 广播）。
 */
export async function publishApprovedPostEffects(fastify, postId) {
  const [post] = await db
    .select()
    .from(posts)
    .where(eq(posts.id, postId))
    .limit(1);

  if (!post || post.isDeleted || post.postNumber <= 1) return;

  const [[topic], [author]] = await Promise.all([
    db.select().from(topics).where(eq(topics.id, post.topicId)).limit(1),
    db
      .select({ id: users.id, username: users.username, name: users.name })
      .from(users)
      .where(eq(users.id, post.userId))
      .limit(1),
  ]);

  if (!topic || topic.isDeleted || !author) return;

  if (fastify.eventBus) {
    fastify.eventBus.emit(EVENTS.POST_CREATED, {
      id: post.id,
      userId: post.userId,
      topicId: post.topicId,
      postNumber: post.postNumber,
      replyToPostId: post.replyToPostId || null,
      createdAt: post.createdAt,
    });
  }

  publishTopicEvent(post.topicId, 'new_post', {
    postId: post.id,
    postNumber: post.postNumber,
    userId: author.id,
    username: author.username,
  });

  if (!fastify.notification) return;

  try {
    let replyToPost = null;
    if (post.replyToPostId) {
      const [rp] = await db
        .select({ id: posts.id, userId: posts.userId })
        .from(posts)
        .where(eq(posts.id, post.replyToPostId))
        .limit(1);
      replyToPost = rp || null;
    }

    const allSubRows = await db
      .select({ userId: subscriptions.userId, level: subscriptions.level })
      .from(subscriptions)
      .where(eq(subscriptions.topicId, post.topicId));

    const mutedUserIds = new Set(
      allSubRows.filter((s) => s.level === 'muted').map((s) => s.userId)
    );
    const actorDisplayName = author.name || author.username;
    const notifiedUserIds = new Set([author.id]);

    // 1. 通知楼主
    if (topic.userId !== author.id && !mutedUserIds.has(topic.userId)) {
      const blocked = await isBlocked(author.id, topic.userId);
      if (!blocked) {
        notifiedUserIds.add(topic.userId);
        await fastify.notification.send({
          userId: topic.userId,
          type: 'reply',
          triggeredByUserId: author.id,
          targetType: 'post',
          targetId: post.id,
          topicId: post.topicId,
          postId: post.id,
          message: `${actorDisplayName} 回复了你的话题`,
          metadata: {
            topicId: post.topicId,
            postId: post.id,
            replyTarget: 'topic',
          },
        });
      }
    }

    // 2. 通知被引用楼层作者
    if (
      replyToPost &&
      replyToPost.userId !== author.id &&
      replyToPost.userId !== topic.userId &&
      !mutedUserIds.has(replyToPost.userId)
    ) {
      const blocked = await isBlocked(author.id, replyToPost.userId);
      if (!blocked) {
        notifiedUserIds.add(replyToPost.userId);
        await fastify.notification.send({
          userId: replyToPost.userId,
          type: 'reply',
          triggeredByUserId: author.id,
          targetType: 'post',
          targetId: post.id,
          topicId: post.topicId,
          postId: post.id,
          message: `${actorDisplayName} 回复了你`,
          metadata: {
            topicId: post.topicId,
            postId: post.id,
            replyTarget: 'post',
          },
        });
      }
    }

    // 3. 通知 level='watching' 的订阅者（批量查询拉黑关系，避免 N+1）
    const watchingSubscribers = allSubRows.filter(
      (s) => s.level === 'watching' && !notifiedUserIds.has(s.userId)
    );
    if (watchingSubscribers.length > 0) {
      const subscriberIds = watchingSubscribers.map((s) => s.userId);
      const blockedSubscriberIds = new Set();

      if (blockedUsers) {
        const blocks = await db
          .select({ userId: blockedUsers.userId, blockedUserId: blockedUsers.blockedUserId })
          .from(blockedUsers)
          .where(
            or(
              and(eq(blockedUsers.userId, author.id), inArray(blockedUsers.blockedUserId, subscriberIds)),
              and(inArray(blockedUsers.userId, subscriberIds), eq(blockedUsers.blockedUserId, author.id))
            )
          );
        for (const block of blocks) {
          blockedSubscriberIds.add(block.userId === author.id ? block.blockedUserId : block.userId);
        }
      }

      const validSubscribers = watchingSubscribers.filter((sub) => !blockedSubscriberIds.has(sub.userId));
      if (validSubscribers.length > 0) {
        validSubscribers.forEach((sub) => notifiedUserIds.add(sub.userId));
        await fastify.notification.sendBatch(
          validSubscribers.map((sub) => ({
            userId: sub.userId,
            type: 'topic_reply',
            triggeredByUserId: author.id,
            targetType: 'post',
            targetId: post.id,
            topicId: post.topicId,
            postId: post.id,
            message: `${actorDisplayName} 在 "${topic.title}" 中回复了`,
            metadata: {
              topicId: post.topicId,
              postId: post.id,
            },
          }))
        );
      }
    }

    // 4. @mention 提及通知
    await dispatchMentionNotifications({
      notification: fastify.notification,
      content: post.content,
      authorId: author.id,
      authorName: actorDisplayName,
      authorUsername: author.username,
      topicId: post.topicId,
      topicTitle: topic.title,
      categoryId: topic.categoryId,
      permission: fastify.permission,
      postId: post.id,
      excludeUserIds: [...notifiedUserIds, ...mutedUserIds],
    });
  } catch (err) {
    fastify.log.error(err, '发送回复审核通过通知失败');
  }
}

/**
 * 退还待审回复被驳回/删除时预扣的回复积分（通过独立 referenceId 保证幂等）。
 */
export async function refundPendingReplyCredit(fastify, item, reasonLabel = '回复未通过审核自动退还积分') {
  const creditDeducted = Number(item?.meta?.creditDeducted) || 0;
  const deductRefId = item?.meta?.deductRefId;
  const userId = item?.submittedBy;
  if (!creditDeducted || !deductRefId || !userId || !fastify?.ledger) return;

  try {
    await fastify.ledger.grant({
      userId,
      currencyCode: DEFAULT_CURRENCY_CODE,
      amount: creditDeducted,
      type: 'post_reply_refund',
      referenceType: 'moderation_item',
      referenceId: `${deductRefId}_mod_refund_${item.id}`,
      description: reasonLabel,
      metadata: {
        postId: item.targetId,
        topicId: item.meta?.topicId ?? null,
        moderationItemId: item.id,
      },
    });
  } catch (err) {
    fastify.log.error(err, `[内容审核] 退还回复预扣积分失败 (post#${item.targetId})`);
  }
}
