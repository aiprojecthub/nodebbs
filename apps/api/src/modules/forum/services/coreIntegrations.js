import { and, count, eq, inArray, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import db from '#core/db/index.js';
import { users } from '#core/db/schema.js';
import { userEnricher, registerUserAnonymizeHook } from '#core/services/user/index.js';
import { categories, topics, posts, bookmarks, subscriptions, likes } from '#modules/forum/db/schema.js';
import { createTopicAdapter, createPostAdapter } from './moderationAdapters.js';
import { loadCategoryHierarchy } from './visibilityService.js';
import { getPostHref } from '../utils/postHelpers.js';
import { registerForumSitemapProviders } from '../routes/sitemap/index.js';
import { registerForumNotifications } from './notificationRegistrations.js';
import { EVENTS } from '#core/constants/events.js';

/**
 * 将论坛模块的各项业务能力通过依赖反转注册到底座与扩展提供的标准扩展点。
 * 底座（core）与扩展（badges / rewards）均不反向依赖论坛表。
 */
export function registerForumIntegrations(fastify) {
  // 1. 通用审核适配器（topic / post）
  if (fastify.moderation) {
    fastify.moderation.register(createTopicAdapter(fastify));
    fastify.moderation.register(createPostAdapter(fastify));
  }

  // 2. 举报目标解析器（topic / post）
  if (fastify.reports) {
    fastify.reports.registerTarget('topic', {
      label: '话题',
      async exists(targetId) {
        const [topic] = await db.select().from(topics).where(eq(topics.id, targetId)).limit(1);
        return topic && !topic.isDeleted ? { exists: true, name: topic.title } : { exists: false };
      },
      async getDetail(targetId) {
        const [topic] = await db
          .select({
            title: topics.title,
            username: users.username,
            isDeleted: topics.isDeleted,
          })
          .from(topics)
          .leftJoin(users, eq(topics.userId, users.id))
          .where(eq(topics.id, targetId))
          .limit(1);
        return topic || null;
      },
      async getNotificationMeta(targetId) {
        return {
          actionUrl: `/topic/${targetId}`,
          actionLabel: '查看话题',
        };
      },
      buildNotificationLink(meta) {
        if (!meta?.targetId) return null;
        return {
          actionUrl: `/topic/${meta.targetId}`,
          actionLabel: '查看话题',
        };
      },
    });

    fastify.reports.registerTarget('post', {
      label: '回复',
      async exists(targetId) {
        const [post] = await db.select().from(posts).where(eq(posts.id, targetId)).limit(1);
        return post && !post.isDeleted
          ? { exists: true, name: `回复 #${post.postNumber}` }
          : { exists: false };
      },
      async getDetail(targetId) {
        const [post] = await db
          .select({
            content: sql`LEFT(${posts.content}, 100)`,
            username: users.username,
            topicId: posts.topicId,
            postNumber: posts.postNumber,
            isDeleted: posts.isDeleted,
          })
          .from(posts)
          .leftJoin(users, eq(posts.userId, users.id))
          .where(eq(posts.id, targetId))
          .limit(1);
        return post || null;
      },
      async getNotificationMeta(targetId) {
        const [post] = await db
          .select({ topicId: posts.topicId, postNumber: posts.postNumber })
          .from(posts)
          .where(eq(posts.id, targetId))
          .limit(1);
        if (!post) return {};
        return {
          topicId: post.topicId,
          postNumber: post.postNumber,
          actionUrl: getPostHref(post.topicId, post.postNumber),
          actionLabel: '查看回复',
        };
      },
      buildNotificationLink(meta) {
        if (!meta?.topicId) return null;
        return {
          actionUrl: getPostHref(meta.topicId, meta.postNumber),
          actionLabel: '查看回复',
        };
      },
    });
  }

  // 3. 操作日志目标批量解析器（topic / post）
  if (fastify.oplogTargets) {
    fastify.oplogTargets.register('topic', async (ids) => {
      const map = new Map();
      if (!ids || ids.length === 0) return map;
      const rows = await db
        .select({
          id: topics.id,
          title: topics.title,
          slug: topics.slug,
          authorUsername: users.username,
        })
        .from(topics)
        .leftJoin(users, eq(topics.userId, users.id))
        .where(inArray(topics.id, ids));
      for (const row of rows) {
        map.set(row.id, {
          title: row.title,
          slug: row.slug,
          authorUsername: row.authorUsername,
        });
      }
      return map;
    });

    fastify.oplogTargets.register('post', async (ids) => {
      const map = new Map();
      if (!ids || ids.length === 0) return map;
      const postTopics = alias(topics, 'postTopics');
      const rows = await db
        .select({
          id: posts.id,
          content: sql`LEFT(${posts.content}, 100)`,
          authorUsername: users.username,
          topicId: posts.topicId,
          postNumber: posts.postNumber,
          topicTitle: postTopics.title,
        })
        .from(posts)
        .leftJoin(users, eq(posts.userId, users.id))
        .leftJoin(postTopics, eq(posts.topicId, postTopics.id))
        .where(inArray(posts.id, ids));
      for (const row of rows) {
        map.set(row.id, {
          content: row.content,
          authorUsername: row.authorUsername,
          topicId: row.topicId,
          postNumber: row.postNumber,
          topicTitle: row.topicTitle,
        });
      }
      return map;
    });
  }

  // 4. 站点 / 管理后台统计（分类数 / 话题数 / 回复数）
  //    - dashboard 口径（/api/dashboard/stats）：全库未删除口径，供管理后台使用
  //    - public 口径（/api/stats）：仅统计已审核、非封禁用户、公开版块（含祖先非私有）
  if (fastify.dashboardStats) {
    const buildPublicTopicConditions = (publicCategoryIds, authorTable = users) => [
      eq(topics.isDeleted, false),
      eq(topics.approvalStatus, 'approved'),
      eq(authorTable.isBanned, false),
      inArray(topics.categoryId, publicCategoryIds),
    ];

    fastify.dashboardStats.register('forum', async ({ scope = 'dashboard' } = {}) => {
      if (scope === 'public') {
        const hierarchy = await loadCategoryHierarchy();
        const publicCategoryIds = hierarchy.getPublicCategoryIds();

        if (publicCategoryIds.length === 0) {
          return {
            totalCategories: 0,
            totalTopics: 0,
            totalPosts: 0,
          };
        }

        const topicAuthor = alias(users, 'topicAuthor');
        const [[topicsCount], [postsCount]] = await Promise.all([
          db
            .select({ count: count() })
            .from(topics)
            .innerJoin(users, eq(topics.userId, users.id))
            .where(and(...buildPublicTopicConditions(publicCategoryIds, users))),
          db
            .select({ count: count() })
            .from(posts)
            .innerJoin(topics, eq(posts.topicId, topics.id))
            .innerJoin(users, eq(posts.userId, users.id))
            .innerJoin(topicAuthor, eq(topics.userId, topicAuthor.id))
            .where(
              and(
                eq(posts.isDeleted, false),
                ne(posts.postNumber, 1),
                eq(posts.approvalStatus, 'approved'),
                eq(users.isBanned, false),
                ...buildPublicTopicConditions(publicCategoryIds, topicAuthor)
              )
            ),
        ]);

        return {
          totalCategories: publicCategoryIds.length,
          totalTopics: topicsCount.count,
          totalPosts: postsCount.count,
        };
      }

      const [[categoriesCount], [topicsCount], [postsCount]] = await Promise.all([
        db.select({ count: count() }).from(categories),
        db.select({ count: count() }).from(topics).where(eq(topics.isDeleted, false)),
        db
          .select({ count: count() })
          .from(posts)
          .where(and(eq(posts.isDeleted, false), ne(posts.postNumber, 1))),
      ]);
      return {
        totalCategories: categoriesCount.count,
        totalTopics: topicsCount.count,
        totalPosts: postsCount.count,
      };
    });
  }

  // 5. Sitemap 统计与分类/标签目录提供者
  registerForumSitemapProviders(fastify);

  // 6. 用户主页统计增强（topicCount / postCount）
  userEnricher.registerProfile('forum-stats', async (user) => {
    if (!user?.id) return;
    const [[{ count: topicCount }], [{ count: postCount }]] = await Promise.all([
      db
        .select({ count: count() })
        .from(topics)
        .where(and(eq(topics.userId, user.id), ne(topics.isDeleted, true))),
      db
        .select({ count: count() })
        .from(posts)
        .where(and(eq(posts.userId, user.id), ne(posts.postNumber, 1))),
    ]);
    user.topicCount = topicCount;
    user.postCount = postCount;
  });

  // 7. 用户硬删除前解除非 cascade 外键关联 + 匿名化时清理论坛收藏/订阅/点赞
  if (fastify.userLifecycle) {
    fastify.userLifecycle.registerBeforeDelete('forum-topics', async (userId) => {
      await db
        .update(topics)
        .set({ lastPostUserId: null })
        .where(eq(topics.lastPostUserId, userId));
    });
  }

  registerUserAnonymizeHook('forum-user-data', async (tx, userId) => {
    await Promise.all([
      tx.delete(bookmarks).where(eq(bookmarks.userId, userId)),
      tx.delete(subscriptions).where(eq(subscriptions.userId, userId)),
      tx.delete(likes).where(eq(likes.userId, userId)),
    ]);
  });

  // 7.5 注册论坛通知批量增强器与全部论坛通知类型
  registerForumNotifications(fastify);

  // 7.6 注册论坛可对外订阅的 Webhook 事件元数据（平台化依赖反转）
  if (fastify.webhookEvents) {
    fastify.webhookEvents.registerMany([
      {
        event: EVENTS.TOPIC_CREATED,
        label: '话题创建',
        description: '用户发布新话题且审核通过时触发',
        group: 'content',
        source: 'forum',
        formatMessage(data, { buildSiteLink }) {
          return {
            title: `新话题：${data.title || `#${data.id}`}`,
            summary: '社区有新话题发布。',
            fields: [
              { label: '话题 ID', value: String(data.id ?? '-') },
              { label: '作者 ID', value: String(data.userId ?? '-') },
              { label: '分类 ID', value: String(data.categoryId ?? '-') },
            ],
            url: data.id ? buildSiteLink(`/topic/${data.id}`) : null,
            level: 'info',
          };
        },
      },
      {
        event: EVENTS.POST_CREATED,
        label: '回复创建',
        description: '用户发布回复且审核通过时触发',
        group: 'content',
        source: 'forum',
        formatMessage(data, { buildSiteLink }) {
          return {
            title: `新回复：话题 #${data.topicId ?? '-'} · ${data.postNumber ? `#${data.postNumber}楼` : ''}`.trim(),
            summary: '社区话题收到一条新回复。',
            fields: [
              { label: '话题 ID', value: String(data.topicId ?? '-') },
              { label: '楼层', value: data.postNumber ? `#${data.postNumber}` : '-' },
              { label: '作者 ID', value: String(data.userId ?? '-') },
            ],
            url: data.topicId ? buildSiteLink(getPostHref(data.topicId, data.postNumber)) : null,
            level: 'info',
          };
        },
      },
      {
        event: EVENTS.TOPIC_PENDING,
        label: '话题待审核',
        description: '新话题或编辑后话题进入人工审核队列时触发',
        group: 'moderation',
        source: 'forum',
        formatMessage(data, { buildSiteLink }) {
          return {
            title: `待审核话题：${data.title || `#${data.id}`}`,
            summary: '有一篇话题已进入人工审核队列，请及时处理。',
            fields: [
              { label: '话题 ID', value: String(data.id ?? '-') },
              { label: '作者 ID', value: String(data.userId ?? '-') },
              { label: '分类 ID', value: String(data.categoryId ?? '-') },
            ],
            url: buildSiteLink('/dashboard/moderation'),
            level: 'warning',
          };
        },
      },
      {
        event: EVENTS.POST_PENDING,
        label: '回复待审核',
        description: '新回复或编辑后回复进入人工审核队列时触发',
        group: 'moderation',
        source: 'forum',
        formatMessage(data, { buildSiteLink }) {
          return {
            title: `待审核回复：话题 #${data.topicId ?? '-'}`,
            summary: '有一条回复已进入人工审核队列，请及时处理。',
            fields: [
              { label: '回复 ID', value: String(data.id ?? '-') },
              { label: '话题 ID', value: String(data.topicId ?? '-') },
              { label: '作者 ID', value: String(data.userId ?? '-') },
            ],
            url: buildSiteLink('/dashboard/moderation'),
            level: 'warning',
          };
        },
      },
    ]);
  }

  // 8. 勋章扩展指标注入（当 badges 扩展启用时）
  if (fastify.badges) {
    fastify.badges.registerMetric(
      'post_count',
      async (userId) => {
        const [{ count: value }] = await db
          .select({ count: count() })
          .from(posts)
          .where(and(eq(posts.userId, userId), eq(posts.isDeleted, false)));
        return value;
      },
      { label: '发帖数量 (Post Count)' }
    );

    fastify.badges.registerMetric(
      'topic_count',
      async (userId) => {
        const [{ count: value }] = await db
          .select({ count: count() })
          .from(topics)
          .where(and(eq(topics.userId, userId), eq(topics.isDeleted, false)));
        return value;
      },
      { label: '话题数量 (Topic Count)' }
    );

    fastify.badges.registerMetric(
      'like_received_count',
      async (userId) => {
        const [{ sum }] = await db
          .select({ sum: sql`sum(${posts.likeCount})` })
          .from(posts)
          .where(and(eq(posts.userId, userId), eq(posts.isDeleted, false)));
        return Number(sum) || 0;
      },
      { label: '获赞数量 (Likes Received)' }
    );
  }

  // 9. 奖励扩展打赏目标注入（当 rewards 扩展启用时）
  if (fastify.rewards) {
    fastify.rewards.registerTarget('post', {
      notFoundError: '帖子不存在',
      async resolve(postId) {
        const [post] = await db
          .select({
            id: posts.id,
            userId: posts.userId,
            topicId: posts.topicId,
            isDeleted: posts.isDeleted,
            postNumber: posts.postNumber,
          })
          .from(posts)
          .where(eq(posts.id, postId))
          .limit(1);

        if (!post) return null;

        const isTopic = post.postNumber === 1;
        const postHref = getPostHref(post.topicId, post.postNumber);
        return {
          recipientId: post.userId,
          isDeleted: post.isDeleted,
          deletedError: '无法打赏已删除的帖子',
          selfRewardError: '不能打赏自己的帖子',
          ledgerType: 'reward_post',
          defaultDescription: isTopic ? '打赏话题' : '打赏回复',
          notificationType: isTopic ? 'reward_topic' : 'reward_reply',
          notificationMessage: isTopic ? '打赏了你的话题' : '打赏了你的回复',
          actionUrl: postHref,
          notificationExtra: {
            topicId: post.topicId,
            postId: post.id,
          },
          notificationMeta: {
            isTopic,
            topicId: post.topicId,
            postId: post.id,
          },
          ledgerMetadata: {
            relatedPostId: post.id,
            isTopic,
            topicId: post.topicId,
            postNumber: post.postNumber,
            href: postHref,
          },
          moderationSnapshot: {
            href: postHref,
            meta: {
              postId: post.id,
              topicId: post.topicId,
              postNumber: post.postNumber,
              isTopic,
            },
          },
        };
      },
    });
  }
}
