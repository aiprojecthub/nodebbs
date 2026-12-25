import { and, count, eq, inArray, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import db from '#core/db/index.js';
import { users } from '#core/db/schema.js';
import { userEnricher, registerUserAnonymizeHook } from '#core/services/user/index.js';
import { truncateText } from '#core/utils/normalization.js';
import {
  DEFAULT_CONTENT_REASONS,
  MAX_SNAPSHOT_CONTENT_LENGTH,
  MAX_SNAPSHOT_EXCERPT_LENGTH,
  REPORT_SEVERITY,
} from '#core/services/reports/constants.js';
import {
  categories,
  topics,
  posts,
  bookmarks,
  subscriptions,
  likes,
} from '#modules/forum/db/schema.js';
import { createTopicAdapter, createPostAdapter } from './moderationAdapters.js';
import { checkCategoryAccess, checkTopicVisibility, loadCategoryHierarchy } from './visibilityService.js';
import {
  batchGetPostLiveStatus,
  batchGetTopicLiveStatus,
  cancelTopicAndChildPostsModeration,
  softDeletePostInTx,
  softDeleteTopicInTx,
} from './forumMutationHelpers.js';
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

  // 2. 举报目标适配器（topic / post）
  if (fastify.reports) {
    const FORUM_CONTENT_REASONS = [
      ...DEFAULT_CONTENT_REASONS.slice(0, 3),
      {
        key: 'flood',
        label: '灌水刷屏',
        defaultReason: '存在恶意灌水、重复刷屏或无意义内容',
        severity: REPORT_SEVERITY.LOW,
        requireDetail: false,
      },
      ...DEFAULT_CONTENT_REASONS.slice(3),
    ];

    fastify.reports.registerTarget('topic', {
      label: '话题',
      badgeVariant: 'default',
      reasons: FORUM_CONTENT_REASONS,

      async resolveTarget(targetId, { reporterId } = {}) {
        const [topic] = await db
          .select({
            id: topics.id,
            title: topics.title,
            userId: topics.userId,
            categoryId: topics.categoryId,
            isDeleted: topics.isDeleted,
            approvalStatus: topics.approvalStatus,
          })
          .from(topics)
          .where(eq(topics.id, targetId))
          .limit(1);

        if (!topic || topic.isDeleted || topic.approvalStatus !== 'approved') {
          return { exists: false, rejectReason: '话题不存在或已被删除' };
        }

        if (fastify.permission) {
          const access = await checkCategoryAccess({
            categoryId: topic.categoryId,
            user: reporterId ? { id: reporterId } : null,
            permission: fastify.permission,
          });
          if (!access.allowed) {
            return { exists: false, rejectReason: '话题不存在或已被删除' };
          }
        }

        return {
          exists: true,
          targetUserId: topic.userId,
          name: topic.title,
        };
      },

      async captureTargetSnapshot(targetId) {
        const [topic] = await db
          .select({
            id: topics.id,
            title: topics.title,
            userId: topics.userId,
            categoryId: topics.categoryId,
            categoryName: categories.name,
            username: users.username,
            name: users.name,
            avatar: users.avatar,
          })
          .from(topics)
          .leftJoin(users, eq(topics.userId, users.id))
          .leftJoin(categories, eq(topics.categoryId, categories.id))
          .where(eq(topics.id, targetId))
          .limit(1);

        if (!topic) return null;

        const [firstPost] = await db
          .select({ content: posts.content })
          .from(posts)
          .where(and(eq(posts.topicId, targetId), eq(posts.postNumber, 1)))
          .limit(1);

        const rawContent = firstPost?.content || '';
        const meta = [];
        if (topic.categoryName) {
          meta.push({ label: '分类', value: topic.categoryName });
        }

        return {
          title: topic.title,
          excerpt: truncateText(rawContent || topic.title, MAX_SNAPSHOT_EXCERPT_LENGTH),
          content: truncateText(rawContent, MAX_SNAPSHOT_CONTENT_LENGTH),
          href: `/topic/${topic.id}`,
          author: topic.userId
            ? {
                id: topic.userId,
                username: topic.username || null,
                name: topic.name || null,
                avatar: topic.avatar || null,
              }
            : null,
          meta,
          extra: {
            categoryId: topic.categoryId,
          },
          capturedAt: new Date().toISOString(),
        };
      },

      async getPermissionContext(caseRow) {
        // 优先查询实时 categoryId，防止话题迁移分类后仍按历史快照鉴权；硬删时回退快照
        const [topic] = await db
          .select({ categoryId: topics.categoryId })
          .from(topics)
          .where(eq(topics.id, caseRow.targetId))
          .limit(1);
        if (topic?.categoryId != null) return { categoryId: topic.categoryId };
        const cached = caseRow?.targetSnapshot?.extra?.categoryId;
        return cached != null ? { categoryId: cached } : {};
      },

      batchGetLiveStatus: batchGetTopicLiveStatus,

      actions: [
        {
          key: 'delete_topic',
          label: '删除话题',
          description: '软删除该话题并从公开列表移除',
          variant: 'destructive',
          permission: 'dashboard.topics',
          notifiesTargetUser: true,
          targetUserMessage: '您发布的话题因违反社区规范已被管理员删除',
          isAvailable: (liveStatus) => !liveStatus?.isDeleted && liveStatus?.exists !== false,
          async execute({ targetId, tx }) {
            const run = (executor) => softDeleteTopicInTx(executor, targetId);
            const { deleted } = tx ? await run(tx) : await db.transaction(run);
            if (!deleted) {
              return { summary: '话题此前已被删除', skipped: true };
            }
            return {
              summary: '已删除话题',
              afterCommit: () =>
                cancelTopicAndChildPostsModeration(fastify, [targetId], {
                  topicReason: '话题因举报处理被删除',
                  postReason: '所属话题因举报处理被删除',
                }),
            };
          },
        },
        {
          key: 'close_topic',
          label: '锁定话题',
          description: '关闭该话题的回复权限',
          variant: 'outline',
          permission: 'dashboard.topics',
          notifiesTargetUser: true,
          targetUserMessage: '您发布的话题因违规讨论已被管理员锁定',
          isAvailable: (liveStatus) =>
            !liveStatus?.isDeleted && !liveStatus?.isClosed && liveStatus?.exists !== false,
          async execute({ targetId, tx }) {
            const executor = tx || db;
            const updated = await executor
              .update(topics)
              .set({ isClosed: true })
              .where(
                and(
                  eq(topics.id, targetId),
                  eq(topics.isDeleted, false),
                  eq(topics.isClosed, false)
                )
              )
              .returning({ id: topics.id });
            if (updated.length === 0) {
              return { summary: '话题此前已锁定或已删除', skipped: true };
            }
            return { summary: '已锁定话题' };
          },
        },
      ],

      getNotificationMeta(targetSnapshot, caseRow) {
        return {
          actionUrl: targetSnapshot?.href || `/topic/${caseRow.targetId}`,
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
      badgeVariant: 'secondary',
      reasons: FORUM_CONTENT_REASONS,

      async resolveTarget(targetId, { reporterId } = {}) {
        const [post] = await db
          .select({
            id: posts.id,
            userId: posts.userId,
            postNumber: posts.postNumber,
            isDeleted: posts.isDeleted,
            approvalStatus: posts.approvalStatus,
            categoryId: topics.categoryId,
            topicIsDeleted: topics.isDeleted,
            topicApprovalStatus: topics.approvalStatus,
          })
          .from(posts)
          .innerJoin(topics, eq(posts.topicId, topics.id))
          .where(eq(posts.id, targetId))
          .limit(1);

        if (
          !post ||
          post.isDeleted ||
          post.approvalStatus !== 'approved' ||
          post.topicIsDeleted ||
          post.topicApprovalStatus !== 'approved'
        ) {
          return { exists: false, rejectReason: '回复不存在或已被删除' };
        }
        if (post.postNumber === 1) {
          return { exists: false, rejectReason: '主题首帖请直接举报对应话题' };
        }
        if (fastify.permission) {
          const access = await checkCategoryAccess({
            categoryId: post.categoryId,
            user: reporterId ? { id: reporterId } : null,
            permission: fastify.permission,
          });
          if (!access.allowed) {
            return { exists: false, rejectReason: '回复不存在或已被删除' };
          }
        }
        return {
          exists: true,
          targetUserId: post.userId,
          name: `回复 #${post.postNumber}`,
        };
      },

      async captureTargetSnapshot(targetId) {
        const [post] = await db
          .select({
            id: posts.id,
            content: posts.content,
            userId: posts.userId,
            topicId: posts.topicId,
            postNumber: posts.postNumber,
            username: users.username,
            name: users.name,
            avatar: users.avatar,
            topicTitle: topics.title,
            categoryId: topics.categoryId,
          })
          .from(posts)
          .leftJoin(users, eq(posts.userId, users.id))
          .leftJoin(topics, eq(posts.topicId, topics.id))
          .where(eq(posts.id, targetId))
          .limit(1);

        if (!post) return null;

        const href = getPostHref(post.topicId, post.postNumber);
        const meta = [
          { label: '楼层', value: `#${post.postNumber}` },
        ];
        if (post.topicTitle) {
          meta.push({ label: '所属话题', value: post.topicTitle });
        }

        return {
          title: post.topicTitle
            ? `${post.topicTitle} · #${post.postNumber}楼`
            : `回复 #${post.postNumber}`,
          excerpt: truncateText(post.content, MAX_SNAPSHOT_EXCERPT_LENGTH),
          content: truncateText(post.content, MAX_SNAPSHOT_CONTENT_LENGTH),
          href,
          author: post.userId
            ? {
                id: post.userId,
                username: post.username || null,
                name: post.name || null,
                avatar: post.avatar || null,
              }
            : null,
          meta,
          extra: {
            topicId: post.topicId,
            postNumber: post.postNumber,
            categoryId: post.categoryId,
          },
          capturedAt: new Date().toISOString(),
        };
      },

      async getPermissionContext(caseRow) {
        // 优先查询实时所属话题 categoryId，硬删时回退历史快照
        const [row] = await db
          .select({ categoryId: topics.categoryId })
          .from(posts)
          .innerJoin(topics, eq(posts.topicId, topics.id))
          .where(eq(posts.id, caseRow.targetId))
          .limit(1);
        if (row?.categoryId != null) return { categoryId: row.categoryId };
        const cached = caseRow?.targetSnapshot?.extra?.categoryId;
        return cached != null ? { categoryId: cached } : {};
      },

      batchGetLiveStatus: batchGetPostLiveStatus,

      actions: [
        {
          key: 'delete_post',
          label: '删除回复',
          description: '软删除该回复并更新话题回复计数',
          variant: 'destructive',
          permission: 'dashboard.posts',
          notifiesTargetUser: true,
          targetUserMessage: '您发表的回复因违反社区规范已被管理员删除',
          isAvailable: (liveStatus) => !liveStatus?.isDeleted && liveStatus?.exists !== false,
          async execute({ targetId, moderator, tx }) {
            const run = (executor) =>
              softDeletePostInTx(executor, { postId: targetId, deletedBy: moderator.id });
            const { deleted } = tx ? await run(tx) : await db.transaction(run);
            if (!deleted) {
              return { summary: '回复此前已被删除', skipped: true };
            }
            return {
              summary: '已删除回复',
              afterCommit: () =>
                fastify.moderation
                  ?.cancelPending({
                    targetType: 'post',
                    targetId,
                    reason: '回复因举报处理被删除',
                  })
                  .catch(() => {}),
            };
          },
        },
      ],

      getNotificationMeta(targetSnapshot) {
        const topicId = targetSnapshot?.extra?.topicId;
        const postNumber = targetSnapshot?.extra?.postNumber;
        return {
          topicId,
          postNumber,
          actionUrl: targetSnapshot?.href || (topicId ? getPostHref(topicId, postNumber) : null),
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

  // 6. 用户主页统计增强（topicCount / postCount：仅计入已过审且未删除的公开内容）
  userEnricher.registerProfile('forum-stats', async (user) => {
    if (!user?.id) return;
    const [[{ count: topicCount }], [{ count: postCount }]] = await Promise.all([
      db
        .select({ count: count() })
        .from(topics)
        .where(
          and(
            eq(topics.userId, user.id),
            ne(topics.isDeleted, true),
            eq(topics.approvalStatus, 'approved')
          )
        ),
      db
        .select({ count: count() })
        .from(posts)
        .innerJoin(topics, eq(posts.topicId, topics.id))
        .where(
          and(
            eq(posts.userId, user.id),
            ne(posts.postNumber, 1),
            ne(posts.isDeleted, true),
            eq(posts.approvalStatus, 'approved'),
            ne(topics.isDeleted, true),
            eq(topics.approvalStatus, 'approved')
          )
        ),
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
        event: EVENTS.POST_LIKED,
        label: '帖子获赞',
        description: '用户点赞话题或回复时触发',
        group: 'content',
        source: 'forum',
        formatMessage(data) {
          return {
            title: `帖子获赞：帖子 #${data.postId ?? '-'}`,
            summary: '社区内有帖子收到新的点赞。',
            fields: [
              { label: '帖子 ID', value: String(data.postId ?? '-') },
              { label: '帖子作者 ID', value: String(data.postAuthorId ?? '-') },
              { label: '点赞用户 ID', value: String(data.userId ?? '-') },
            ],
            url: null,
            level: 'info',
          };
        },
      },
      {
        event: EVENTS.TOPIC_PENDING,
        label: '话题进入待审（旧版兼容）',
        description: '新建或被拒重提的话题进入人工审核队列时触发（如需统一覆盖全站待审与已过审编辑修订，请订阅「举报与审核」分组的「内容进入待审」）',
        group: 'content',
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
        label: '回复进入待审（旧版兼容）',
        description: '新建或被拒重提的回复进入人工审核队列时触发（如需统一覆盖全站待审与已过审编辑修订，请订阅「举报与审核」分组的「内容进入待审」）',
        group: 'content',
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

  // 8. 勋章扩展指标注入（当 badges 扩展启用时，仅统计已过审且未删除内容）
  if (fastify.badges) {
    fastify.badges.registerMetric(
      'post_count',
      async (userId) => {
        const [{ count: value }] = await db
          .select({ count: count() })
          .from(posts)
          .where(
            and(
              eq(posts.userId, userId),
              eq(posts.isDeleted, false),
              eq(posts.approvalStatus, 'approved')
            )
          );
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
          .where(
            and(
              eq(topics.userId, userId),
              eq(topics.isDeleted, false),
              eq(topics.approvalStatus, 'approved')
            )
          );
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

  // 9. 奖励扩展打赏目标注入（当 rewards 扩展启用时，校验审核状态与私有版块可见性）
  if (fastify.rewards) {
    fastify.rewards.registerTarget('post', {
      notFoundError: '帖子不存在',
      async resolve(postId, ctx = {}) {
        const [post] = await db
          .select({
            id: posts.id,
            userId: posts.userId,
            topicId: posts.topicId,
            isDeleted: posts.isDeleted,
            approvalStatus: posts.approvalStatus,
            postNumber: posts.postNumber,
          })
          .from(posts)
          .where(eq(posts.id, postId))
          .limit(1);

        if (!post) return null;

        // 未过审/被驳回的帖子不可打赏
        if (!post.isDeleted && post.approvalStatus !== 'approved') {
          return null;
        }

        // 校验所属话题审核状态、删除状态及私有版块访问权限
        const topicVis = await checkTopicVisibility({
          topicId: post.topicId,
          user: ctx?.user ?? ctx?.request?.user ?? null,
          permission: fastify.permission,
          allowDeleted: false,
        });
        if (!topicVis.visible || topicVis.topic?.approvalStatus !== 'approved') {
          return null;
        }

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
