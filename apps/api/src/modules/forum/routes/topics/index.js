import { eq, sql, desc, and, or, ilike, inArray, not, count, lt, gt } from 'drizzle-orm';
import { generateSlug } from '#core/utils/slug.js';
import { nanoid } from 'nanoid';

import db from '#core/db/index.js';
import {
  topics,
  posts,
  categories,
  bookmarks,
  topicTags,
  tags,
  subscriptions,
  likes,
} from '#modules/forum/db/schema.js';
import { users } from '#core/db/schema.js';
import { isMutuallyBlocked, getMutuallyBlockedUserIds } from '#core/services/userBlockRegistry.js';
import { createPaginator } from '#core/utils/pagination.js';
import { userEnricher } from '#core/services/user/index.js';
import { shouldHideUserInfo } from '#core/utils/visibility.js';
import { EVENTS } from '#core/constants/events.js';
import { getHighestPostNumberBase, getPostHref } from '../../utils/postHelpers.js';
import { bindPollsToTopic } from '../../services/pollService.js';
import { bindLotteriesToTopic, refundPendingLotteriesByTopicIds } from '../../services/lotteryService.js';
import { bindAttachmentsToTopic, deleteAttachmentsByTopicIds } from '../../services/attachmentService.js';
import {
  checkCategoryAccess,
  checkTopicVisibility,
  escapeLike,
  getCategoryWithDescendants,
  getReadableCategoryIds,
  loadCategoryHierarchy,
  redactProtectedContent,
  stripProtectedBlocks,
} from '../../services/visibilityService.js';
import { dispatchMentionNotifications } from '../../services/mentionService.js';
import { recordPostRevision } from '../../services/revisionService.js';
import { getReactionsByPostIds } from '../../services/reactionService.js';
import { publishTopicEvent, subscribeTopicStream } from '../../services/topicStreamService.js';
import {
  incrementTopicTagCountsInTx,
  publishApprovedTopicEffects,
} from '../../services/publishEffects.js';
import {
  cancelTopicAndChildPostsModeration,
  decrementTopicTagCountsIfApprovedInTx,
  softDeleteTopicInTx,
  syncTopicModerationScope,
} from '../../services/forumMutationHelpers.js';

// markdown 图片：![alt](url) 或 ![alt](url "title")
// 已知限制（摘要场景可接受）：
// - URL 含 `)` 的情况无法匹配：`![x](https://wiki/Foo_(bar))`
// - 不支持单引号 title：`![x](url 'title')`
// - 不处理 HTML `<img>` 或 `<...>` 包裹的 URL
// 需要完整 CommonMark 语义请用 markdown 解析器
const IMAGE_MD_PATTERN = String.raw`!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)`;

// 行级 leafDirective：::poll{...} / ::lottery{...} / ::attachment{...} 等
// 摘要里这些是组件占位，直接显示原文没有意义
const LEAF_DIRECTIVE_LINE_RE = /^[ \t]*::[a-zA-Z][\w-]*\{[^}]*\}[ \t]*$/gm;

/**
 * 分析首帖原文，为列表页生成安全的摘要与图片列表。
 */
function analyzeFirstPostContent(text, { snippetMax = 300, imagesMax = 9, sourceMax = 2000 } = {}) {
  if (!text) return { snippet: null, images: [] };
  let s = String(text);
  // 先在 JS 层截断源文本，限制后续 regex 处理开销
  if (s.length > sourceMax) s = s.substring(0, sourceMax);
  // 剥除受限块（无论权限，列表内容始终不含受限内容）
  s = stripProtectedBlocks(s);

  // 提取图片 URL
  const images = [];
  const imgRe = new RegExp(IMAGE_MD_PATTERN, 'g');
  let m;
  while ((m = imgRe.exec(s)) !== null && images.length < imagesMax) {
    images.push(m[1]);
  }

  // 去掉图片 markdown，避免在 snippet 中显示 ![alt](url) 原文
  s = s.replace(new RegExp(IMAGE_MD_PATTERN, 'g'), '');
  // 去掉行级指令（投票/抽奖/附件等组件占位），避免露出 ::poll{id="1"} 这类原文
  s = s.replace(LEAF_DIRECTIVE_LINE_RE, '');
  LEAF_DIRECTIVE_LINE_RE.lastIndex = 0;
  // 折叠空白
  s = s.replace(/\s+/g, ' ').trim();
  const snippet = s.length > snippetMax ? s.substring(0, snippetMax).trimEnd() : s;
  return { snippet: snippet || null, images };
}

/**
 * 计算用户对话题的操作权限
 * 权限检查逻辑：
 * 1. dashboard.topics 权限 → 版主/管理员，可操作所有
 * 2. 作者本人 → 可编辑/删除/关闭自己的话题
 *
 * @param {Object} params - 参数
 * @param {Object} params.permission - 权限服务实例
 * @param {Object} params.user - 当前用户
 * @param {Object} params.topic - 话题对象（需包含 userId, categoryId）
 * @returns {Promise<Object>} 权限对象
 */
async function getTopicPermissions({ permission, user, topic }) {
  // 未登录用户无任何操作权限
  if (!user) {
    return {
      canEdit: false,
      canDelete: false,
      canPin: false,
      canPinGlobal: false,
      canClose: false,
    };
  }

  const categoryContext = { categoryId: topic.categoryId };

  // 检查 dashboard.topics 权限（版主/管理员）
  const hasDashboard = await permission.hasPermission(
    user.id,
    'dashboard.topics',
    categoryContext
  );

  if (hasDashboard) {
    // 无分类限制的全局管理者可设置全站置顶；仅受限于部分版块的版主仅可版块置顶
    const managedCategories = await permission.getAllowedCategoryIds(user.id, 'dashboard.topics');
    return {
      canEdit: true,
      canDelete: true,
      canPin: true,
      canPinGlobal: managedCategories === null,
      canClose: true,
    };
  }

  // 检查是否是作者
  const isOwner = user.id === topic.userId;

  if (!isOwner) {
    // 非作者、非版主，无任何操作权限
    return {
      canEdit: false,
      canDelete: false,
      canPin: false,
      canPinGlobal: false,
      canClose: false,
    };
  }

  // 作者：检查各项权限（可能有 timeRange 等条件限制）
  const [canEdit, canDelete, canClose] = await Promise.all([
    permission.hasPermission(user.id, 'topic.update', categoryContext),
    permission.hasPermission(user.id, 'topic.delete', categoryContext),
    permission.hasPermission(user.id, 'topic.close', categoryContext),
  ]);

  return {
    canEdit,
    canDelete,
    canPin: false,  // 作者不能置顶，需要 dashboard.topics 权限
    canClose,
  };
}

export default async function topicRoutes(fastify, options) {
  // 浏览量聚合缓冲：避免热帖每次 GET 直接 UPDATE 触发行锁争用与 MVCC 膨胀
  const viewCountBuffer = new Map();
  let flushingViews = false;

  const flushViewCounts = async () => {
    if (flushingViews || viewCountBuffer.size === 0) return;
    flushingViews = true;
    const batch = Array.from(viewCountBuffer.entries());
    viewCountBuffer.clear();
    try {
      for (const [topicId, delta] of batch) {
        if (delta <= 0) continue;
        await db
          .update(topics)
          .set({
            viewCount: sql`${topics.viewCount} + ${delta}`,
            updatedAt: sql`${topics.updatedAt}`,
          })
          .where(eq(topics.id, topicId));
      }
    } catch (error) {
      fastify.log.error(error, '批量刷新话题浏览量失败');
    } finally {
      flushingViews = false;
    }
  };

  const viewFlushTimer = setInterval(flushViewCounts, 15000);
  viewFlushTimer.unref?.();
  fastify.addHook('onClose', async () => {
    clearInterval(viewFlushTimer);
    await flushViewCounts();
  });

  // 获取话题列表
  fastify.get(
    '/',
    {
      preHandler: [fastify.optionalAuth],
      schema: {
        tags: ['topics'],
        description: '分页和过滤获取话题列表',
        querystring: {
          type: 'object',
          properties: {
            page: { type: 'number', default: 1 },
            limit: { type: 'number', default: 20, maximum: 100 },
            categoryId: { type: 'number' },
            userId: { type: 'number' },
            tag: { type: 'string' },
            search: { type: 'string' },
            isPinned: { type: 'boolean' },
            isClosed: { type: 'boolean' },
            isDeleted: { type: 'boolean' },
            dashboard: { type: 'boolean', default: false },
            approvalStatus: {
              type: 'string',
              enum: ['pending', 'approved', 'rejected'],
            },
            sort: {
              type: 'string',
              enum: ['latest', 'popular', 'trending', 'newest'],
              default: 'latest',
            },
            sinceId: { type: 'number', description: '返回 id 大于此值的话题（用于轮询新话题）' },
            cursor: { type: 'string' },
          },
        },
      },
    },
    async (request, reply) => {
      const {
        categoryId,
        userId,
        tag,
        search,
        isPinned,
        isClosed,
        isDeleted,
        dashboard = false,
        approvalStatus,
        sort = 'latest',
        sinceId,
      } = request.query;

      // 根据排序模式动态决定游标字段
      let cursorKeys;
      if (sort === 'latest') {
        cursorKeys = ['isPinned', 'lastPostAt', 'id'];
      } else if (sort === 'newest') {
        cursorKeys = ['isPinned', 'createdAt', 'id'];
      } else {
        // popular / trending 等计算型排序不适合用游标，降级为纯 page 模式
        cursorKeys = false;
      }

      // 引入统一分页工具
      const paginator = createPaginator(request.query, { cursorKeys });

      // 构建基础查询条件
      const conditions = [];

      // 如果用户已登录，排除被拉黑用户的内容（双向检查）
      if (request.user) {
        const excludeUserIds = await getMutuallyBlockedUserIds(request.user.id);
        if (excludeUserIds.size > 0) {
          conditions.push(
            not(inArray(topics.userId, [...excludeUserIds]))
          );
        }
      }

      // 添加搜索条件（转义通配符，不区分大小写）
      if (search && search.trim()) {
        conditions.push(ilike(topics.title, `%${escapeLike(search.trim())}%`));
      }

      // 检查是否有管理分类和话题的全集权限通过穿透审核
      const canManageTopics = await fastify.permission.can(request, 'dashboard.topics', { categoryId: categoryId });

      // 非管理者不允许通过 isDeleted 查询已软删话题
      if (!canManageTopics && isDeleted === true) {
        return reply.code(403).send({ error: '无权限查看已删除的话题' });
      }

      // 是否处于后台管理上下文
      const isDashboard = dashboard && canManageTopics;

      // 后台管理上下文：应用 dashboard.topics 的分类限制
      if (isDashboard) {
        const manageCategoryIds = await fastify.permission.getAllowedCategories(request, 'dashboard.topics');
        if (manageCategoryIds !== null) {
          if (manageCategoryIds.length === 0) {
            return { items: [], page: paginator.page, limit: paginator.limit, total: 0 };
          }
          conditions.push(inArray(topics.categoryId, manageCategoryIds));
        }
      }

      if (isDeleted !== undefined) {
        // 明确指定查询已删除或未删除的话题
        conditions.push(eq(topics.isDeleted, isDeleted));
      } else if (!isDashboard) {
        // 前台默认不显示已删除的话题；后台管理上下文自动包含
        conditions.push(eq(topics.isDeleted, false));
      }

      // 前后台视角彻底分离：
      // - 后台管理上下文（isDashboard=true）：按 dashboard.topics 管辖分类展示全部审核状态与封禁用户话题
      // - 前台公共列表（isDashboard=false）：统一仅展示已过审内容与“当前登录作者本人的话题”，
      //   他人待审/被拒内容统一归口 /dashboard/moderation 处理，杜绝单版块版主跨版块越权与信息流污染
      const isOwnTopics = Boolean(userId && request.user && userId === request.user.id);

      if (!isDashboard && !isOwnTopics) {
        if (request.user) {
          conditions.push(
            or(
              eq(topics.approvalStatus, 'approved'),
              eq(topics.userId, request.user.id)
            )
          );
        } else {
          conditions.push(eq(topics.approvalStatus, 'approved'));
        }
      }

      // 过滤已封禁用户的话题（仅后台管理或具备全站 dashboard.users 权限查看特定用户主页时放行）
      const canViewBannedUsers =
        isDashboard ||
        (Boolean(userId) && (await fastify.permission.can(request, 'dashboard.users')));
      if (!canViewBannedUsers) {
        conditions.push(eq(users.isBanned, false));
      }

      // 添加筛选条件 - 包含子孙分类
      if (categoryId) {
        const categoryIds = await getCategoryWithDescendants(categoryId);
        if (categoryIds.length === 1) {
          conditions.push(eq(topics.categoryId, categoryId));
        } else {
          conditions.push(inArray(topics.categoryId, categoryIds));
        }
      }
      if (userId) {
        conditions.push(eq(topics.userId, userId));
        
        // 检查用户的内容可见性设置
        const [targetUser] = await db
          .select({ contentVisibility: users.contentVisibility })
          .from(users)
          .where(eq(users.id, userId))
          .limit(1);
        
        if (targetUser) {
          const isViewingSelf = request.user && request.user.id === userId;
          
          // 如果不是查看自己的内容，需要检查权限
          if (!isViewingSelf) {
            if (targetUser.contentVisibility === 'private') {
              // 仅自己可见，返回空结果
              return { items: [], page: paginator.page, limit: paginator.limit, total: 0 };
            } else if (targetUser.contentVisibility === 'authenticated' && !request.user) {
              // 需要登录才能查看，但用户未登录
              return { items: [], page: paginator.page, limit: paginator.limit, total: 0 };
            }
          }
        }
      }
      if (isPinned !== undefined) {
        conditions.push(eq(topics.isPinned, isPinned));
      }
      if (isClosed !== undefined) {
        conditions.push(eq(topics.isClosed, isClosed));
      }
      if (approvalStatus) {
        conditions.push(eq(topics.approvalStatus, approvalStatus));
      }
      if (sinceId) {
        conditions.push(gt(topics.id, sinceId));
      }

      // 统一经 visibilityService 计算当前用户可读分类（含祖先私有继承、allowedRoleIds 角色授权、管理者与 RBAC）
      const hierarchy = await loadCategoryHierarchy();
      const readableCategoryIds = await getReadableCategoryIds({
        request,
        permission: fastify.permission,
        includePrivateForManager: true,
        hierarchy,
      });

      if (readableCategoryIds.length === 0) {
        return { items: [], page: paginator.page, limit: paginator.limit, total: 0 };
      }
      conditions.push(inArray(topics.categoryId, readableCategoryIds));

      // 处理标签过滤：先获取 tagRecord，后面构建 query 时使用
      let tagRecord = null;
      if (tag) {
        [tagRecord] = await db
          .select({ id: tags.id })
          .from(tags)
          .where(eq(tags.slug, tag))
          .limit(1);

        if (!tagRecord) {
          // 标签不存在，返回空结果
          return { items: [], page: paginator.page, limit: paginator.limit, total: 0 };
        }
      }

      let query = db
        .select({
          id: topics.id,
          title: topics.title,
          slug: topics.slug,
          categoryId: topics.categoryId,
          categoryName: categories.name,
          categorySlug: categories.slug,
          categoryColor: categories.color,
          userId: topics.userId,
          username: users.username,
          userName: users.name,
          userAvatar: users.avatar,
          viewCount: topics.viewCount,
          postCount: topics.postCount,
          firstPostId: posts.id,
          firstPostLikeCount: sql`COALESCE(${posts.likeCount}, 0)`.mapWith(Number).as('firstPostLikeCount'),
          snippet: posts.rawContent,
          isPinned: topics.isPinned,
          pinScope: topics.pinScope,
          isClosed: topics.isClosed,
          isDeleted: topics.isDeleted,
          approvalStatus: topics.approvalStatus,
          acceptedPostId: topics.acceptedPostId,
          solvedAt: topics.solvedAt,
          slowModeSeconds: topics.slowModeSeconds,
          lastPostAt: topics.lastPostAt,
          createdAt: topics.createdAt,
          updatedAt: topics.updatedAt,
        })
        .from(topics)
        .innerJoin(categories, eq(topics.categoryId, categories.id))
        .innerJoin(users, eq(topics.userId, users.id))
        .leftJoin(
          posts,
          and(
            eq(posts.topicId, topics.id),
            eq(posts.postNumber, 1),
            eq(posts.isDeleted, false)
          )
        );

      // 如果有标签过滤，添加 join 和条件
      if (tagRecord) {
        query = query.innerJoin(topicTags, eq(topics.id, topicTags.topicId));
        conditions.push(eq(topicTags.tagId, tagRecord.id));
      }

      // 区分全局置顶与版块级置顶：首页/全局流仅置顶 pinScope='global'，版块页同时置顶版块置顶帖
      const isGlobalFeed = !categoryId && !isDashboard;
      const effectivePinnedExpr = isGlobalFeed
        ? sql`(${topics.isPinned} AND ${topics.pinScope} = 'global')`
        : topics.isPinned;

      // 处理 Cursor 模式下的分页 WHERE 条件
      // 游标条件独立存放，避免污染 conditions（conditions 还用于 count 查询）
      let cursorCondition = null;
      if (paginator.hasCursor && paginator.cursorData) {
        const cData = paginator.cursorData;
        if (sort === 'latest' && cData.id !== undefined && cData.isPinned !== undefined && cData.lastPostAt) {
           cursorCondition = or(
              lt(effectivePinnedExpr, cData.isPinned),
              and(
                 eq(effectivePinnedExpr, cData.isPinned),
                 lt(topics.lastPostAt, new Date(cData.lastPostAt))
              ),
              and(
                 eq(effectivePinnedExpr, cData.isPinned),
                 eq(topics.lastPostAt, new Date(cData.lastPostAt)),
                 lt(topics.id, cData.id)
              )
           );
        } else if (sort === 'newest' && cData.id !== undefined && cData.isPinned !== undefined && cData.createdAt) {
           cursorCondition = or(
              lt(effectivePinnedExpr, cData.isPinned),
              and(
                 eq(effectivePinnedExpr, cData.isPinned),
                 lt(topics.createdAt, new Date(cData.createdAt))
              ),
              and(
                 eq(effectivePinnedExpr, cData.isPinned),
                 eq(topics.createdAt, new Date(cData.createdAt)),
                 lt(topics.id, cData.id)
              )
           );
        }
      }

      // 统一应用所有条件（游标条件单独追加，不污染 conditions）
      const allConditions = cursorCondition
        ? [...conditions, cursorCondition]
        : conditions;
      query = query.where(and(...allConditions));

      // 应用排序
      if (sort === 'latest') {
        query = query.orderBy(desc(effectivePinnedExpr), desc(topics.lastPostAt), desc(topics.id));
      } else if (sort === 'newest') {
        query = query.orderBy(desc(effectivePinnedExpr), desc(topics.createdAt), desc(topics.id));
      } else if (sort === 'popular') {
        // 受欢迎排序：综合浏览量和回复数，不考虑时间衰减
        // 人气分数 = 浏览量 * 0.3 + 回复数 * 5
        // 回复数权重更高，因为回复代表更深度的互动
        query = query.orderBy(
          desc(effectivePinnedExpr),
          desc(sql`(${topics.viewCount} * 0.3 + ${topics.postCount} * 5)`)
        );
      } else if (sort === 'trending') {
        // 热门排序：综合考虑浏览量、回复数和时间衰减
        // 热度分数 = (浏览量 * 0.1 + 回复数 * 2) / (天数 + 2)^1.5
        // 这样可以让新话题有更高的权重，同时考虑互动程度
        query = query.orderBy(
          desc(effectivePinnedExpr),
          desc(sql`(
            (${topics.viewCount} * 0.1 + ${topics.postCount} * 2) / 
            POWER(EXTRACT(EPOCH FROM (NOW() - ${topics.createdAt})) / 86400 + 2, 1.5)
          )`)
        );
      }

      const results = await query.limit(paginator.fetchSize).offset(paginator.offset);

      // 获取所有用户ID以检查封禁状态
      const userIds = [...new Set(results.map(r => r.userId))];
      const bannedUsers = userIds.length > 0 
        ? await db.select({ id: users.id }).from(users).where(and(inArray(users.id, userIds), eq(users.isBanned, true)))
        : [];
      const bannedUserIds = new Set(bannedUsers.map(u => u.id));

      // 根据用户权限过滤敏感字段
      const finalResults = results.map((topic) => {
        // 如果用户被封禁且访问者不是具有用户管理权限的用户，隐藏头像
        if (bannedUserIds.has(topic.userId) && !canManageTopics) {
          topic.userAvatar = null;
        }

        // 管理员和版主可以看到所有字段
        if (canManageTopics) {
          return topic;
        }

        // 话题作者可以看到自己话题的审核状态，但不能看到 isDeleted
        if (request.user && topic.userId === request.user.id) {
          const { isDeleted, ...topicWithoutDeleted } = topic;
          return topicWithoutDeleted;
        }

        // 普通用户不能看到 isDeleted 和 approvalStatus
        const { isDeleted, approvalStatus, ...topicWithoutSensitive } = topic;
        return topicWithoutSensitive;
      });

      // 批量获取用户增强数据（头像框、勋章等）
      if (finalResults.length > 0) {
        // 构建临时用户对象列表用于 enrichment
        // 注意：我们为每个 userId 创建新对象，enricher 会修改这些对象
        const usersToEnrich = finalResults.map(topic => ({
            id: topic.userId,
        }));

        await userEnricher.enrichMany(usersToEnrich, { request });

        // 将 enrich 后的数据同步回 results
        const enrichedUserMap = new Map(usersToEnrich.map(u => [u.id, u]));

        finalResults.forEach(topic => {
            const enrichedUser = enrichedUserMap.get(topic.userId);
            if (enrichedUser) {
                topic.userAvatarFrame = enrichedUser.avatarFrame;
            }
        });
      }

      // 批量获取当前用户对首帖的点赞状态与标签
      let likedFirstPostIds = new Set();
      let topicTagsMap = new Map();
      if (finalResults.length > 0) {
        const topicIds = finalResults.map((t) => t.id);
        const firstPostIds = finalResults.map((t) => t.firstPostId).filter(Boolean);

        const [likedRows, tagRows] = await Promise.all([
          request.user && firstPostIds.length > 0
            ? db
                .select({ postId: likes.postId })
                .from(likes)
                .where(and(eq(likes.userId, request.user.id), inArray(likes.postId, firstPostIds)))
            : Promise.resolve([]),
          db
            .select({
              topicId: topicTags.topicId,
              id: tags.id,
              name: tags.name,
              slug: tags.slug,
            })
            .from(topicTags)
            .innerJoin(tags, eq(topicTags.tagId, tags.id))
            .where(inArray(topicTags.topicId, topicIds)),
        ]);

        likedFirstPostIds = new Set(likedRows.map((l) => l.postId));
        for (const row of tagRows) {
          if (!topicTagsMap.has(row.topicId)) topicTagsMap.set(row.topicId, []);
          topicTagsMap.get(row.topicId).push({ id: row.id, name: row.name, slug: row.slug });
        }
      }
      finalResults.forEach((t) => {
        if (isGlobalFeed) {
          t.isPinned = Boolean(t.isPinned && t.pinScope === 'global');
        }
        t.categoryIsPrivate = hierarchy.isEffectivelyPrivate(t.categoryId);
        t.isFirstPostLiked = t.firstPostId ? likedFirstPostIds.has(t.firstPostId) : false;
        t.tags = topicTagsMap.get(t.id) || [];
        const { snippet, images } = analyzeFirstPostContent(t.snippet);
        t.snippet = snippet;
        t.images = images;
      });

      // 获取总数，使用相同的过滤条件
      // 复用 conditions（已包含 tag 条件）和相同的 join 结构
      let countQuery = db
        .select({ count: count() })
        .from(topics)
        .innerJoin(categories, eq(topics.categoryId, categories.id))
        .innerJoin(users, eq(topics.userId, users.id));

      if (tagRecord) {
        countQuery = countQuery.innerJoin(topicTags, eq(topics.id, topicTags.topicId));
      }

      // 分页处理：提取游标并裁剪探测数据
      const { items, nextCursor } = paginator.paginate(finalResults);

      // 非游标模式下查询总数
      let total = 0;
      if (!paginator.hasCursor) {
        countQuery = countQuery.where(and(...conditions));
        const [{ count: totalCount }] = await countQuery;
        total = Number(totalCount);
      }

      return {
        items,
        page: paginator.page,
        limit: paginator.limit,
        total,
        nextCursor: nextCursor || undefined,
      };
    }
  );

  // 获取单个话题
  fastify.get(
    '/:id',
    {
      preHandler: [fastify.optionalAuth],
      schema: {
        tags: ['topics'],
        description: '根据ID获取话题',
        params: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'number' },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;

      // 初筛仅用于允许加载可能已软删的话题行，真实管理权限在获取 categoryId 后严格按分类作用域重新判定
      const hasAnyTopicManage = await fastify.permission.can(request, 'dashboard.topics');

      // 构建查询条件：仅具备任意话题管理权限者初筛可读取软删行，随后二次校验该分类管理权
      const conditions = [eq(topics.id, id)];
      if (!hasAnyTopicManage) {
        conditions.push(eq(topics.isDeleted, false));
      }

      const [topic] = await db
        .select({
          id: topics.id,
          title: topics.title,
          slug: topics.slug,
          categoryId: topics.categoryId,
          categoryName: categories.name,
          categoryColor: categories.color,
          categorySlug: categories.slug,
          categoryIsPrivate: categories.isPrivate,
          userId: topics.userId,
          username: users.username,
          userName: users.name,
          userAvatar: users.avatar,
          userIsBanned: users.isBanned,
          viewCount: topics.viewCount,
          // 注意：likeCount 已从 topics 表移除，通过 firstPostLikeCount 获取
          postCount: topics.postCount,
          isPinned: topics.isPinned,
          pinScope: topics.pinScope,
          isClosed: topics.isClosed,
          isDeleted: topics.isDeleted,
          approvalStatus: topics.approvalStatus,
          acceptedPostId: topics.acceptedPostId,
          solvedAt: topics.solvedAt,
          slowModeSeconds: topics.slowModeSeconds,
          lastPostAt: topics.lastPostAt,
          createdAt: topics.createdAt,
          updatedAt: topics.updatedAt,
        })
        .from(topics)
        .innerJoin(categories, eq(topics.categoryId, categories.id))
        .innerJoin(users, eq(topics.userId, users.id))
        .where(and(...conditions))
        .limit(1);

      if (!topic) {
        return reply.code(404).send({ error: '话题不存在' });
      }

      const isAuthor = request.user && request.user.id === topic.userId;

      // 统一经 visibilityService 校验分类访问权（含祖先私有继承、allowedRoleIds 角色授权、管理者与 RBAC topic.read）
      const categoryAccess = await checkCategoryAccess({
        categoryId: topic.categoryId,
        user: request.user ?? null,
        permission: fastify.permission,
      });

      // 严格按话题所属分类确定当前用户对该话题的管理权限（防止单版块版主跨版块越权）
      const canManageTopics = Boolean(categoryAccess.canManageTopics);

      if (!categoryAccess.allowed) {
        return reply.code(404).send({ error: '话题不存在' });
      }

      // 软删除话题仅限所属分类具备 dashboard.topics 权限的版主/管理员查看
      if (topic.isDeleted && !canManageTopics) {
        return reply.code(404).send({ error: '话题不存在' });
      }

      // 同步有效私有状态（包含祖先私有继承），供前端面包屑/徽章展示锁标识
      topic.categoryIsPrivate = categoryAccess.effectiveIsPrivate;

      // 检查访问权限：待审核或已拒绝的话题只有该分类版主/管理员或作者本人可以访问
      if (topic.approvalStatus !== 'approved' && !canManageTopics && !isAuthor) {
        return reply.code(404).send({ error: '话题不存在' });
      }

      // 缓冲累加浏览量（每 15 秒批量落库，避免热帖行锁争用）
      viewCountBuffer.set(id, (viewCountBuffer.get(id) || 0) + 1);

      // 并行获取首贴和最后回复
      const [firstPostResult, lastPostResult] = await Promise.all([
        // 获取首贴（话题内容）
        db.select({
          id: posts.id,
          content: posts.content,
          editCount: posts.editCount,
          editedAt: posts.editedAt,
          likeCount: posts.likeCount,
        })
        .from(posts)
        .where(
          and(
            eq(posts.topicId, id),
            eq(posts.postNumber, 1),
            ...(canManageTopics ? [] : [eq(posts.isDeleted, false)])
          )
        )
        .limit(1),

        // 获取最后一条回复以确定最大楼层号
        db.select({
          postNumber: posts.postNumber,
        })
        .from(posts)
        .where(and(eq(posts.topicId, id), eq(posts.isDeleted, false)))
        .orderBy(desc(posts.postNumber))
        .limit(1)
      ]);

      const firstPost = firstPostResult[0];
      const lastPost = lastPostResult[0];

      const authorInfo = { id: topic.userId };

      // 构建并行查询数组 - 使用静态结构以避免索引错位
      // 对于不满足条件的情况，返回 Promise.resolve([])
      const [
        topicTagsList,
        // eslint-disable-next-line no-unused-vars
        _enrichResult,
        likeResult,
        bookmarkResult,
        subscriptionResult,
        blockResult,
        topicPermissions
      ] = await Promise.all([
        // 0. 获取标签
        db.select({
          id: tags.id,
          name: tags.name,
          slug: tags.slug,
        })
        .from(topicTags)
        .innerJoin(tags, eq(topicTags.tagId, tags.id))
        .where(eq(topicTags.topicId, id)),
        
        // 1. 补充作者数据（头像框、勋章）
        userEnricher.enrich(authorInfo, { request }),

        // 2. 点赞状态
        (request.user && firstPost) 
          ? db.select().from(likes).where(and(eq(likes.userId, request.user.id), eq(likes.postId, firstPost.id))).limit(1)
          : Promise.resolve([]),

        // 3. 收藏状态
        request.user 
          ? db.select().from(bookmarks).where(and(eq(bookmarks.userId, request.user.id), eq(bookmarks.topicId, id))).limit(1)
          : Promise.resolve([]),

        // 4. 订阅状态
        request.user 
          ? db.select().from(subscriptions).where(and(eq(subscriptions.userId, request.user.id), eq(subscriptions.topicId, id))).limit(1)
          : Promise.resolve([]),

        // 5. 拉黑状态
        request.user
          ? isMutuallyBlocked(request.user.id, topic.userId)
          : Promise.resolve(false),

        // 6. 操作权限
        getTopicPermissions({
          permission: fastify.permission,
          user: request.user,
          topic,
        })
      ]);

      const isFirstPostLiked = likeResult.length > 0;
      const isBookmarked = bookmarkResult.length > 0;
      const subscriptionRow = subscriptionResult[0] || null;
      const rawSubscriptionLevel = subscriptionRow?.level || 'normal';
      const subscriptionLevel = rawSubscriptionLevel === 'tracking' ? 'normal' : rawSubscriptionLevel;
      const isSubscribed = subscriptionLevel === 'watching';
      const isBlockedUser = Boolean(blockResult);

      // 并行补充：首帖表情反应、已采纳最佳答案摘要
      const [reactionsMap, acceptedRows] = await Promise.all([
        firstPost ? getReactionsByPostIds([firstPost.id], request.user?.id ?? null) : Promise.resolve(new Map()),
        topic.acceptedPostId
          ? db
              .select({
                id: posts.id,
                postNumber: posts.postNumber,
                content: posts.content,
                createdAt: posts.createdAt,
                userId: posts.userId,
                username: users.username,
                userName: users.name,
                userAvatar: users.avatar,
              })
              .from(posts)
              .innerJoin(users, eq(posts.userId, users.id))
              .where(and(eq(posts.id, topic.acceptedPostId), eq(posts.isDeleted, false)))
              .limit(1)
          : Promise.resolve([]),
      ]);

      const firstPostReactions = firstPost ? reactionsMap.get(firstPost.id) || [] : [];
      const acceptedPost = acceptedRows[0] || null;

      // 受保护内容处理（:::protected{type="reply"} 等），复用统一权威脱敏服务
      const {
        content: topicContent,
        hasProtectedContent,
        hasReplied,
      } = await redactProtectedContent({
        content: firstPost?.content || '',
        topicId: id,
        userId: request.user?.id ?? null,
        isAuthor,
        canManage: canManageTopics,
      });

      // 若访问者为作者本人，查询是否存在尚未通过的 stage 编辑修订（用于前端回显“修改审核中”）
      let pendingRevision = null;
      if (request.user && request.user.id === topic.userId && fastify.moderation) {
        const pendingRows = await fastify.moderation.listPending({
          submittedBy: request.user.id,
          targetId: topic.id,
          targetTypes: ['topic'],
          mode: 'stage',
        });
        if (pendingRows.length > 0) {
          pendingRevision = {
            id: pendingRows[0].id,
            title: pendingRows[0].payload?.title ?? null,
            content: pendingRows[0].payload?.content ?? null,
            categoryId: pendingRows[0].payload?.categoryId ?? null,
            tags: Array.isArray(pendingRows[0].payload?.tags) ? pendingRows[0].payload.tags : null,
            createdAt: pendingRows[0].createdAt,
          };
        }
      }

      // 排除内部字段 userIsBanned，保留 categoryIsPrivate 供前台面包屑展示私有版块锁标识
      const { userIsBanned, ...safeTopicData } = topic;

      return {
        ...safeTopicData,
        content: topicContent,
        pendingRevision,
        hasProtectedContent,
        hasReplied,
        firstPostId: firstPost?.id,
        firstPostLikeCount: firstPost?.likeCount || 0,
        firstPostReactions,
        // 如果被封禁则覆盖头像
        userAvatar: shouldHideUserInfo({ isBanned: userIsBanned }, canManageTopics) ? null : safeTopicData.userAvatar,

        isFirstPostLiked,
        editCount: firstPost?.editCount || 0,
        editedAt: firstPost?.editedAt,
        lastPostNumber: lastPost?.postNumber || 1,
        acceptedPost,
        tags: topicTagsList,
        isBookmarked,
        isSubscribed,
        subscriptionLevel,
        userAvatarFrame: authorInfo.avatarFrame || null,
        userBadges: authorInfo.badges || [],
        userDisplayRole: authorInfo.displayRole || null,
        userDisplayRoles: authorInfo.displayRoles || [],
        isBlockedUser,
        // 操作权限
        ...topicPermissions,
      };
    }
  );

  // 创建话题
  fastify.post(
    '/',
    {
      preHandler: [
        fastify.authenticate,
        fastify.requireEmailVerification
      ],
      schema: {
        tags: ['topics'],
        description: '创建新话题',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          required: ['title', 'categoryId', 'content'],
          properties: {
            title: { type: 'string', minLength: 3, maxLength: 255 },
            categoryId: { type: 'number' },
            content: { type: 'string', minLength: 1, maxLength: 50000 },
            tags: { type: 'array', items: { type: 'string' }, maxItems: 5 },
          },
        },
      },
    },
    async (request, reply) => {
      const { title, categoryId, content, tags: tagNames } = request.body;

      // 验证分类是否存在
      const [category] = await db
        .select()
        .from(categories)
        .where(eq(categories.id, categoryId))
        .limit(1);
      if (!category) {
        return reply.code(404).send({ error: '分类不存在' });
      }

      // 检查私有分类访问权限（含祖先私有继承、allowedRoleIds 角色授权与管理者）
      const categoryAccess = await checkCategoryAccess({
        categoryId: category.id,
        user: request.user ?? null,
        permission: fastify.permission,
      });
      if (!categoryAccess.allowed) {
        return reply.code(403).send({ error: '没有权限在该私有分类中发帖' });
      }

      // 检查创建话题权限（带分类上下文）
      await fastify.permission.check(request, 'topic.create', {
        categoryId: category.id,
      });

      // 1. 先做内容审核前置决策（支持 off / risk_only / manual、RBAC 免审与自动预审），
      //    确保入库时直接带目标 approvalStatus，彻底消除“先 approved 入库再翻 pending”的瞬时曝光窗口
      const evalResult = await fastify.moderation.evaluate({
        targetType: 'topic',
        operation: 'create',
        request,
        context: { categoryId: category.id },
        content: `${title}\n${content}`,
      });
      if (evalResult.decision === 'reject') {
        return reply.code(400).send({
          error: evalResult.rejectReason || '话题内容未通过安全风控检测，请修改后重试',
        });
      }
      const initialApprovalStatus = evalResult.decision === 'review' ? 'pending' : 'approved';

      // 生成 slug，使用 5 位随机字符作为后缀，并限制总长度不超过 100
      const slug = generateSlug(title, { suffix: nanoid(5).toLowerCase(), maxLength: 100 });

      // 事务内原子创建话题、首帖、标签与待审队列项（杜绝入队失败留下孤儿 pending 话题）
      const requiresApproval = initialApprovalStatus === 'pending';
      const shouldIncrementTagCount = initialApprovalStatus === 'approved';
      const canUseTags =
        tagNames && tagNames.length > 0 ? await fastify.permission.can(request, 'tag.read') : false;
      const canCreateTags = canUseTags ? await fastify.permission.can(request, 'tag.create') : false;

      const { newTopic, firstPost, queuedModerationItem } = await db.transaction(async (tx) => {
        const [createdTopic] = await tx
          .insert(topics)
          .values({
            title,
            slug,
            categoryId,
            userId: request.user.id,
            approvalStatus: initialApprovalStatus,
            postCount: 1,
            highestPostNumber: 1,
            lastPostAt: new Date(),
          })
          .returning();

        // 绑定正文里的 ::poll{id} / ::lottery{id} / ::attachment{id} 到本话题，剥离非法/盗用引用
        const afterPolls = await bindPollsToTopic(createdTopic.id, content, request.user.id, tx);
        const afterLotteries = await bindLotteriesToTopic(createdTopic.id, afterPolls, request.user.id, tx);
        const cleanContent = await bindAttachmentsToTopic(createdTopic.id, afterLotteries, request.user.id, tx);

        // 创建首贴（与话题保持同一初始审核状态）
        const [createdFirstPost] = await tx
          .insert(posts)
          .values({
            topicId: createdTopic.id,
            userId: request.user.id,
            content: cleanContent,
            rawContent: cleanContent,
            postNumber: 1,
            approvalStatus: initialApprovalStatus,
          })
          .returning();

        // 处理标签（去重防止同话题重复绑定触发 23505；待审话题暂不递增公开 topicCount，首次审核通过时递增）
        if (canUseTags && tagNames && tagNames.length > 0) {
          const uniqueTagNames = [...new Set(tagNames.map((t) => String(t).trim()).filter(Boolean))];
          const boundTagIds = new Set();
          for (const tagName of uniqueTagNames) {
            const tagSlug = generateSlug(tagName, { maxLength: 50 });

            let [tag] = await tx
              .select()
              .from(tags)
              .where(or(eq(tags.slug, tagSlug), eq(tags.name, tagName)))
              .limit(1);

            if (!tag) {
              if (!canCreateTags) continue;
              [tag] = await tx
                .insert(tags)
                .values({
                  name: tagName,
                  slug: tagSlug,
                  topicCount: shouldIncrementTagCount ? 1 : 0,
                })
                .returning();
            } else if (!boundTagIds.has(tag.id)) {
              const tagPatch = {
                ...(tag.slug !== tagSlug && { slug: tagSlug }),
                ...(shouldIncrementTagCount && { topicCount: sql`${tags.topicCount} + 1` }),
              };
              if (Object.keys(tagPatch).length > 0) {
                await tx.update(tags).set(tagPatch).where(eq(tags.id, tag.id));
              }
            }

            if (!boundTagIds.has(tag.id)) {
              boundTagIds.add(tag.id);
              await tx.insert(topicTags).values({
                topicId: createdTopic.id,
                tagId: tag.id,
              }).onConflictDoNothing();
            }
          }
        }

        let queuedItem = null;
        if (requiresApproval) {
          queuedItem = await fastify.moderation.enqueueGate({
            targetType: 'topic',
            targetId: createdTopic.id,
            operation: 'create',
            submittedBy: request.user.id,
            scopeKey: `category:${category.id}`,
            triggerSource: evalResult.triggerSource || 'manual',
            riskSignals: evalResult.riskSignals || null,
            skipSetStatus: true,
            tx,
            snapshot: {
              title: createdTopic.title,
              excerpt: cleanContent || null,
              content: cleanContent || null,
              href: `/topic/${createdTopic.id}`,
              hrefLabel: '查看话题',
              meta: category.name ? [{ label: '分类', value: category.name }] : [],
            },
          });
        }

        return {
          newTopic: createdTopic,
          firstPost: createdFirstPost,
          queuedModerationItem: queuedItem,
        };
      });

      if (requiresApproval) {
        fastify.moderation.notifyItemCreated(queuedModerationItem);
        fastify.eventBus?.emit(EVENTS.TOPIC_PENDING, {
          id: newTopic.id,
          userId: newTopic.userId,
          title: newTopic.title,
          slug: newTopic.slug,
          categoryId: newTopic.categoryId,
          createdAt: newTopic.createdAt,
        });
      } else {
        // 直通发布：复用统一通过副作用（发 TOPIC_CREATED 事件 + 主帖 @mention 通知）
        await publishApprovedTopicEffects(fastify, newTopic.id);
      }

      const message = requiresApproval
        ? '您的话题已提交，等待审核后将公开显示'
        : '话题创建成功';

      return {
        topic: newTopic,
        firstPost,
        message,
        requiresApproval,
      };
    }
  );

  // 更新话题
  fastify.patch(
    '/:id',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['topics'],
        description: '更新话题（所有者或管理员）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'number' },
          },
        },
        body: {
          type: 'object',
          properties: {
            title: { type: 'string', minLength: 3, maxLength: 255 },
            content: { type: 'string', minLength: 1, maxLength: 50000 },
            categoryId: { type: 'number' },
            tags: { type: 'array', items: { type: 'string' }, maxItems: 5 },
            isPinned: { type: 'boolean' },
            pinScope: { type: 'string', enum: ['global', 'category'] },
            isClosed: { type: 'boolean' },
            slowModeSeconds: { type: 'integer', minimum: 0, maximum: 86400 },
            editReason: { type: 'string', maxLength: 255 },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;

      const [topic] = await db
        .select()
        .from(topics)
        .where(eq(topics.id, id))
        .limit(1);

      if (!topic) {
        return reply.code(404).send({ error: '话题不存在' });
      }

      // 检查更新权限：版主/管理员 或 作者本人
      const hasDashboardAccess = await fastify.permission.can(request, 'dashboard.topics', {
        categoryId: topic.categoryId,
      });
      const isOwner = request.user.id === topic.userId;

      if (topic.isDeleted && !hasDashboardAccess) {
        return reply.code(404).send({ error: '话题不存在' });
      }

      if (!hasDashboardAccess && !isOwner) {
        return reply.code(403).send({ error: '没有权限编辑此话题' });
      }

      // 作者编辑自己的话题，需要检查 topic.update 权限（可能有 timeRange 等条件）
      if (!hasDashboardAccess && isOwner) {
        await fastify.permission.check(request, 'topic.update', {
          categoryId: topic.categoryId,
        });
      }

      // 变更分类时校验目标分类存在、非私有（或具管理权）且具备目标分类发帖权限
      if (request.body.categoryId !== undefined && request.body.categoryId !== topic.categoryId) {
        const [targetCategory] = await db
          .select()
          .from(categories)
          .where(eq(categories.id, request.body.categoryId))
          .limit(1);
        if (!targetCategory) {
          return reply.code(404).send({ error: '目标分类不存在' });
        }
        const targetAccess = await checkCategoryAccess({
          categoryId: targetCategory.id,
          user: request.user ?? null,
          permission: fastify.permission,
        });
        if (!targetAccess.allowed) {
          return reply.code(403).send({ error: '没有权限将话题移动到该私有分类' });
        }
        if (!targetAccess.isManager) {
          await fastify.permission.check(request, 'topic.create', {
            categoryId: targetCategory.id,
          });
        }
      }

      // 置顶/置顶范围/慢速模式均需要 dashboard.topics 权限（版主/管理员）
      if (
        request.body.isPinned !== undefined ||
        request.body.pinScope !== undefined ||
        request.body.slowModeSeconds !== undefined
      ) {
        await fastify.permission.check(request, 'dashboard.topics', {
          categoryId: topic.categoryId,
        });

        if (request.body.isPinned !== undefined || request.body.pinScope !== undefined) {
          const managedCategories = await fastify.permission.getAllowedCategories(request, 'dashboard.topics');
          const canPinGlobal = managedCategories === null;
          if (request.body.pinScope === 'global' && !canPinGlobal) {
            return reply.code(403).send({ error: '仅全站管理者可设置全站置顶，请选择版块置顶' });
          }
          if (request.body.isPinned === true && request.body.pinScope === undefined && !canPinGlobal) {
            request.body.pinScope = 'category';
          }
        }
      }

      // 关闭话题：版主可关闭，或作者具备 topic.close 权限
      if (request.body.isClosed !== undefined && !hasDashboardAccess) {
        if (!isOwner) {
          return reply.code(403).send({ error: '没有权限关闭此话题' });
        }
        await fastify.permission.check(request, 'topic.close', {
          categoryId: topic.categoryId,
        });
      }

      // 准备话题更新（排除内容、标签和编辑原因，它们需要特殊处理）
      const { content, tags: tagNames, editReason, ...topicUpdates } = request.body;
      const updates = { ...topicUpdates };
      const previousStatus = topic.approvalStatus;
      const hasUgcEdit = Boolean(
        request.body.title ||
        content !== undefined ||
        tagNames !== undefined ||
        (request.body.categoryId !== undefined && request.body.categoryId !== topic.categoryId)
      );
      const effectiveCategoryId = request.body.categoryId ?? topic.categoryId;

      // 查询目标分类名（用于审核快照与 scopeKey，兼容同次修改 categoryId）
      const [topicCategory] = await db
        .select({ name: categories.name })
        .from(categories)
        .where(eq(categories.id, effectiveCategoryId))
        .limit(1);

      // 复用标签同步辅助函数（normal edit 与 stage edit 共用，避免 stage 编辑丢弃标签变更）
      const syncTopicTagsIfProvided = async (
        executor,
        shouldIncrementCount,
        priorApprovalStatus = previousStatus
      ) => {
        if (tagNames === undefined) return;
        const canUseTags = await fastify.permission.can(request, 'tag.read');
        if (!canUseTags) return;

        const currentTags = await executor
          .select({ tagId: topicTags.tagId })
          .from(topicTags)
          .where(eq(topicTags.topicId, id));
        const currentTagIds = currentTags.map((t) => t.tagId);

        if (currentTagIds.length > 0) {
          await executor.delete(topicTags).where(eq(topicTags.topicId, id));
          if (priorApprovalStatus === 'approved') {
            for (const tagId of currentTagIds) {
              await executor
                .update(tags)
                .set({ topicCount: sql`GREATEST(${tags.topicCount} - 1, 0)` })
                .where(eq(tags.id, tagId));
            }
          }
        }

        if (tagNames.length > 0) {
          const canCreateTags = await fastify.permission.can(request, 'tag.create');
          const uniqueTagNames = [...new Set(tagNames.map((t) => String(t).trim()).filter(Boolean))];
          const boundTagIds = new Set();
          for (const tagName of uniqueTagNames) {
            const tagSlug = generateSlug(tagName, { maxLength: 50 });
            let [tag] = await executor
              .select()
              .from(tags)
              .where(or(eq(tags.slug, tagSlug), eq(tags.name, tagName)))
              .limit(1);

            if (!tag) {
              if (!canCreateTags) continue;
              [tag] = await executor
                .insert(tags)
                .values({
                  name: tagName,
                  slug: tagSlug,
                  topicCount: shouldIncrementCount ? 1 : 0,
                })
                .returning();
            } else if (!boundTagIds.has(tag.id)) {
              const patch = {
                ...(tag.slug !== tagSlug && { slug: tagSlug }),
                ...(shouldIncrementCount && { topicCount: sql`${tags.topicCount} + 1` }),
              };
              if (Object.keys(patch).length > 0) {
                await executor.update(tags).set(patch).where(eq(tags.id, tag.id));
              }
            }

            if (!boundTagIds.has(tag.id)) {
              boundTagIds.add(tag.id);
              await executor.insert(topicTags).values({
                topicId: id,
                tagId: tag.id,
              }).onConflictDoNothing();
            }
          }
        }
      };

      // 非管理者编辑标题或正文时，走三层审核决策引擎：
      // - 已过审话题编辑命中审核 → stage 暂存修订（线上继续展示原内容，审核台展示新旧 Diff，通过后再覆写）
      // - 被拒/待审话题编辑重提命中审核 → gate 行门禁（保持 pending）
      // - 被拒话题编辑重提但审核关闭/获免审（decision==='approve'）→ 直接翻回 approved 并补发首次发布副作用
      let nextApprovalStatus = null;
      let evalResult = null;

      if (isOwner && !hasDashboardAccess && hasUgcEdit) {
        const operation = previousStatus === 'rejected' ? 'resubmit' : 'edit';
        evalResult = await fastify.moderation.evaluate({
          targetType: 'topic',
          operation,
          request,
          context: { categoryId: effectiveCategoryId },
          content: `${request.body.title || topic.title}\n${content ?? ''}`,
        });

        if (evalResult.decision === 'reject') {
          return reply.code(400).send({
            error: evalResult.rejectReason || '修改内容未通过安全风控检测，请修改后重试',
          });
        }

        // 已过审话题的编辑命中审核 → stage 暂存，不把线上已发布话题打回隐藏
        if (evalResult.decision === 'review' && previousStatus === 'approved') {
          const [firstPost] = await db
            .select()
            .from(posts)
            .where(and(eq(posts.topicId, id), eq(posts.postNumber, 1)))
            .limit(1);

          const nextTitle = request.body.title || topic.title;
          const nextContent = content !== undefined ? content : (firstPost?.content ?? '');

          // 仅允许与 UGC 无关的开关属性（如 isClosed）即时生效；
          // title / content / categoryId / tags 统一纳入 stage 暂存，防止审核驳回后残留违规标签或版块移动
          const nonUgcUpdates = { ...topicUpdates };
          delete nonUgcUpdates.title;
          delete nonUgcUpdates.categoryId;
          let latestTopic = topic;
          if (Object.keys(nonUgcUpdates).length > 0) {
            const [patched] = await db
              .update(topics)
              .set(nonUgcUpdates)
              .where(eq(topics.id, id))
              .returning();
            if (patched) latestTopic = patched;
          }

          const hasCategoryChange =
            request.body.categoryId !== undefined && request.body.categoryId !== topic.categoryId;
          const canUseTagsForStage =
            tagNames !== undefined ? await fastify.permission.can(request, 'tag.read') : false;
          const canCreateTagsForStage = canUseTagsForStage
            ? await fastify.permission.can(request, 'tag.create')
            : false;
          const normalizedStageTags =
            canUseTagsForStage && Array.isArray(tagNames)
              ? [...new Set(tagNames.map((t) => String(t).trim()).filter(Boolean))]
              : undefined;

          const [origCategoryRow, currentTagRows] = await Promise.all([
            hasCategoryChange
              ? db
                  .select({ name: categories.name })
                  .from(categories)
                  .where(eq(categories.id, topic.categoryId))
                  .limit(1)
              : Promise.resolve([]),
            normalizedStageTags !== undefined
              ? db
                  .select({ name: tags.name })
                  .from(topicTags)
                  .innerJoin(tags, eq(topicTags.tagId, tags.id))
                  .where(eq(topicTags.topicId, id))
              : Promise.resolve([]),
          ]);

          const diffBefore = {
            标题: topic.title,
            正文: firstPost?.content ?? '',
          };
          const diffAfter = {
            标题: nextTitle,
            正文: nextContent,
          };
          if (hasCategoryChange) {
            diffBefore.分类 = origCategoryRow[0]?.name || `#${topic.categoryId}`;
            diffAfter.分类 = topicCategory?.name || `#${effectiveCategoryId}`;
          }
          if (normalizedStageTags !== undefined) {
            diffBefore.标签 = currentTagRows.map((r) => r.name).join(', ') || '（无）';
            diffAfter.标签 = normalizedStageTags.join(', ') || '（无）';
          }

          await fastify.moderation.stageChange({
            targetType: 'topic',
            targetId: id,
            operation: 'edit',
            submittedBy: request.user.id,
            scopeKey: `category:${topic.categoryId}`,
            triggerSource: evalResult.triggerSource || 'manual',
            riskSignals: evalResult.riskSignals || null,
            payload: {
              title: request.body.title || undefined,
              content: content !== undefined ? content : undefined,
              categoryId: hasCategoryChange ? request.body.categoryId : undefined,
              tags: normalizedStageTags,
              canCreateTags: normalizedStageTags !== undefined ? canCreateTagsForStage : undefined,
              editReason: editReason || null,
              editorId: request.user.id,
            },
            snapshot: {
              title: nextTitle,
              excerpt: nextContent || nextTitle,
              content: nextContent,
              href: `/topic/${id}`,
              hrefLabel: '查看话题',
              diff: {
                kind: 'fields',
                before: diffBefore,
                after: diffAfter,
              },
              meta: [
                ...(topicCategory?.name ? [{ label: '分类', value: topicCategory.name }] : []),
                { label: '变更类型', value: '已过审内容修订（线上保留旧版）' },
              ],
            },
          });

          await fastify.oplog.add({
            action: 'edit_resubmit',
            targetType: 'topic',
            targetId: id,
            moderatorId: request.user.id,
            previousStatus,
            newStatus: 'approved',
            metadata: { note: '已批准话题编辑暂存待审（线上保持原版可见）' },
            ip: request.ip,
            targetLabel: nextTitle,
          });

          return {
            topic: latestTopic,
            pendingRevision: true,
            requiresApproval: true,
            message: '您的修改已提交审核，审核通过前仍展示原内容',
          };
        }

        // 未过审（pending / rejected）话题重提：
        // - 已进入 pending 人工队列的话题，作者修改后一律维持 pending 并刷新待审快照（防止改词绕过人工复核）
        // - 被拒（rejected）话题重提：仍需审核则转 pending，审核已关闭或获免审则直接放行避免卡死
        if (
          previousStatus === 'pending' ||
          (previousStatus === 'rejected' && evalResult.decision === 'review')
        ) {
          updates.approvalStatus = 'pending';
          nextApprovalStatus = 'pending';
        } else if (previousStatus === 'rejected' && evalResult.decision === 'approve') {
          updates.approvalStatus = 'approved';
          nextApprovalStatus = 'approved';
        }
      }

      // 如果标题变更，更新 slug，并限制总长度不超过 100
      if (request.body.title) {
        updates.slug = generateSlug(request.body.title, { suffix: topic.id, maxLength: 100 });
      }

      // 事务行锁保护审核状态跃迁（pending/rejected）与计数同步，防并发审批/重提双计或覆盖
      const txResult = await db.transaction(async (tx) => {
        const [lockedTopic] = await tx
          .select()
          .from(topics)
          .where(eq(topics.id, id))
          .for('update')
          .limit(1);

        if (!lockedTopic || (lockedTopic.isDeleted && !hasDashboardAccess)) {
          return { notFound: true };
        }

        if (nextApprovalStatus && lockedTopic.approvalStatus !== previousStatus) {
          return { conflict: true };
        }

        const updateWhere =
          nextApprovalStatus === 'approved'
            ? and(eq(topics.id, id), eq(topics.approvalStatus, 'rejected'))
            : eq(topics.id, id);

        const [updatedTopic] = await tx
          .update(topics)
          .set(updates)
          .where(updateWhere)
          .returning();

        if (!updatedTopic) {
          return { conflict: true };
        }

        let finalFirstPostContent = null;
        let firstPostBeforeEdit = null;
        let firstPostId = null;

        if (content !== undefined) {
          const [firstPost] = await tx
            .select()
            .from(posts)
            .where(and(eq(posts.topicId, id), eq(posts.postNumber, 1)))
            .limit(1);

          if (firstPost) {
            firstPostId = firstPost.id;
            firstPostBeforeEdit = firstPost.content;

            const afterPolls = await bindPollsToTopic(id, content, lockedTopic.userId, tx);
            const afterLotteries = await bindLotteriesToTopic(id, afterPolls, lockedTopic.userId, tx);
            const cleanContent = await bindAttachmentsToTopic(id, afterLotteries, lockedTopic.userId, tx);
            finalFirstPostContent = cleanContent;

            const postUpdates = {
              content: cleanContent,
              rawContent: cleanContent,
              editedAt: new Date(),
              editCount: sql`${posts.editCount} + 1`,
              ...(nextApprovalStatus ? { approvalStatus: nextApprovalStatus } : {}),
            };

            await tx
              .update(posts)
              .set(postUpdates)
              .where(eq(posts.id, firstPost.id));
          }
        } else if (nextApprovalStatus) {
          // 仅修改标题重提/放行时，同步更新首帖审核状态，避免首帖滞留在 rejected
          await tx
            .update(posts)
            .set({ approvalStatus: nextApprovalStatus })
            .where(and(eq(posts.topicId, id), eq(posts.postNumber, 1)));
        }

        // 同步标签（按最终审核状态决定是否计入公开 topicCount）
        const finalApproved = (nextApprovalStatus || lockedTopic.approvalStatus) === 'approved';
        await syncTopicTagsIfProvided(tx, finalApproved, lockedTopic.approvalStatus);

        // 若被拒话题直接放行（未改动标签时需补增原有标签计数），同一事务内完成防双增
        if (nextApprovalStatus === 'approved' && tagNames === undefined) {
          await incrementTopicTagCountsInTx(tx, id);
        }

        let queuedItem = null;
        if (nextApprovalStatus === 'pending') {
          queuedItem = await fastify.moderation.enqueueGate({
            targetType: 'topic',
            targetId: id,
            operation: previousStatus === 'rejected' ? 'resubmit' : 'create',
            submittedBy: request.user.id,
            scopeKey: `category:${effectiveCategoryId}`,
            triggerSource: evalResult?.triggerSource || 'resubmit',
            riskSignals: evalResult?.riskSignals || null,
            skipSetStatus: true,
            tx,
            snapshot: {
              title: request.body.title || topic.title,
              excerpt: finalFirstPostContent ?? content ?? null,
              content: finalFirstPostContent ?? content ?? null,
              href: `/topic/${id}`,
              hrefLabel: '查看话题',
              meta: topicCategory?.name ? [{ label: '分类', value: topicCategory.name }] : [],
            },
          });
        }

        return {
          updatedTopic,
          finalFirstPostContent,
          firstPostBeforeEdit,
          firstPostId,
          didTransitionToApproved: nextApprovalStatus === 'approved',
          queuedModerationItem: queuedItem,
        };
      });

      if (txResult.notFound) {
        return reply.code(404).send({ error: '话题不存在' });
      }
      if (txResult.conflict) {
        return reply.code(409).send({ error: '话题审核状态已变更，请刷新后重试' });
      }

      const {
        updatedTopic,
        finalFirstPostContent,
        firstPostBeforeEdit,
        firstPostId,
        didTransitionToApproved,
      } = txResult;

      if (content !== undefined && firstPostId) {
        await recordPostRevision({
          postId: firstPostId,
          topicId: id,
          editorId: request.user.id,
          previousTitle: topic.title,
          newTitle: request.body.title || topic.title,
          previousContent: firstPostBeforeEdit,
          newContent: finalFirstPostContent,
          reason: editReason || null,
        }).catch((revErr) => fastify.log.error(revErr, '记录话题编辑历史失败'));
      }

      // 管理者直接编辑话题时：
      // - 仅取消冲突的 stage 修订草稿（绝不取消首次待审的 gate 队列项，防止待审话题变成孤儿数据）
      // - 若该话题自身仍处于 pending（gate 待审），同步刷新队列快照以反映管理者编辑后的最新标题/正文
      if (hasDashboardAccess && hasUgcEdit && fastify.moderation) {
        await fastify.moderation
          .cancelPending({
            targetType: 'topic',
            targetId: id,
            mode: 'stage',
            reason: '管理员已直接编辑该话题',
          })
          .catch((err) => fastify.log.warn(err, '[内容审核] 取消冲突的话题待审修订失败'));

        if (updatedTopic.approvalStatus === 'pending') {
          const snapshotPatch = { title: updatedTopic.title };
          if (finalFirstPostContent !== null) {
            snapshotPatch.excerpt = finalFirstPostContent;
            snapshotPatch.content = finalFirstPostContent;
          }
          await fastify.moderation
            .updatePendingItem({
              targetType: 'topic',
              targetId: id,
              scopeKey: `category:${effectiveCategoryId}`,
              snapshotPatch,
            })
            .catch((err) => fastify.log.warn(err, '[内容审核] 刷新待审话题快照失败'));
        }
      }

      // 变更分类时（即使无 UGC 编辑），同步更新待审话题及其待审回复的 scopeKey，防止版主分权作用域错位
      if (
        request.body.categoryId !== undefined &&
        request.body.categoryId !== topic.categoryId
      ) {
        await syncTopicModerationScope(fastify, {
          topicId: id,
          categoryId: effectiveCategoryId,
          includeTopic: true,
        });
      }

      // 仅当本次事务原子完成 rejected -> approved 跃迁时触发首次发布副作用
      if (didTransitionToApproved) {
        await publishApprovedTopicEffects(fastify, id);
      }

      // 记录审核日志与通知事件（入队已在事务内原子完成）
      if (nextApprovalStatus === 'pending') {
        await fastify.oplog.add({
          action: 'resubmit',
          targetType: 'topic',
          targetId: id,
          moderatorId: request.user.id,
          previousStatus,
          newStatus: 'pending',
          metadata: { note: '被拒绝或待审的话题编辑后重新提交审核' },
          ip: request.ip,
          targetLabel: request.body.title || topic.title,
        });

        fastify.moderation.notifyItemCreated(txResult.queuedModerationItem);

        fastify.eventBus?.emit(EVENTS.TOPIC_PENDING, {
          id: updatedTopic.id,
          userId: updatedTopic.userId,
          title: updatedTopic.title,
          slug: updatedTopic.slug,
          categoryId: updatedTopic.categoryId,
          createdAt: updatedTopic.createdAt,
        });
      }

      const requiresApproval = nextApprovalStatus === 'pending';
      const message = requiresApproval ? '话题已重新提交审核' : '话题更新成功';

      return {
        topic: updatedTopic,
        message,
        requiresApproval,
      };
    }
  );

  // 批量删除话题
  fastify.post(
    '/batch-delete',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['topics'],
        description: '批量删除话题（需要 dashboard.topics 权限）',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          required: ['ids'],
          properties: {
            ids: {
              type: 'array',
              items: { type: 'number' },
              minItems: 1,
              maxItems: 100,
            },
            permanent: { type: 'boolean', default: false },
          },
        },
      },
    },
    async (request, reply) => {
      const { ids, permanent = false } = request.body;

      // 批量操作需要 dashboard.topics 权限
      const { conditions } = await fastify.permission.check(request, 'dashboard.topics');

      // 彻底删除需要 allowPermanent 条件
      if (permanent && !conditions?.allowPermanent) {
        return reply.code(403).send({ error: '没有彻底删除的权限' });
      }

      // 查询所有待删除的话题（含 categoryId / isDeleted / approvalStatus 用于作用域校验与标签计数修正）
      const topicList = await db
        .select({
          id: topics.id,
          categoryId: topics.categoryId,
          isDeleted: topics.isDeleted,
          approvalStatus: topics.approvalStatus,
        })
        .from(topics)
        .where(inArray(topics.id, ids));

      if (topicList.length === 0) {
        return reply.code(404).send({ error: '未找到任何话题' });
      }

      // 校验分类作用域：版块级版主不可越权删除其他版块话题
      const allowedCategoryIds = await fastify.permission.getAllowedCategories(request, 'dashboard.topics');
      if (allowedCategoryIds !== null) {
        const allowedSet = new Set(allowedCategoryIds);
        const unauthorized = topicList.some((t) => !allowedSet.has(t.categoryId));
        if (unauthorized) {
          return reply.code(403).send({ error: '包含您无权管理的分类下的话题' });
        }
      }

      const existingIds = topicList.map((t) => t.id);
      const activeIds = topicList.filter((t) => !t.isDeleted).map((t) => t.id);

      // 在彻底删除清空 posts 表之前预查全部下属回复 ID，避免删后查空遗漏待审回复取消
      const childPostIds = (
        await db.select({ id: posts.id }).from(posts).where(inArray(posts.topicId, existingIds))
      ).map((p) => p.id);

      if (permanent) {
        // 先退还待开奖抽奖的冻结积分并清理附件文件
        await refundPendingLotteriesByTopicIds(existingIds, fastify.ledger);
        await deleteAttachmentsByTopicIds(existingIds, fastify.storage);

        // 彻底删除（事务内行锁复查最新状态，防止并发软删/审核导致标签计数偏差）
        await db.transaction(async (tx) => {
          const lockedTopics = await tx
            .select({
              id: topics.id,
              isDeleted: topics.isDeleted,
              approvalStatus: topics.approvalStatus,
            })
            .from(topics)
            .where(inArray(topics.id, existingIds))
            .for('update');

          const approvedActiveIds = lockedTopics
            .filter((t) => !t.isDeleted && t.approvalStatus === 'approved')
            .map((t) => t.id);

          // 1. 仅对「尚未软删且已过审」的话题扣减标签计数
          await decrementTopicTagCountsIfApprovedInTx(tx, approvedActiveIds);

          // 2. 删除相关数据
          await tx.delete(topicTags).where(inArray(topicTags.topicId, existingIds));
          await tx.delete(bookmarks).where(inArray(bookmarks.topicId, existingIds));
          await tx.delete(subscriptions).where(inArray(subscriptions.topicId, existingIds));
          await tx.delete(posts).where(inArray(posts.topicId, existingIds));

          // 3. 删除话题
          await tx.delete(topics).where(inArray(topics.id, existingIds));
        });
      } else {
        // 逻辑删除并同步扣减已过审话题的标签计数
        await db.transaction(async (tx) => {
          if (activeIds.length > 0) {
            const newlyDeleted = await tx
              .update(topics)
              .set({ isDeleted: true })
              .where(and(inArray(topics.id, activeIds), eq(topics.isDeleted, false)))
              .returning({ id: topics.id, approvalStatus: topics.approvalStatus });

            const newlyDeletedApprovedIds = newlyDeleted
              .filter((t) => t.approvalStatus === 'approved')
              .map((t) => t.id);
            await decrementTopicTagCountsIfApprovedInTx(tx, newlyDeletedApprovedIds);
          }
        });
      }

      const cancelReason = permanent ? '话题已批量彻底删除' : '话题已批量删除';
      await cancelTopicAndChildPostsModeration(fastify, existingIds, {
        topicReason: cancelReason,
        postReason: `所属${cancelReason}`,
        preQueriedChildPostIds: childPostIds,
      });

      return {
        message: permanent ? '话题已批量彻底删除' : '话题已批量删除',
        count: existingIds.length,
      };
    }
  );

  // 恢复已软删除的话题（仅具备 dashboard.topics 权限）
  fastify.post(
    '/:id/restore',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['topics'],
        description: '恢复已软删除的话题（需要 dashboard.topics 权限）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'number' },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const [topic] = await db
        .select({ id: topics.id, categoryId: topics.categoryId, isDeleted: topics.isDeleted })
        .from(topics)
        .where(eq(topics.id, id))
        .limit(1);

      if (!topic) {
        return reply.code(404).send({ error: '话题不存在' });
      }

      await fastify.permission.check(request, 'dashboard.topics', {
        categoryId: topic.categoryId,
      });

      if (!topic.isDeleted) {
        return { message: '话题未处于删除状态' };
      }

      await db.transaction(async (tx) => {
        const restored = await tx
          .update(topics)
          .set({ isDeleted: false })
          .where(and(eq(topics.id, id), eq(topics.isDeleted, true)))
          .returning({ id: topics.id, approvalStatus: topics.approvalStatus });

        // 仅对已过审的话题补回公开标签计数（pending/rejected 话题软删时未扣减，恢复时不递增）
        if (restored.length > 0 && restored[0].approvalStatus === 'approved') {
          await incrementTopicTagCountsInTx(tx, id);
        }
      });

      return { message: '话题已恢复' };
    }
  );

  // 删除话题
  fastify.delete(
    '/:id',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['topics'],
        description:
          '删除话题（默认逻辑删除，permanent=true 为彻底删除）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'number' },
          },
        },
        querystring: {
          type: 'object',
          properties: {
            permanent: { type: 'boolean', default: false },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const { permanent = false } = request.query;

      const [topic] = await db
        .select()
        .from(topics)
        .where(eq(topics.id, id))
        .limit(1);

      if (!topic) {
        return reply.code(404).send({ error: '话题不存在' });
      }

      // 检查删除权限：版主/管理员 或 作者本人
      const hasDashboardAccess = await fastify.permission.can(request, 'dashboard.topics', {
        categoryId: topic.categoryId,
      });
      const isOwner = request.user.id === topic.userId;

      if (!hasDashboardAccess && !isOwner) {
        return reply.code(403).send({ error: '没有权限删除此话题' });
      }

      // 作者删除自己的话题，需要检查 topic.delete 权限
      if (!hasDashboardAccess && isOwner) {
        await fastify.permission.check(request, 'topic.delete', {
          categoryId: topic.categoryId,
        });
      }

      // 彻底删除需要 allowPermanent 条件
      if (permanent) {
        const slug = hasDashboardAccess ? 'dashboard.topics' : 'topic.delete';
        const { conditions } = await fastify.permission.check(request, slug, {
          categoryId: topic.categoryId,
        });
        if (!conditions?.allowPermanent) {
          return reply
            .code(403)
            .send({ error: '没有彻底删除的权限' });
        }
      }

      if (permanent) {
        // 彻底删除：先退还待开奖抽奖冻结积分、清理附件存储对象，再在事务内删除 DB 数据
        await refundPendingLotteriesByTopicIds(id, fastify.ledger);
        await deleteAttachmentsByTopicIds(id, fastify.storage);

        const childPostIds = (
          await db.select({ id: posts.id }).from(posts).where(eq(posts.topicId, id))
        ).map((p) => p.id);

        await db.transaction(async (tx) => {
          const [lockedTopic] = await tx
            .select({
              id: topics.id,
              isDeleted: topics.isDeleted,
              approvalStatus: topics.approvalStatus,
            })
            .from(topics)
            .where(eq(topics.id, id))
            .for('update')
            .limit(1);

          if (lockedTopic && !lockedTopic.isDeleted && lockedTopic.approvalStatus === 'approved') {
            await decrementTopicTagCountsIfApprovedInTx(tx, [id]);
          }

          await tx.delete(topicTags).where(eq(topicTags.topicId, id));
          await tx.delete(bookmarks).where(eq(bookmarks.topicId, id));
          await tx.delete(subscriptions).where(eq(subscriptions.topicId, id));
          await tx.delete(posts).where(eq(posts.topicId, id));
          await tx.delete(topics).where(eq(topics.id, id));
        });

        await cancelTopicAndChildPostsModeration(fastify, [id], {
          topicReason: '话题已彻底删除',
          postReason: '所属话题已彻底删除',
          preQueriedChildPostIds: childPostIds,
        });

        return { message: '话题已彻底删除' };
      } else {
        const childPostIds = (
          await db.select({ id: posts.id }).from(posts).where(eq(posts.topicId, id))
        ).map((p) => p.id);

        // 逻辑删除（同步扣减已过审话题的标签计数，防重复扣减）
        await db.transaction(async (tx) => {
          await softDeleteTopicInTx(tx, id);
        });

        await cancelTopicAndChildPostsModeration(fastify, [id], {
          topicReason: '话题已删除',
          postReason: '所属话题已删除',
          preQueriedChildPostIds: childPostIds,
        });

        return { message: '话题删除成功' };
      }
    }
  );

  // 收藏话题
  fastify.post(
    '/:id/bookmark',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['topics'],
        description: '收藏话题',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'number' },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;

      const { visible } = await checkTopicVisibility({
        topicId: id,
        user: request.user,
        permission: fastify.permission,
      });
      if (!visible) {
        return reply.code(404).send({ error: '话题不存在' });
      }

      try {
        await db.insert(bookmarks).values({
          userId: request.user.id,
          topicId: id,
        });
      } catch (err) {
        if (err.code === '23505' || err.cause?.code === '23505') {
          return reply.code(400).send({ error: '话题已收藏' });
        }
        throw err;
      }

      return { message: '收藏成功' };
    }
  );

  // 取消收藏
  fastify.delete(
    '/:id/bookmark',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['topics'],
        description: '取消收藏话题',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'number' },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;

      await db
        .delete(bookmarks)
        .where(
          and(eq(bookmarks.userId, request.user.id), eq(bookmarks.topicId, id))
        );

      return { message: '取消收藏成功' };
    }
  );

  // 订阅话题
  fastify.post(
    '/:id/subscribe',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['topics'],
        description: '订阅话题通知',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'number' },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;

      const { visible } = await checkTopicVisibility({
        topicId: id,
        user: request.user,
        permission: fastify.permission,
      });
      if (!visible) {
        return reply.code(404).send({ error: '话题不存在' });
      }

      try {
        await db.insert(subscriptions).values({
          userId: request.user.id,
          topicId: id,
        });
      } catch (err) {
        if (err.code === '23505' || err.cause?.code === '23505') {
          return reply.code(400).send({ error: '已订阅该话题' });
        }
        throw err;
      }

      return { message: '订阅成功' };
    }
  );

  // 取消订阅
  fastify.delete(
    '/:id/subscribe',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['topics'],
        description: '取消订阅话题通知',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'number' },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;

      await db
        .delete(subscriptions)
        .where(
          and(
            eq(subscriptions.userId, request.user.id),
            eq(subscriptions.topicId, id)
          )
        );

      return { message: '取消订阅成功' };
    }
  );

  // 设置 3 级关注状态（watching | normal | muted）
  fastify.put(
    '/:id/subscription',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['topics'],
        description: '设置话题 3 级关注状态（watching / normal / muted）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'number' } },
        },
        body: {
          type: 'object',
          required: ['level'],
          properties: {
            level: { type: 'string', enum: ['watching', 'normal', 'muted'] },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const { level } = request.body;

      const { visible } = await checkTopicVisibility({
        topicId: id,
        user: request.user,
        permission: fastify.permission,
      });
      if (!visible) {
        return reply.code(404).send({ error: '话题不存在' });
      }

      if (level === 'normal') {
        await db
          .delete(subscriptions)
          .where(and(eq(subscriptions.userId, request.user.id), eq(subscriptions.topicId, id)));
      } else {
        await db
          .insert(subscriptions)
          .values({ userId: request.user.id, topicId: id, level })
          .onConflictDoUpdate({
            target: [subscriptions.userId, subscriptions.topicId],
            set: { level },
          });
      }

      return { level, isSubscribed: level === 'watching' };
    }
  );

  // Q&A：采纳最佳答案
  fastify.post(
    '/:id/accept-answer',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['topics'],
        description: '将指定回复标记为话题最佳答案（楼主或版主/管理员）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'number' } },
        },
        body: {
          type: 'object',
          required: ['postId'],
          properties: { postId: { type: 'number' } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const { postId } = request.body;

      const { visible, isAuthor, canManage } = await checkTopicVisibility({
        topicId: id,
        user: request.user,
        permission: fastify.permission,
      });
      if (!visible) {
        return reply.code(404).send({ error: '话题不存在' });
      }
      if (!isAuthor && !canManage) {
        return reply.code(403).send({ error: '仅楼主或版主可采纳最佳答案' });
      }

      const [targetPost] = await db
        .select({
          id: posts.id,
          topicId: posts.topicId,
          postNumber: posts.postNumber,
          isDeleted: posts.isDeleted,
          approvalStatus: posts.approvalStatus,
        })
        .from(posts)
        .where(eq(posts.id, postId))
        .limit(1);

      if (
        !targetPost ||
        targetPost.topicId !== id ||
        targetPost.postNumber <= 1 ||
        targetPost.isDeleted ||
        targetPost.approvalStatus !== 'approved'
      ) {
        return reply.code(400).send({ error: '该回复无法被设为最佳答案' });
      }

      const solvedAt = new Date();
      await db
        .update(topics)
        .set({ acceptedPostId: postId, solvedAt })
        .where(eq(topics.id, id));

      publishTopicEvent(id, 'solution_updated', { acceptedPostId: postId, solvedAt });

      return { acceptedPostId: postId, solvedAt };
    }
  );

  // Q&A：取消最佳答案
  fastify.delete(
    '/:id/accept-answer',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['topics'],
        description: '取消话题的最佳答案标记（楼主或版主/管理员）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'number' } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;

      const { visible, isAuthor, canManage } = await checkTopicVisibility({
        topicId: id,
        user: request.user,
        permission: fastify.permission,
      });
      if (!visible) {
        return reply.code(404).send({ error: '话题不存在' });
      }
      if (!isAuthor && !canManage) {
        return reply.code(403).send({ error: '仅楼主或版主可取消最佳答案' });
      }

      await db
        .update(topics)
        .set({ acceptedPostId: null, solvedAt: null })
        .where(eq(topics.id, id));

      publishTopicEvent(id, 'solution_updated', { acceptedPostId: null, solvedAt: null });

      return { acceptedPostId: null, solvedAt: null };
    }
  );

  // 合并话题（将源话题全部回复合并到目标话题并关闭源话题，仅版主/管理员）
  fastify.post(
    '/:id/merge',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['topics'],
        description: '将当前话题的所有回复合并到目标话题（需要两个版块的 dashboard.topics 权限）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'number' } },
        },
        body: {
          type: 'object',
          required: ['targetTopicId'],
          properties: { targetTopicId: { type: 'number' } },
        },
      },
    },
    async (request, reply) => {
      const sourceId = request.params.id;
      const { targetTopicId } = request.body;

      if (sourceId === targetTopicId) {
        return reply.code(400).send({ error: '不能将话题合并到自身' });
      }

      const [sourceTopic] = await db.select().from(topics).where(eq(topics.id, sourceId)).limit(1);
      const [targetTopic] = await db.select().from(topics).where(eq(topics.id, targetTopicId)).limit(1);

      if (!sourceTopic || sourceTopic.isDeleted || !targetTopic || targetTopic.isDeleted) {
        return reply.code(404).send({ error: '源话题或目标话题不存在' });
      }

      await fastify.permission.check(request, 'dashboard.topics', { categoryId: sourceTopic.categoryId });
      await fastify.permission.check(request, 'dashboard.topics', { categoryId: targetTopic.categoryId });

      const movedCount = await db.transaction(async (tx) => {
        const [lowId, highId] = sourceId < targetTopicId ? [sourceId, targetTopicId] : [targetTopicId, sourceId];
        await tx.execute(sql`SELECT pg_advisory_xact_lock(7001, ${lowId}::int)`);
        await tx.execute(sql`SELECT pg_advisory_xact_lock(7001, ${highId}::int)`);

        const sourceReplies = await tx
          .select({
            id: posts.id,
            createdAt: posts.createdAt,
            userId: posts.userId,
            approvalStatus: posts.approvalStatus,
          })
          .from(posts)
          .where(and(eq(posts.topicId, sourceId), gt(posts.postNumber, 1), eq(posts.isDeleted, false)))
          .orderBy(posts.postNumber);

        let nextNumber = await getHighestPostNumberBase(tx, targetTopicId, 1);
        let movedApprovedCount = 0;
        const targetScopeKey = `category:${targetTopic.categoryId}`;
        const pendingReplyIds =
          fastify.moderation && sourceReplies.length > 0
            ? await fastify.moderation.getPendingTargetIds({
                targetType: 'post',
                targetIds: sourceReplies.map((r) => r.id),
                tx,
              })
            : new Set();

        for (const r of sourceReplies) {
          nextNumber += 1;
          if (r.approvalStatus === 'approved') {
            movedApprovedCount += 1;
          }
          await tx
            .update(posts)
            .set({ topicId: targetTopicId, postNumber: nextNumber, replyToPostId: null })
            .where(eq(posts.id, r.id));

          // 仅对确实存在待审记录的回复更新 scopeKey 与 snapshot.href，避免持咨询锁期间 N+1 空查
          if (pendingReplyIds.has(r.id)) {
            await fastify.moderation.updatePendingItem({
              targetType: 'post',
              targetId: r.id,
              scopeKey: targetScopeKey,
              snapshotPatch: {
                href: getPostHref(targetTopicId, nextNumber),
                topicId: targetTopicId,
                postNumber: nextNumber,
              },
              tx,
            });
          }
        }

        if (sourceReplies.length > 0) {
          // 仅以已过审回复计入 postCount 与 lastPostAt，避免未审核回复污染目标话题公开统计
          const [latestTargetPost] = await tx
            .select({ createdAt: posts.createdAt, userId: posts.userId })
            .from(posts)
            .where(
              and(
                eq(posts.topicId, targetTopicId),
                eq(posts.isDeleted, false),
                eq(posts.approvalStatus, 'approved')
              )
            )
            .orderBy(desc(posts.createdAt), desc(posts.id))
            .limit(1);

          await tx
            .update(topics)
            .set({
              ...(movedApprovedCount > 0
                ? { postCount: sql`${topics.postCount} + ${movedApprovedCount}` }
                : {}),
              highestPostNumber: nextNumber,
              ...(latestTargetPost
                ? {
                    lastPostAt: latestTargetPost.createdAt,
                    lastPostUserId: latestTargetPost.userId,
                  }
                : {}),
            })
            .where(eq(topics.id, targetTopicId));
        }

        const [sourceFirstPost] = await tx
          .select({ createdAt: posts.createdAt, userId: posts.userId })
          .from(posts)
          .where(and(eq(posts.topicId, sourceId), eq(posts.postNumber, 1)))
          .limit(1);

        await tx
          .update(topics)
          .set({
            isClosed: true,
            postCount: 1,
            acceptedPostId: null,
            solvedAt: null,
            ...(sourceFirstPost
              ? {
                  lastPostAt: sourceFirstPost.createdAt,
                  lastPostUserId: sourceFirstPost.userId,
                }
              : {}),
          })
          .where(eq(topics.id, sourceId));

        return sourceReplies.length;
      });

      if (fastify.oplog) {
        await fastify.oplog.add({
          action: 'topic_merge',
          targetType: 'topic',
          targetId: sourceId,
          moderatorId: request.user.id,
          metadata: { targetTopicId, movedCount },
          ip: request.ip,
          targetLabel: `${sourceTopic.title} → #${targetTopicId}`,
        }).catch(() => {});
      }

      return { message: `已将 ${movedCount} 条回复合并至话题 #${targetTopicId}`, movedCount, targetTopicId };
    }
  );

  // 实时 SSE 事件流（新回复、最佳答案、表情反应实时推送）
  fastify.get(
    '/:id/stream',
    {
      preHandler: [fastify.optionalAuth],
      schema: {
        tags: ['topics'],
        description: '订阅话题实时事件流（SSE）',
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'number' } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;

      const { visible } = await checkTopicVisibility({
        topicId: id,
        user: request.user ?? null,
        permission: fastify.permission,
      });
      if (!visible) {
        return reply.code(404).send({ error: '话题不存在' });
      }

      // reply.hijack() 会跳过 Fastify 响应钩子，需手动保留 CORS 头以支持前后端分域部署
      const existingHeaders = reply.getHeaders();
      const corsHeaders = {};
      for (const key of ['access-control-allow-origin', 'access-control-allow-credentials', 'vary']) {
        if (existingHeaders[key] !== undefined) {
          corsHeaders[key] = existingHeaders[key];
        }
      }

      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        ...corsHeaders,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      raw.write(`event: connected\ndata: ${JSON.stringify({ topicId: id })}\n\n`);

      const unsubscribe = subscribeTopicStream(id, ({ event, data }) => {
        if (!raw.writableEnded) {
          raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        }
      });

      const heartbeat = setInterval(() => {
        if (!raw.writableEnded) {
          raw.write(': heartbeat\n\n');
        }
      }, 25000);
      heartbeat.unref?.();

      const cleanup = () => {
        clearInterval(heartbeat);
        unsubscribe();
        if (!raw.writableEnded) raw.end();
      };

      request.raw.on('close', cleanup);
      request.raw.on('aborted', cleanup);
    }
  );
}
