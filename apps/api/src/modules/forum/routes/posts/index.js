import db from '#core/db/index.js';
import { posts, topics, likes } from '#modules/forum/db/schema.js';
import { users } from '#core/db/schema.js';
import { isMutuallyBlocked, getMutuallyBlockedUserIds } from '#core/services/userBlockRegistry.js';
import { eq, sql, desc, and, inArray, ne, ilike, or, not, count, lt, gt } from 'drizzle-orm';
import { createPaginator } from '#core/utils/pagination.js';
import { userEnricher } from '#core/services/user/index.js';
import { applyUserInfoVisibility, shouldHideUserInfo } from '#core/utils/visibility.js';
import { EVENTS } from '#core/constants/events.js';
import { OPLOG_ACTIONS, OPLOG_TARGET_TYPES } from '#core/constants/oplog.js';
import {
  checkTopicVisibility,
  escapeLike,
  getReadableCategoryIds,
  hasUserRepliedToTopic,
  redactProtectedContent,
} from '../../services/visibilityService.js';
import { dispatchMentionNotifications } from '../../services/mentionService.js';
import { getHighestPostNumberBase } from '../../utils/postHelpers.js';
import {
  MAX_REVISIONS_PER_POST,
  clearPostRevisions,
  deletePostRevision,
  getPostRevisionById,
  listPostRevisions,
  recordPostRevision,
  restorePostRevision,
} from '../../services/revisionService.js';
import { getReactionsByPostIds, togglePostReaction } from '../../services/reactionService.js';
import { publishTopicEvent } from '../../services/topicStreamService.js';
import {
  applyApprovedPostCountersInTx,
  incrementTopicTagCountsInTx,
  publishApprovedPostEffects,
  publishApprovedTopicEffects,
} from '../../services/publishEffects.js';
import { recalcTopicPostCountersAfterDeleteInTx } from '../../services/forumMutationHelpers.js';
import { getPostHref } from '../../utils/postHelpers.js';

const DEFAULT_CURRENCY_CODE = 'credits';

// 辅助函数：检查两个用户之间是否存在拉黑关系（双向检查）
async function isBlocked(userId1, userId2) {
  return isMutuallyBlocked(userId1, userId2);
}

export default async function postRoutes(fastify, options) {
  /**
   * 回复发布/被拒重提时的积分预扣（与驳回退费对称，防止被拒退费后编辑/恢复重提绕过扣费）
   */
  async function chargeReplyCreditIfNeeded(request, { topicId, refPrefix = 'post_reply' }) {
    if (!fastify.ledger) {
      return { deductedReplyCost: 0, deductRefId: null };
    }
    const replyCreditChange = await fastify.ledger.getCurrencyConfig(
      DEFAULT_CURRENCY_CODE,
      'post_reply_amount',
      2
    );
    const replyCost = replyCreditChange < 0 ? Math.abs(Number(replyCreditChange)) : 0;
    if (replyCost <= 0) {
      return { deductedReplyCost: 0, deductRefId: null };
    }

    const effects = fastify.badges?.getPassiveEffects
      ? await fastify.badges.getPassiveEffects(request.user.id).catch(() => ({}))
      : {};
    let finalCost = Number(replyCost);
    if (effects.replyCostReductionPercent) {
      const discount = Math.floor(finalCost * (effects.replyCostReductionPercent / 100));
      finalCost = Math.max(0, finalCost - discount);
    }
    if (finalCost <= 0) {
      return { deductedReplyCost: 0, deductRefId: null };
    }

    const deductRefId = `${refPrefix}_${topicId}_${request.user.id}_${Date.now()}`;
    try {
      await fastify.ledger.deduct({
        userId: request.user.id,
        currencyCode: DEFAULT_CURRENCY_CODE,
        amount: finalCost,
        type: 'post_reply',
        referenceType: 'topic',
        referenceId: deductRefId,
        description: `发布回复扣费 (原价: ${replyCost}, 减免: ${replyCost - finalCost})`,
        metadata: {
          topicId,
          originalCost: replyCost,
          discountPercent: effects.replyCostReductionPercent || 0,
        },
      });
      return { deductedReplyCost: finalCost, deductRefId };
    } catch (error) {
      if (error?.message?.includes('余额不足') || error?.message?.includes('Insufficient')) {
        const currencyName = await fastify.ledger
          .getCurrencyName(DEFAULT_CURRENCY_CODE)
          .catch(() => DEFAULT_CURRENCY_CODE);
        const cost = Math.abs(
          await fastify.ledger.getCurrencyConfig(DEFAULT_CURRENCY_CODE, 'post_reply_amount', 0)
        );
        throw Object.assign(
          new Error(`${currencyName}余额不足，发表回复需要 ${cost} ${currencyName}`),
          { statusCode: 400 }
        );
      }
      fastify.log.error(error, '[奖励] 回复积分扣除失败');
      return { deductedReplyCost: 0, deductRefId: null };
    }
  }

  async function rollbackReplyCredit(userId, { topicId, deductedReplyCost, deductRefId }) {
    if (!deductedReplyCost || !deductRefId || !fastify.ledger) return;
    await fastify.ledger
      .grant({
        userId,
        currencyCode: DEFAULT_CURRENCY_CODE,
        amount: deductedReplyCost,
        type: 'post_reply_refund',
        referenceType: 'topic',
        referenceId: `${deductRefId}_rollback`,
        description: '回复发布失败自动退还积分',
        metadata: { topicId },
      })
      .catch((rbErr) => fastify.log.error(rbErr, '[奖励] 回复失败退还积分异常'));
  }

  // 获取帖子（按话题或用户，或管理员获取所有）
  fastify.get('/', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['posts'],
      description: '获取话题或用户的帖子，管理员可获取所有回复',
      querystring: {
        type: 'object',
        properties: {
          topicId: { type: 'number' },
          userId: { type: 'number' },
          page: { type: 'number', default: 1 },
          limit: { type: 'number', default: 20, maximum: 100 },
          search: { type: 'string' },
          dashboard: { type: 'boolean', default: false },
          // 管理员专用参数
          approvalStatus: { type: 'string', enum: ['all', 'pending', 'approved', 'rejected'] },
          isDeleted: { type: 'boolean' },
          cursor: { type: 'string' }
        }
      }
    }
  }, async (request, reply) => {
    const {
      topicId,
      userId,
      search,
      dashboard = false,
      approvalStatus = 'all',
      isDeleted
    } = request.query;

    // 根据是否查看话题详情决定游标字段
    // topicId → postNumber 升序；其他 → createdAt 降序
    const cursorKeys = topicId ? ['postNumber'] : ['createdAt', 'id'];
    const paginator = createPaginator(request.query, { cursorKeys });

    // 检查查看权限 (post.read)
    const canRead = await fastify.permission.hasPermission(request.user?.id, 'post.read');
    if (!canRead) {
      return { items: [], page: paginator.page, limit: paginator.limit, total: 0 };
    }

    let topic = null;
    // 如果提供了 topicId，提前验证话题是否存在，并获得 categoryId 等信息
    if (topicId) {
      const result = await db.select().from(topics).where(eq(topics.id, topicId)).limit(1);
      topic = result[0];

      if (!topic) {
        return reply.code(404).send({ error: '话题不存在' });
      }
    }

    // 检查是否具备回复管理权限（版主/管理员）
    const canManagePosts = await fastify.permission.can(request, 'dashboard.posts', { categoryId: topic?.categoryId });

    // 判断是否为管理员模式：具有管理权限且明确声明 dashboard 模式
    const isAdminMode = canManagePosts && dashboard && !topicId && !userId;

    // 非管理身份必须提供 topicId 或 userId
    if (!canManagePosts && !topicId && !userId) {
      return reply.code(400).send({ error: '必须提供 topicId 或 userId' });
    }

    // 非具有管理权限的人不能使用审核管理专用参数
    if (!canManagePosts && (approvalStatus !== 'all' || isDeleted !== undefined)) {
      return reply.code(403).send({ error: '无权限使用管理员参数' });
    }

    if (topic) {
      const topicVis = await checkTopicVisibility({
        topicId: topic.id,
        user: request.user ?? null,
        permission: fastify.permission,
        allowDeleted: true,
      });
      if (!topicVis.visible && !(topic.isDeleted && canManagePosts)) {
        return reply.code(404).send({ error: '话题不存在' });
      }
    }

    // 构建查询条件
    let whereConditions = [];

    // 提前声明 blockedUserIds，在后续处理拉黑标记时复用
    let blockedUserIds = new Set();

    // 管理员模式的特殊处理
    if (isAdminMode) {
      // 排除话题的第一条回复（即话题内容本身）
      whereConditions.push(ne(posts.postNumber, 1));

      // 应用 dashboard.posts 的分类限制
      const manageCategoryIds = await fastify.permission.getAllowedCategories(request, 'dashboard.posts');
      if (manageCategoryIds !== null) {
        if (manageCategoryIds.length === 0) {
          return { items: [], page: paginator.page, limit: paginator.limit, total: 0 };
        }
        whereConditions.push(inArray(topics.categoryId, manageCategoryIds));
      }

      // 删除状态过滤逻辑
      if (isDeleted !== undefined) {
        // 如果明确指定 isDeleted，则只显示该状态的回复
        whereConditions.push(eq(posts.isDeleted, isDeleted));
      }
      // 否则默认显示所有（包括已删除的）

      // 审核状态过滤（仅当明确指定时才过滤）
      if (approvalStatus && approvalStatus !== 'all') {
        whereConditions.push(eq(posts.approvalStatus, approvalStatus));
      }
    } else {
      // 普通模式：默认不显示已删除的回复
      whereConditions.push(eq(posts.isDeleted, false));

      // 如果用户已登录，根据场景决定是否过滤被拉黑用户内容
      if (request.user) {
        const fetchedBlockedIds = await getMutuallyBlockedUserIds(request.user.id);
        fetchedBlockedIds.forEach((uid) => blockedUserIds.add(uid));

        // 只在非话题详情页（即时间线、用户列表等场景）完全过滤
        // 在话题详情页中，保留被拉黑用户的帖子但标记为屏蔽
        if (!topicId && blockedUserIds.size > 0) {
          whereConditions.push(
            not(inArray(posts.userId, [...blockedUserIds]))
          );
        }
      }

      if (topicId) {
        whereConditions.push(eq(posts.topicId, topicId));
        // 排除话题的第一条回复（即话题内容本身）
        whereConditions.push(ne(posts.postNumber, 1));
      }
      if (userId) {
        whereConditions.push(eq(posts.userId, userId));
        // 排除话题的第一条回复（即话题内容本身）
        whereConditions.push(ne(posts.postNumber, 1));
      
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

      // 构建审核状态过滤条件（仅普通模式）
      // 前后台视角分离：
      // - 公共列表（无 topicId，如用户主页回复列表）：一律仅展示已过审内容与本人内容，杜绝跨版块越权
      // - 话题详情内（有 topicId）：仅该话题所属分类具备 dashboard.posts 权限的版主/管理员可预览待审/被拒回复
      const canPreviewPendingInTopic = Boolean(topicId && canManagePosts);
      if (!canPreviewPendingInTopic) {
        if (request.user) {
          // 登录用户：显示已批准的回复 或 自己的回复
          whereConditions.push(
            or(
              eq(posts.approvalStatus, 'approved'),
              eq(posts.userId, request.user.id)
            )
          );
        } else {
          // 未登录用户：只显示已批准的回复
          whereConditions.push(eq(posts.approvalStatus, 'approved'));
        }
      }

      // 过滤已封禁用户的回复（仅查看特定话题且具备该分类管理权，或具备全站 dashboard.users 查看特定用户主页时放行）
      const canViewBannedReplies =
        canPreviewPendingInTopic ||
        (Boolean(userId) && (await fastify.permission.can(request, 'dashboard.users')));
      if (!canViewBannedReplies) {
        whereConditions.push(eq(users.isBanned, false));
      }

      // 如果没有指定 topicId（例如按 userId 查询），必须确保所属话题未删、已审核且分类可读
      if (!topicId) {
        whereConditions.push(eq(topics.isDeleted, false));
        const isViewingOwnProfile = Boolean(userId && request.user && userId === request.user.id);
        if (!isViewingOwnProfile) {
          whereConditions.push(eq(topics.approvalStatus, 'approved'));
        }
        const readableCategoryIds = await getReadableCategoryIds({
          request,
          permission: fastify.permission,
          includePrivateForManager: true,
        });
        if (readableCategoryIds.length === 0) {
          return { items: [], page: paginator.page, limit: paginator.limit, total: 0 };
        }
        whereConditions.push(inArray(topics.categoryId, readableCategoryIds));
      }
    }

    // 添加搜索条件（所有模式通用，转义通配符并使用 rawContent 命中 pg_trgm 索引）
    if (search && search.trim()) {
      whereConditions.push(ilike(posts.rawContent, `%${escapeLike(search.trim())}%`));
    }

    // 获取帖子
    const selectFields = {
      id: posts.id,
      topicId: posts.topicId,
      topicUserId: topics.userId,
      topicTitle: topics.title,
      topicSlug: topics.slug,
      userId: posts.userId,
      username: users.username,
      userName: users.name,
      userAvatar: users.avatar,
      userRole: users.role,
      userIsBanned: users.isBanned,
      content: posts.content,
      postNumber: posts.postNumber,
      replyToPostId: posts.replyToPostId,
      likeCount: posts.likeCount,
      approvalStatus: posts.approvalStatus,
      editedAt: posts.editedAt,
      editCount: posts.editCount,
      createdAt: posts.createdAt
    };

    // 管理员模式额外返回删除信息
    if (isAdminMode) {
      selectFields.isDeleted = posts.isDeleted;
      selectFields.deletedAt = posts.deletedAt;
    }

    // 处理 Cursor 模式下的分页 WHERE 条件
    // 游标条件独立存放，避免污染 whereConditions（whereConditions 还用于 count 查询）
    let cursorCondition = null;
    if (paginator.hasCursor && paginator.cursorData) {
      const cData = paginator.cursorData;
      if (topicId) {
        // 话题详情：postNumber 升序
        if (cData.postNumber !== undefined) {
          cursorCondition = gt(posts.postNumber, cData.postNumber);
        }
      } else {
        // 管理/用户主页：createdAt 降序
        if (cData.id !== undefined && cData.createdAt) {
          cursorCondition = or(
            lt(posts.createdAt, new Date(cData.createdAt)),
            and(
              eq(posts.createdAt, new Date(cData.createdAt)),
              lt(posts.id, cData.id)
            )
          );
        }
      }
    }

    const allConditions = cursorCondition
      ? [...whereConditions, cursorCondition]
      : whereConditions;

    const postsList = await db
      .select(selectFields)
      .from(posts)
      .innerJoin(users, eq(posts.userId, users.id))
      .innerJoin(topics, eq(posts.topicId, topics.id))
      .where(and(...allConditions))
      .orderBy(...(topicId && !isAdminMode
        ? [posts.postNumber]
        : [desc(posts.createdAt), desc(posts.id)]))
      .limit(paginator.fetchSize)
      .offset(paginator.offset);

    // 处理用户头像和拉黑标记
    if (!isAdminMode) {
      
      // 复用之前查询的 blockedUserIds（已在第121-154行处理）
      // 无需重复查询数据库

      // 1. 统一应用可见性规则（如隐藏被封禁用户的头像，版主除外）
      applyUserInfoVisibility(postsList, canManagePosts);

      postsList.forEach(post => {
        // 2. 标记被拉黑用户的帖子（仅在话题详情页）
        if (topicId && blockedUserIds.size > 0) {
          post.isBlockedUser = blockedUserIds.has(post.userId);
        }
      });
    } else {
      // 管理员模式：保留所有信息，只移除 userIsBanned
      postsList.forEach(post => {
        delete post.userIsBanned;
      });
    }

    // 检查当前用户点赞了哪些帖子，并附带本人的待审修订提示（stage pendingRevision）
    if (request.user) {
      const postIds = postsList.map(p => p.id);
      if (postIds.length > 0) {
        const userLikes = await db
          .select({ postId: likes.postId })
          .from(likes)
          .where(and(eq(likes.userId, request.user.id), inArray(likes.postId, postIds)));

        const likedPostIds = new Set(userLikes.map(l => l.postId));

        let pendingRevisionMap = new Map();
        const ownPostIds = postsList.filter(p => p.userId === request.user.id).map(p => p.id);
        if (ownPostIds.length > 0 && fastify.moderation) {
          const pendingRows = await fastify.moderation.listPending({
            submittedBy: request.user.id,
            targetTypes: ['post'],
            mode: 'stage',
          });
          pendingRevisionMap = new Map(
            pendingRows
              .filter((r) => ownPostIds.includes(r.targetId))
              .map((r) => [r.targetId, { id: r.id, content: r.payload?.content ?? null, createdAt: r.createdAt }])
          );
        }

        postsList.forEach(post => {
          post.isLiked = likedPostIds.has(post.id);
          if (pendingRevisionMap.has(post.id)) {
            post.pendingRevision = pendingRevisionMap.get(post.id);
          }
        });
      }
    }

    // 获取有 replyToPostId 的帖子的被回复帖子信息
    const replyToPostIds = postsList
      .filter(p => p.replyToPostId)
      .map(p => p.replyToPostId);
    
    if (replyToPostIds.length > 0) {
      const replyToPosts = await db
        .select({
          id: posts.id,
          postNumber: posts.postNumber,
          userId: posts.userId,
          userName: users.name,
          userUsername: users.username,
          userAvatar: users.avatar,
          userIsBanned: users.isBanned,
        })
        .from(posts)
        .innerJoin(users, eq(posts.userId, users.id))
        .where(inArray(posts.id, replyToPostIds));
      
      // 如果被回复的用户被封禁且访问者不是具有管理权限的人员，隐藏头像
      applyUserInfoVisibility(replyToPosts, canManagePosts);
      
      const replyToPostMap = new Map(replyToPosts.map(p => [p.id, p]));
      
      postsList.forEach(post => {
        if (post.replyToPostId && replyToPostMap.has(post.replyToPostId)) {
          post.replyToPost = replyToPostMap.get(post.replyToPostId);
        }
      });
    }

    // 获取所有相关用户（作者和被回复用户）的头像框
    const usersToEnrichMap = new Map();

    // 添加用户到充实列表的辅助函数
    const addUserToEnrich = (userId) => {
      if (!userId) return;
      if (!usersToEnrichMap.has(userId)) {
        usersToEnrichMap.set(userId, { id: userId });
      }
    };

    postsList.forEach(p => {
      addUserToEnrich(p.userId);
      if (p.replyToPost) {
        addUserToEnrich(p.replyToPost.userId);
      }
    });

    const usersToEnrich = Array.from(usersToEnrichMap.values());

    if (usersToEnrich.length > 0) {
      await userEnricher.enrichMany(usersToEnrich, { request });

      // 映射回帖子
      const enrichedUserMap = new Map(usersToEnrich.map(u => [u.id, u]));

      postsList.forEach(post => {
        // 作者
        const author = enrichedUserMap.get(post.userId);
        if (author) {
          post.userAvatarFrame = author.avatarFrame;
          post.userDisplayRole = author.displayRole || null;
          post.userDisplayRoles = author.displayRoles || [];
        }

        // 被回复用户
        if (post.replyToPost) {
          const replyUser = enrichedUserMap.get(post.replyToPost.userId);
          if (replyUser) {
            post.replyToPost.userAvatarFrame = replyUser.avatarFrame;
          }
        }
      });
    }
    // 分页处理：提取游标并裁剪探测数据
    const { items, nextCursor } = paginator.paginate(postsList);

    // 批量补充多态 Emoji 表情反应（单次聚合 SQL，无 N+1）
    if (items.length > 0) {
      const reactionsMap = await getReactionsByPostIds(
        items.map((p) => p.id),
        request.user?.id ?? null
      );
      items.forEach((p) => {
        p.reactions = reactionsMap.get(p.id) || [];
      });
    }

    // 非游标模式下查询总数
    let total = 0;
    if (!paginator.hasCursor) {
      const [{ count: totalCount }] = await db
        .select({ count: count() })
        .from(posts)
        .innerJoin(users, eq(posts.userId, users.id))
        .innerJoin(topics, eq(posts.topicId, topics.id))
        .where(and(...whereConditions));
      total = Number(totalCount);
    }

    return {
      items,
      page: paginator.page,
      limit: paginator.limit,
      total,
      nextCursor: nextCursor || undefined,
    };
  });

  // 获取指定楼层在话题中的分页位置（用于 /topic/:id/:postNumber 直达）
  fastify.get('/position', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['posts'],
      description: '根据话题 ID 和楼层号获取帖子在话题中的位置（用于直达指定楼层）',
      querystring: {
        type: 'object',
        required: ['topicId', 'postNumber'],
        properties: {
          topicId: { type: 'integer', minimum: 1, maximum: 2147483647 },
          postNumber: { type: 'integer', minimum: 1, maximum: 2147483647 },
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { topicId, postNumber, limit = 20 } = request.query;

      // 检查查看权限 (post.read)
      const canRead = await fastify.permission.hasPermission(request.user?.id, 'post.read');
      if (!canRead) {
        return reply.code(404).send({ error: '回复不存在' });
      }

      // 校验所属话题可见性（isDeleted / isPrivate / topic.read / approvalStatus）
      const topicVis = await checkTopicVisibility({
        topicId,
        user: request.user ?? null,
        permission: fastify.permission,
        allowDeleted: true,
      });
      if (!topicVis.visible) {
        return reply.code(404).send({ error: '回复不存在' });
      }

      const canManagePosts = await fastify.permission.can(request, 'dashboard.posts', {
        categoryId: topicVis.topic.categoryId,
      });

      // 1. 按 (topicId, postNumber) 查找目标楼层及作者封禁状态
      const [post] = await db
        .select({
          id: posts.id,
          topicId: posts.topicId,
          userId: posts.userId,
          postNumber: posts.postNumber,
          isDeleted: posts.isDeleted,
          approvalStatus: posts.approvalStatus,
          userIsBanned: users.isBanned,
        })
        .from(posts)
        .innerJoin(users, eq(posts.userId, users.id))
        .where(and(eq(posts.topicId, topicId), eq(posts.postNumber, postNumber)))
        .limit(1);

      if (!post || post.isDeleted) {
        return reply.code(404).send({ error: '回复不存在' });
      }

      if (!canManagePosts && post.userIsBanned) {
        return reply.code(404).send({ error: '回复不存在' });
      }

      const isPostAuthor = request.user && request.user.id === post.userId;
      if (post.approvalStatus !== 'approved' && !canManagePosts && !isPostAuthor) {
        return reply.code(404).send({ error: '回复不存在' });
      }

      // 主楼（postNumber = 1）固定位于第 1 页顶部
      if (post.postNumber === 1) {
        return {
          postId: post.id,
          postNumber: 1,
          position: 0,
          page: 1,
          limit,
        };
      }

      // 2. 构建与话题详情回复列表完全一致的过滤条件（不排除拉黑占位，非管理者过滤封禁用户）
      const whereConditions = [
        eq(posts.topicId, topicId),
        ne(posts.postNumber, 1), // 排除话题内容
        eq(posts.isDeleted, false),
      ];

      if (!canManagePosts) {
        if (request.user) {
          whereConditions.push(
            or(
              eq(posts.approvalStatus, 'approved'),
              eq(posts.userId, request.user.id),
            ),
          );
        } else {
          whereConditions.push(eq(posts.approvalStatus, 'approved'));
        }
        whereConditions.push(eq(users.isBanned, false));
      }

      // 3. 统计该帖子之前有多少条可见回复 (按 postNumber 排序)
      const [{ count: total }] = await db
        .select({ count: count() })
        .from(posts)
        .innerJoin(users, eq(posts.userId, users.id))
        .where(
          and(
            ...whereConditions,
            lt(posts.postNumber, post.postNumber),
          ),
        );

      const position = total + 1; // 位置从1开始
      const page = Math.ceil(position / limit);

      return {
        postId: post.id,
        postNumber: post.postNumber,
        position,
        page,
        limit,
      };
    } catch (err) {
      fastify.log.error(err, '获取楼层位置失败');
      return reply.code(500).send({ error: '获取楼层位置失败' });
    }
  });

  // 获取单个帖子
  fastify.get('/:id', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['posts'],
      description: '根据ID获取单个帖子',
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'number' }
        }
      }
    }
  }, async (request, reply) => {
    const { id } = request.params;

    // 检查查看权限 (post.read)
    const canRead = await fastify.permission.hasPermission(request.user?.id, 'post.read');
    if (!canRead) {
      return reply.code(404).send({ error: '帖子不存在' });
    }

    const [post] = await db
      .select({
        id: posts.id,
        topicId: posts.topicId,
        categoryId: topics.categoryId,
        userId: posts.userId,
        username: users.username,
        userName: users.name,
        userAvatar: users.avatar,
        userRole: users.role,
        userIsBanned: users.isBanned,
        content: posts.content,
        rawContent: posts.rawContent,
        postNumber: posts.postNumber,
        replyToPostId: posts.replyToPostId,
        likeCount: posts.likeCount,
        approvalStatus: posts.approvalStatus,
        editedAt: posts.editedAt,
        editCount: posts.editCount,
        createdAt: posts.createdAt
      })
      .from(posts)
      .innerJoin(users, eq(posts.userId, users.id))
      .innerJoin(topics, eq(posts.topicId, topics.id))
      .where(and(eq(posts.id, id), eq(posts.isDeleted, false)))
      .limit(1);

    if (!post) {
      return reply.code(404).send({ error: '帖子不存在' });
    }

    // 统一校验话题可见性（isDeleted / isPrivate / topic.read / topic.approvalStatus）
    const topicVis = await checkTopicVisibility({
      topicId: post.topicId,
      user: request.user ?? null,
      permission: fastify.permission,
      allowDeleted: true,
    });
    if (!topicVis.visible) {
      return reply.code(404).send({ error: '帖子不存在' });
    }

    const canManagePosts = await fastify.permission.can(request, 'dashboard.posts', {
      categoryId: post.categoryId,
    });
    const isPostAuthor = request.user && request.user.id === post.userId;

    // 校验回复自身审核状态
    if (post.approvalStatus !== 'approved' && !canManagePosts && !isPostAuthor) {
      return reply.code(404).send({ error: '帖子不存在' });
    }

    // 首帖（postNumber=1）执行与 GET /api/topics/:id 完全一致的 :::protected 脱敏，防止绕过回复可见锁
    if (post.postNumber === 1) {
      const redacted = await redactProtectedContent({
        content: post.content,
        topicId: post.topicId,
        userId: request.user?.id ?? null,
        isAuthor: !!topicVis.isAuthor,
        canManage: !!(topicVis.canManage || canManagePosts),
      });
      post.content = redacted.content;
      post.rawContent = redacted.content;
    }

    // 如果用户被封禁且访问者不是管理员/版主，隐藏头像
    if (shouldHideUserInfo({ isBanned: post.userIsBanned }, canManagePosts)) {
      post.userAvatar = null;
    }
    delete post.userIsBanned;
    delete post.categoryId; // 不返回 categoryId 给前端

    // 检查当前用户是否已点赞
    if (request.user) {
      const [like] = await db
        .select()
        .from(likes)
        .where(and(eq(likes.userId, request.user.id), eq(likes.postId, id)))
        .limit(1);
      post.isLiked = !!like;
    }

    return post;
  });

  // 创建帖子（回复话题）
  fastify.post('/', {
    preHandler: [
      fastify.authenticate,
      fastify.requireEmailVerification
    ],
    schema: {
      tags: ['posts'],
      description: '创建新帖子（回复）',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['topicId', 'content'],
        properties: {
          topicId: { type: 'number' },
          content: { type: 'string', minLength: 1, maxLength: 50000 },
          replyToPostId: { type: 'number' }
        }
      }
    }
  }, async (request, reply) => {
    const { topicId, content, replyToPostId } = request.body;

    // 统一校验话题存在、未软删、非私密（或有管理权限）、具备 topic.read 权限
    const topicVis = await checkTopicVisibility({
      topicId,
      user: request.user,
      permission: fastify.permission,
    });
    if (!topicVis.visible) {
      return reply.code(404).send({ error: '话题不存在' });
    }

    const [topic] = await db.select().from(topics).where(eq(topics.id, topicId)).limit(1);
    if (!topic || topic.isDeleted) {
      return reply.code(404).send({ error: '话题不存在' });
    }

    // 检查创建回复权限
    await fastify.permission.check(request, 'post.create');

    if (topic.isClosed) {
      return reply.code(403).send({ error: '话题已关闭，无法回复' });
    }

    // 检查话题审核状态：待审核和已拒绝的话题不能回复
    if (topic.approvalStatus === 'pending') {
      return reply.code(403).send({ error: '话题正在审核中，暂时无法回复' });
    }

    if (topic.approvalStatus === 'rejected') {
      return reply.code(403).send({ error: '话题已被拒绝，无法回复' });
    }

    // 慢速模式检查（版主/管理员豁免）
    if (topic.slowModeSeconds > 0) {
      const canBypassSlowMode = await fastify.permission.can(request, 'dashboard.posts', {
        categoryId: topic.categoryId,
      });
      if (!canBypassSlowMode) {
        const [lastUserPost] = await db
          .select({ createdAt: posts.createdAt })
          .from(posts)
          .where(
            and(
              eq(posts.topicId, topicId),
              eq(posts.userId, request.user.id),
              gt(posts.postNumber, 1),
              eq(posts.isDeleted, false)
            )
          )
          .orderBy(desc(posts.createdAt))
          .limit(1);

        if (lastUserPost) {
          const elapsedSec = Math.floor((Date.now() - new Date(lastUserPost.createdAt).getTime()) / 1000);
          if (elapsedSec < topic.slowModeSeconds) {
            const waitSec = topic.slowModeSeconds - elapsedSec;
            return reply.code(429).send({
              error: `本话题已开启慢速模式，请等待 ${waitSec} 秒后再回复`,
              retryAfter: waitSec,
            });
          }
        }
      }
    }

    // 校验 replyToPostId 必须属于当前话题且未删除，防止跨话题关联与骚扰通知
    let replyToPost = null;
    if (replyToPostId) {
      const [targetPost] = await db
        .select({ id: posts.id, topicId: posts.topicId, userId: posts.userId, isDeleted: posts.isDeleted })
        .from(posts)
        .where(eq(posts.id, replyToPostId))
        .limit(1);
      if (!targetPost || targetPost.isDeleted || targetPost.topicId !== topicId) {
        return reply.code(400).send({ error: '所引用的回复不存在或不属于当前话题' });
      }
      replyToPost = targetPost;
    }

    // ============ 内容审核前置决策（先评估再扣费落库，避免被机审拒发时误扣费或瞬时曝光）============
    const evalResult = await fastify.moderation.evaluate({
      targetType: 'post',
      operation: 'create',
      request,
      context: { categoryId: topic.categoryId },
      content,
    });
    if (evalResult.decision === 'reject') {
      return reply.code(400).send({
        error: evalResult.rejectReason || '回复内容未通过安全风控检测，请修改后重试',
      });
    }
    const initialApprovalStatus = evalResult.decision === 'review' ? 'pending' : 'approved';

    // ============ 积分扣除逻辑 (Reply Cost：提交预扣防刷，驳回/删除自动退还) ============
    let deductedReplyCost = 0;
    let deductRefId = null;
    try {
      const charged = await chargeReplyCreditIfNeeded(request, {
        topicId,
        refPrefix: 'post_reply',
      });
      deductedReplyCost = charged.deductedReplyCost;
      deductRefId = charged.deductRefId;
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message });
      }
      throw error;
    }
    // ===============================================

    // 事务内加话题级咨询锁分配 postNumber 并原子入队待审项（杜绝孤儿 pending）；
    // 仅当直通 approved 时才更新公开 postCount/lastPostAt，待审回复延后至首次审核通过时更新公开计数。
    const requiresApproval = initialApprovalStatus === 'pending';
    let newPost;
    let queuedModerationItem = null;
    try {
      const created = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(7001, ${topicId}::int)`);

        const basePostNumber = await getHighestPostNumberBase(tx, topicId, 0);
        const postNumber = basePostNumber + 1;

        const [inserted] = await tx.insert(posts).values({
          topicId,
          userId: request.user.id,
          content,
          rawContent: content,
          postNumber,
          replyToPostId,
          approvalStatus: initialApprovalStatus,
        }).returning();

        const topicPatch = {
          highestPostNumber: postNumber,
          updatedAt: sql`${topics.updatedAt}`,
        };
        if (initialApprovalStatus === 'approved') {
          topicPatch.postCount = sql`${topics.postCount} + 1`;
          topicPatch.lastPostAt = new Date();
          topicPatch.lastPostUserId = request.user.id;
        }

        await tx.update(topics).set(topicPatch).where(eq(topics.id, topicId));

        let queuedItem = null;
        if (requiresApproval) {
          queuedItem = await fastify.moderation.enqueueGate({
            targetType: 'post',
            targetId: inserted.id,
            operation: 'create',
            submittedBy: request.user.id,
            scopeKey: `category:${topic.categoryId}`,
            triggerSource: evalResult.triggerSource || 'manual',
            riskSignals: evalResult.riskSignals || null,
            skipSetStatus: true,
            tx,
            meta: deductedReplyCost > 0
              ? { creditDeducted: deductedReplyCost, deductRefId, topicId }
              : { topicId },
            snapshot: {
              title: `回复：${topic.title}`,
              excerpt: content || null,
              content: content || null,
              href: getPostHref(inserted.topicId, inserted.postNumber),
              hrefLabel: '查看回复',
              meta: [
                { label: '所属话题', value: topic.title },
                { label: '楼层', value: `#${inserted.postNumber}` },
              ],
            },
          });
        }

        return { inserted, queuedItem };
      });
      newPost = created.inserted;
      queuedModerationItem = created.queuedItem;
    } catch (insertErr) {
      // 写库或入队失败时自动退还已扣除的回复积分
      await rollbackReplyCredit(request.user.id, { topicId, deductedReplyCost, deductRefId });
      throw insertErr;
    }

    if (requiresApproval) {
      fastify.moderation.notifyItemCreated(queuedModerationItem);
      fastify.eventBus?.emit(EVENTS.POST_PENDING, {
        id: newPost.id,
        userId: newPost.userId,
        topicId: newPost.topicId,
        postNumber: newPost.postNumber,
        createdAt: newPost.createdAt,
      });
    } else {
      // 直通发布：统一复用通过副作用（POST_CREATED 事件 + 回复/@mention 通知 + SSE 广播）
      await publishApprovedPostEffects(fastify, newPost.id);
    }

    const message = requiresApproval
      ? '您的回复已提交，等待审核后将公开显示'
      : '回复发布成功';

    return {
      post: newPost,
      message,
      requiresApproval
    };
  });

  // 更新帖子
  fastify.patch('/:id', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['posts'],
      description: '更新帖子（所有者或管理员）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'number' }
        }
      },
      body: {
        type: 'object',
        required: ['content'],
        properties: {
          content: { type: 'string', minLength: 1, maxLength: 50000 },
          editReason: { type: 'string', maxLength: 255 }
        }
      }
    }
  }, async (request, reply) => {
    const { id } = request.params;
    const { content, editReason } = request.body;

    const [post] = await db.select().from(posts).where(eq(posts.id, id)).limit(1);

    if (!post || post.isDeleted) {
      return reply.code(404).send({ error: '帖子不存在' });
    }

    if (post.postNumber === 1) {
      return reply.code(400).send({ error: '请通过编辑话题接口修改主帖' });
    }

    // 获取话题以检查分类权限与标题快照
    const [topic] = await db.select({ categoryId: topics.categoryId, title: topics.title })
      .from(topics).where(eq(topics.id, post.topicId)).limit(1);

    // 检查用户是否有权限访问该话题的分类
    if (!await fastify.permission.can(request, 'topic.read', { categoryId: topic?.categoryId })) {
      return reply.code(404).send({ error: '帖子不存在' });
    }

    // 权限检查：dashboard.posts 或 owner
    const hasDashboardAccess = await fastify.permission.can(request, 'dashboard.posts', {
      categoryId: topic?.categoryId,
    });
    const isOwner = request.user.id === post.userId;

    if (!hasDashboardAccess && !isOwner) {
      return reply.code(403).send({ error: '没有权限编辑此回复' });
    }

    // 如果是普通用户（owner），检查 post.update 权限（可能有 timeRange 等条件限制）
    if (!hasDashboardAccess) {
      await fastify.permission.check(request, 'post.update');
    }

    // 审核状态变更跟踪
    let nextApprovalStatus = null;
    let evalResult = null;
    const previousStatus = post.approvalStatus;

    // 非管理者编辑回复时走三层审核决策引擎：
    // - 已过审回复编辑命中审核 → stage 暂存修订（线上继续展示原回复，审核台展示新旧 Diff）
    // - 被拒/待审回复编辑重提命中审核 → gate 行门禁（保持 pending）
    // - 被拒回复重提但审核关闭/获免审（decision==='approve'）→ 直接翻回 approved 并补发计数与通知
    if (isOwner && !hasDashboardAccess) {
      const operation = previousStatus === 'rejected' ? 'resubmit' : 'edit';
      evalResult = await fastify.moderation.evaluate({
        targetType: 'post',
        operation,
        request,
        context: { categoryId: topic?.categoryId },
        content,
      });

      if (evalResult.decision === 'reject') {
        return reply.code(400).send({
          error: evalResult.rejectReason || '修改内容未通过安全风控检测，请修改后重试',
        });
      }

      if (evalResult.decision === 'review' && previousStatus === 'approved') {
        await fastify.moderation.stageChange({
          targetType: 'post',
          targetId: id,
          operation: 'edit',
          submittedBy: request.user.id,
          scopeKey: topic?.categoryId ? `category:${topic.categoryId}` : null,
          triggerSource: evalResult.triggerSource || 'manual',
          riskSignals: evalResult.riskSignals || null,
          payload: {
            content,
            editReason: editReason || null,
            editorId: request.user.id,
          },
          snapshot: {
            title: topic?.title ? `回复修改：${topic.title}` : `回复 #${id} 修改`,
            excerpt: content,
            content,
            href: getPostHref(post.topicId, post.postNumber),
            hrefLabel: '查看回复',
            diff: {
              kind: 'text',
              before: post.content,
              after: content,
            },
            meta: [
              ...(topic?.title ? [{ label: '所属话题', value: topic.title }] : []),
              { label: '楼层', value: `#${post.postNumber}` },
              { label: '变更类型', value: '已过审回复修订（线上保留旧版）' },
            ],
          },
        });

        await fastify.oplog.add({
          action: 'edit_resubmit',
          targetType: 'post',
          targetId: id,
          moderatorId: request.user.id,
          previousStatus,
          newStatus: 'approved',
          metadata: { note: '已批准回复编辑暂存待审（线上保持原版可见）' },
          ip: request.ip,
          targetLabel: content.substring(0, 100),
        });

        return {
          post,
          pendingRevision: true,
          requiresApproval: true,
          message: '您的修改已提交审核，审核通过前仍展示原内容',
        };
      }

      if (
        previousStatus === 'pending' ||
        (previousStatus === 'rejected' && evalResult.decision === 'review')
      ) {
        nextApprovalStatus = 'pending';
      } else if (previousStatus === 'rejected' && evalResult.decision === 'approve') {
        nextApprovalStatus = 'approved';
      }
    }

    // 准备更新数据
    const updates = {
      content,
      rawContent: content,
      editedAt: new Date(),
      editCount: sql`${posts.editCount} + 1`,
      ...(nextApprovalStatus ? { approvalStatus: nextApprovalStatus } : {}),
    };

    // 被审核驳回（已退还预扣积分）的回复重提时，必须重新执行回复扣费（防止免费绕过）
    let resubmitDeductedCost = 0;
    let resubmitDeductRefId = null;
    if (
      post.postNumber > 1 &&
      previousStatus === 'rejected' &&
      (nextApprovalStatus === 'pending' || nextApprovalStatus === 'approved')
    ) {
      try {
        const charged = await chargeReplyCreditIfNeeded(request, {
          topicId: post.topicId,
          refPrefix: `post_reply_resubmit_${id}`,
        });
        resubmitDeductedCost = charged.deductedReplyCost;
        resubmitDeductRefId = charged.deductRefId;
      } catch (error) {
        if (error.statusCode) {
          return reply.code(error.statusCode).send({ error: error.message });
        }
        throw error;
      }
    }

    // 事务行锁保护审核状态跃迁（pending/rejected）、公开计数同步与原子入队
    let txResult;
    try {
      txResult = await db.transaction(async (tx) => {
        const [lockedPost] = await tx
          .select()
          .from(posts)
          .where(eq(posts.id, id))
          .for('update')
          .limit(1);

        if (!lockedPost || lockedPost.isDeleted) {
          return { notFound: true };
        }

        if (nextApprovalStatus && lockedPost.approvalStatus !== previousStatus) {
          return { conflict: true };
        }

        const updateWhere =
          nextApprovalStatus === 'approved'
            ? and(eq(posts.id, id), eq(posts.approvalStatus, 'rejected'))
            : eq(posts.id, id);

        const [updatedPost] = await tx
          .update(posts)
          .set(updates)
          .where(updateWhere)
          .returning();

        if (!updatedPost) {
          return { conflict: true };
        }

        // 若被拒回复直接放行，在同一事务内补齐公开计数（防双增）
        if (nextApprovalStatus === 'approved') {
          await applyApprovedPostCountersInTx(tx, updatedPost);
        }

        let queuedItem = null;
        if (nextApprovalStatus === 'pending') {
          queuedItem = await fastify.moderation.enqueueGate({
            targetType: 'post',
            targetId: id,
            operation: previousStatus === 'rejected' ? 'resubmit' : 'create',
            submittedBy: request.user.id,
            scopeKey: topic?.categoryId ? `category:${topic.categoryId}` : null,
            triggerSource: evalResult?.triggerSource || 'resubmit',
            riskSignals: evalResult?.riskSignals || null,
            skipSetStatus: true,
            tx,
            meta:
              resubmitDeductedCost > 0
                ? {
                    creditDeducted: resubmitDeductedCost,
                    deductRefId: resubmitDeductRefId,
                    topicId: post.topicId,
                  }
                : undefined,
            snapshot: {
              title: topic?.title ? `回复：${topic.title}` : `回复 #${id}`,
              excerpt: content,
              content,
              href: getPostHref(post.topicId, post.postNumber),
              hrefLabel: '查看回复',
              meta: [
                ...(topic?.title ? [{ label: '所属话题', value: topic.title }] : []),
                { label: '楼层', value: `#${post.postNumber}` },
              ],
            },
          });
        }

        return {
          updatedPost,
          previousContent: lockedPost.content,
          didTransitionToApproved: nextApprovalStatus === 'approved',
          queuedModerationItem: queuedItem,
        };
      });
    } catch (txErr) {
      await rollbackReplyCredit(request.user.id, {
        topicId: post.topicId,
        deductedReplyCost: resubmitDeductedCost,
        deductRefId: resubmitDeductRefId,
      });
      throw txErr;
    }

    if (txResult.notFound || txResult.conflict) {
      await rollbackReplyCredit(request.user.id, {
        topicId: post.topicId,
        deductedReplyCost: resubmitDeductedCost,
        deductRefId: resubmitDeductRefId,
      });
    }

    if (txResult.notFound) {
      return reply.code(404).send({ error: '帖子不存在' });
    }
    if (txResult.conflict) {
      return reply.code(409).send({ error: '回复审核状态已变更，请刷新后重试' });
    }

    const { updatedPost, previousContent, didTransitionToApproved, queuedModerationItem } = txResult;

    // 记录编辑历史快照（用于 Diff 与回滚）
    await recordPostRevision({
      postId: id,
      topicId: post.topicId,
      editorId: request.user.id,
      previousContent,
      newContent: content,
      reason: editReason || null,
    }).catch((revErr) => fastify.log.error(revErr, '记录回复编辑历史失败'));

    // 管理者直接编辑回复时：
    // - 仅取消冲突的 stage 修订草稿（绝不取消首次待审的 gate 队列项，防止孤儿待审与误退积分）
    // - 若回复自身仍处于 pending（gate 待审），同步刷新队列快照以反映最新正文
    if (hasDashboardAccess && fastify.moderation) {
      await fastify.moderation
        .cancelPending({
          targetType: 'post',
          targetId: id,
          mode: 'stage',
          reason: '管理员已直接编辑该回复',
        })
        .catch((err) => fastify.log.warn(err, '[内容审核] 取消冲突的回复待审修订失败'));

      if (updatedPost.approvalStatus === 'pending') {
        await fastify.moderation
          .updatePendingItem({
            targetType: 'post',
            targetId: id,
            snapshotPatch: { excerpt: content, content },
          })
          .catch((err) => fastify.log.warn(err, '[内容审核] 刷新待审回复快照失败'));
      }
    }

    // 仅当本次事务原子完成 rejected -> approved 跃迁时补发通知/SSE
    if (didTransitionToApproved) {
      await publishApprovedPostEffects(fastify, updatedPost.id);
    }

    // 记录审核日志与通知事件（入队已在事务内原子完成）
    if (nextApprovalStatus === 'pending') {
      await fastify.oplog.add({
        action: 'resubmit',
        targetType: 'post',
        targetId: id,
        moderatorId: request.user.id,
        previousStatus,
        newStatus: 'pending',
        metadata: { note: '被拒绝或待审的回复编辑后重新提交审核' },
        ip: request.ip,
        targetLabel: content.substring(0, 100),
      });

      fastify.moderation.notifyItemCreated(queuedModerationItem);

      fastify.eventBus?.emit(EVENTS.POST_PENDING, {
        id: updatedPost.id,
        userId: updatedPost.userId,
        topicId: updatedPost.topicId,
        postNumber: updatedPost.postNumber,
        createdAt: updatedPost.createdAt,
      });
    }

    const requiresApproval = nextApprovalStatus === 'pending';
    const message = requiresApproval ? '回复已重新提交审核' : '回复更新成功';

    return {
      post: updatedPost,
      message,
      requiresApproval,
    };
  });

  // 删除帖子
  fastify.delete('/:id', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['posts'],
      description: '删除帖子（逻辑删除或彻底删除）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'number' }
        }
      },
      querystring: {
        type: 'object',
        properties: {
          permanent: { type: 'boolean', default: false }
        }
      }
    }
  }, async (request, reply) => {
    const { id } = request.params;
    const { permanent = false } = request.query;

    const [post] = await db.select().from(posts).where(eq(posts.id, id)).limit(1);

    if (!post) {
      return reply.code(404).send({ error: '帖子不存在' });
    }

    // 获取话题以检查分类权限与标题快照
    const [topic] = await db.select({ categoryId: topics.categoryId, title: topics.title })
      .from(topics).where(eq(topics.id, post.topicId)).limit(1);

    // 检查用户是否有权限访问该话题的分类
    if (!await fastify.permission.can(request, 'topic.read', { categoryId: topic?.categoryId })) {
      return reply.code(404).send({ error: '帖子不存在' });
    }

    // 权限检查：dashboard.posts 或 owner
    const hasDashboardAccess = await fastify.permission.can(request, 'dashboard.posts', {
      categoryId: topic?.categoryId,
    });
    const isOwner = request.user.id === post.userId;

    if (!hasDashboardAccess && !isOwner) {
      return reply.code(403).send({ error: '没有权限删除此回复' });
    }

    // 如果是普通用户（owner），检查 post.delete 权限
    if (!hasDashboardAccess) {
      await fastify.permission.check(request, 'post.delete');
    }

    // 无法删除第一条帖子（请改为删除话题）
    if (post.postNumber === 1) {
      return reply.code(400).send({ error: '无法删除第一条帖子，请删除话题' });
    }

    // 彻底删除需要 allowPermanent 条件
    if (permanent) {
      const slug = hasDashboardAccess ? 'dashboard.posts' : 'post.delete';
      const { conditions } = await fastify.permission.check(request, slug, {
        categoryId: topic?.categoryId,
      });
      if (!conditions?.allowPermanent) {
        return reply.code(403).send({ error: '没有彻底删除的权限' });
      }
    }

    await db.transaction(async (tx) => {
      const [lockedPost] = await tx
        .select({
          id: posts.id,
          isDeleted: posts.isDeleted,
          topicId: posts.topicId,
          approvalStatus: posts.approvalStatus,
        })
        .from(posts)
        .where(eq(posts.id, id))
        .for('update')
        .limit(1);

      if (!lockedPost) return;

      if (permanent) {
        await tx.delete(likes).where(eq(likes.postId, id));
        await tx.update(posts).set({ replyToPostId: null }).where(eq(posts.replyToPostId, id));
        await tx.delete(posts).where(eq(posts.id, id));
      } else if (!lockedPost.isDeleted) {
        await tx.update(posts).set({
          isDeleted: true,
          deletedAt: new Date(),
          deletedBy: request.user.id,
        }).where(eq(posts.id, id));
      }

      if (!lockedPost.isDeleted) {
        await recalcTopicPostCountersAfterDeleteInTx(tx, {
          topicId: lockedPost.topicId,
          decrementCount: lockedPost.approvalStatus === 'approved' ? 1 : 0,
          clearedAcceptedPostIds: [id],
        });
      }
    });

    // 取消待审队列项（若该回复尚在待审，同时触发 onCancelled 自动退还预扣积分）
    if (fastify.moderation) {
      await fastify.moderation
        .cancelPending({
          targetType: 'post',
          targetId: id,
          reason: permanent ? '回复已彻底删除' : '回复已删除',
        })
        .catch(() => {});
    }

    publishTopicEvent(post.topicId, 'post_deleted', { postId: id });

    return { message: permanent ? '回复已彻底删除' : '回复删除成功' };
  });

  // 点赞帖子
  fastify.post('/:id/like', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['posts'],
      description: '点赞帖子',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'number' }
        }
      }
    }
  }, async (request, reply) => {
    const { id } = request.params;

    const [post] = await db.select().from(posts).where(eq(posts.id, id)).limit(1);

    if (!post || post.isDeleted || post.approvalStatus !== 'approved') {
      return reply.code(404).send({ error: '帖子不存在' });
    }

    // 统一校验所属话题可见性（isDeleted / isPrivate / topic.read / approvalStatus）
    const topicVis = await checkTopicVisibility({
      topicId: post.topicId,
      user: request.user,
      permission: fastify.permission,
    });
    if (!topicVis.visible) {
      return reply.code(404).send({ error: '帖子不存在' });
    }

    try {
      await db.transaction(async (tx) => {
        await tx.insert(likes).values({
          userId: request.user.id,
          postId: id
        });
        await tx.update(posts).set({
          likeCount: sql`${posts.likeCount} + 1`
        }).where(eq(posts.id, id));
      });
    } catch (err) {
      if (err.code === '23505' || err.cause?.code === '23505') {
        return reply.code(400).send({ error: '帖子已点赞' });
      }
      throw err;
    }

    // 为帖子所有者创建通知
    if (post.userId !== request.user.id) {
      // 检查是否存在拉黑关系
      const blocked = await isBlocked(request.user.id, post.userId);
      if (!blocked) {
        // 区分被赞的是话题正文（postNumber=1）还是回复，供前端通知文案区分
        const isTopicContent = post.postNumber === 1;
        await fastify.notification.send({
          userId: post.userId,
          type: 'like',
          triggeredByUserId: request.user.id,
          targetType: 'post',
          targetId: id,
          dedupeKey: `like:post:${id}:by:${request.user.id}`,
          dedupeMode: 'upsert',
          topicId: post.topicId,
          postId: id,
          message: `${request.user.name || request.user.username} 赞了你的${isTopicContent ? '话题' : '回复'}`,
          metadata: {
            isTopicContent,
            topicId: post.topicId,
            postId: id,
          },
        });
      }

      // 积分奖励：给被点赞者发放积分
      if (fastify.eventBus) {
        fastify.eventBus.emit(EVENTS.POST_LIKED, {
          postId: id,
          postAuthorId: post.userId,
          userId: request.user.id
        });
      }
    }

    return { message: 'Post liked successfully' };
  });

  // 取消点赞帖子
  fastify.delete('/:id/like', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['posts'],
      description: '取消点赞帖子',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'number' }
        }
      }
    }
  }, async (request, reply) => {
    const { id } = request.params;

    const [post] = await db.select().from(posts).where(eq(posts.id, id)).limit(1);
    if (!post || post.isDeleted) {
      return reply.code(404).send({ error: '帖子不存在' });
    }

    const topicVis = await checkTopicVisibility({
      topicId: post.topicId,
      user: request.user,
      permission: fastify.permission,
    });
    if (!topicVis.visible) {
      return reply.code(404).send({ error: '帖子不存在' });
    }

    let removedLike = false;
    await db.transaction(async (tx) => {
      const deleted = await tx
        .delete(likes)
        .where(and(eq(likes.userId, request.user.id), eq(likes.postId, id)))
        .returning();

      if (deleted.length > 0) {
        removedLike = true;
        await tx.update(posts).set({
          likeCount: sql`GREATEST(${posts.likeCount} - 1, 0)`
        }).where(eq(posts.id, id));
      }
    });

    // 取消点赞时撤回对应的未读点赞通知，防止反复点赞刷屏
    if (removedLike && post.userId !== request.user.id) {
      await fastify.notification.revoke({
        userId: post.userId,
        dedupeKey: `like:post:${id}:by:${request.user.id}`,
        unreadOnly: true,
      });
    }

    return { message: 'Like removed successfully' };
  });

  // 批量删除回复（需要 dashboard.posts 权限）
  fastify.post('/batch-delete', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['posts'],
      description: '批量删除回复（需要 dashboard.posts 权限）',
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
  }, async (request, reply) => {
    const { ids, permanent = false } = request.body;

    const { conditions } = await fastify.permission.check(request, 'dashboard.posts');
    if (permanent && !conditions?.allowPermanent) {
      return reply.code(403).send({ error: '没有彻底删除的权限' });
    }

    const postList = await db
      .select({
        id: posts.id,
        topicId: posts.topicId,
        postNumber: posts.postNumber,
        isDeleted: posts.isDeleted,
        approvalStatus: posts.approvalStatus,
        categoryId: topics.categoryId,
      })
      .from(posts)
      .innerJoin(topics, eq(posts.topicId, topics.id))
      .where(inArray(posts.id, ids));

    const deletable = postList.filter((p) => p.postNumber > 1);
    if (deletable.length === 0) {
      return reply.code(404).send({ error: '未找到可删除的回复' });
    }

    const allowedCategoryIds = await fastify.permission.getAllowedCategories(request, 'dashboard.posts');
    if (allowedCategoryIds !== null) {
      const allowedSet = new Set(allowedCategoryIds);
      if (deletable.some((p) => !allowedSet.has(p.categoryId))) {
        return reply.code(403).send({ error: '包含您无权管理的分类下的回复' });
      }
    }

    const targetIds = deletable.map((p) => p.id);
    const affectedTopicIds = [...new Set(deletable.map((p) => p.topicId))].sort((a, b) => a - b);

    await db.transaction(async (tx) => {
      const activeApprovedByTopic = new Map();

      if (permanent) {
        const lockedPosts = await tx
          .select({
            id: posts.id,
            topicId: posts.topicId,
            isDeleted: posts.isDeleted,
            approvalStatus: posts.approvalStatus,
          })
          .from(posts)
          .where(inArray(posts.id, targetIds))
          .for('update');

        for (const p of lockedPosts) {
          if (!p.isDeleted && p.approvalStatus === 'approved') {
            activeApprovedByTopic.set(p.topicId, (activeApprovedByTopic.get(p.topicId) || 0) + 1);
          }
        }

        await tx.delete(likes).where(inArray(likes.postId, targetIds));
        await tx.update(posts).set({ replyToPostId: null }).where(inArray(posts.replyToPostId, targetIds));
        await tx.delete(posts).where(inArray(posts.id, targetIds));
      } else {
        const newlyDeleted = await tx
          .update(posts)
          .set({
            isDeleted: true,
            deletedAt: new Date(),
            deletedBy: request.user.id,
          })
          .where(and(inArray(posts.id, targetIds), eq(posts.isDeleted, false)))
          .returning({
            id: posts.id,
            topicId: posts.topicId,
            approvalStatus: posts.approvalStatus,
          });

        for (const p of newlyDeleted) {
          if (p.approvalStatus === 'approved') {
            activeApprovedByTopic.set(p.topicId, (activeApprovedByTopic.get(p.topicId) || 0) + 1);
          }
        }
      }

      for (const tId of affectedTopicIds) {
        await recalcTopicPostCountersAfterDeleteInTx(tx, {
          topicId: tId,
          decrementCount: activeApprovedByTopic.get(tId) || 0,
          clearedAcceptedPostIds: targetIds,
        });
      }
    });

    // 取消被批量删除回复的待审队列项（自动触发待审回复预扣积分退还）
    if (fastify.moderation && targetIds.length > 0) {
      await fastify.moderation
        .cancelPendingBatch({
          targetType: 'post',
          targetIds,
          reason: permanent ? '回复已批量彻底删除' : '回复已批量删除',
        })
        .catch(() => {});
    }

    return {
      message: permanent ? '回复已批量彻底删除' : '回复已批量删除',
      count: targetIds.length,
    };
  });

  // 恢复已软删除的回复（需要 dashboard.posts 权限）
  fastify.post('/:id/restore', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['posts'],
      description: '恢复已软删除的回复（需要 dashboard.posts 权限）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'number' },
        },
      },
    },
  }, async (request, reply) => {
    const { id } = request.params;
    const [post] = await db
      .select({
        id: posts.id,
        topicId: posts.topicId,
        postNumber: posts.postNumber,
        isDeleted: posts.isDeleted,
        categoryId: topics.categoryId,
      })
      .from(posts)
      .innerJoin(topics, eq(posts.topicId, topics.id))
      .where(eq(posts.id, id))
      .limit(1);

    if (!post) {
      return reply.code(404).send({ error: '回复不存在' });
    }

    await fastify.permission.check(request, 'dashboard.posts', {
      categoryId: post.categoryId,
    });

    if (!post.isDeleted) {
      return { message: '回复未处于删除状态' };
    }

    await db.transaction(async (tx) => {
      const restored = await tx
        .update(posts)
        .set({ isDeleted: false, deletedAt: null, deletedBy: null })
        .where(and(eq(posts.id, id), eq(posts.isDeleted, true)))
        .returning({ id: posts.id, approvalStatus: posts.approvalStatus });

      // 仅对已过审的回复补回 postCount 与 lastPostAt（未过审回复软删时未扣减，恢复时不递增）
      if (restored.length > 0 && post.postNumber > 1 && restored[0].approvalStatus === 'approved') {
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
            ...(latestPost && {
              lastPostAt: latestPost.createdAt,
              lastPostUserId: latestPost.userId,
            }),
            updatedAt: sql`${topics.updatedAt}`,
          })
          .where(eq(topics.id, post.topicId));
      }
    });

    return { message: '回复已恢复' };
  });

  // 获取帖子编辑历史（Diff 对比）
  fastify.get('/:id/revisions', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['posts'],
      description: '获取帖子编辑历史记录',
      params: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'number' } },
      },
    },
  }, async (request, reply) => {
    const { id } = request.params;
    const [post] = await db
      .select({
        id: posts.id,
        topicId: posts.topicId,
        userId: posts.userId,
        postNumber: posts.postNumber,
        isDeleted: posts.isDeleted,
        approvalStatus: posts.approvalStatus,
      })
      .from(posts)
      .where(eq(posts.id, id))
      .limit(1);

    if (!post || post.isDeleted) {
      return reply.code(404).send({ error: '帖子不存在' });
    }

    const topicVis = await checkTopicVisibility({
      topicId: post.topicId,
      user: request.user ?? null,
      permission: fastify.permission,
    });
    if (!topicVis.visible) {
      return reply.code(404).send({ error: '帖子不存在' });
    }

    const canManage = await fastify.permission.can(request, 'dashboard.posts', {
      categoryId: topicVis.topic.categoryId,
    });
    const isPostAuthor = request.user && request.user.id === post.userId;
    if (post.approvalStatus !== 'approved' && !canManage && !isPostAuthor) {
      return reply.code(404).send({ error: '帖子不存在' });
    }

    let revisions = await listPostRevisions(id);

    // 首帖历史版本同样执行 :::protected 脱敏（预查一次 hasReplied 复用，避免 N+1 查库）
    if (post.postNumber === 1 && revisions.length > 0) {
      const canBypassProtected = Boolean(topicVis.isAuthor || topicVis.canManage || canManage);
      const precomputedHasReplied = canBypassProtected
        ? true
        : await hasUserRepliedToTopic({
            topicId: post.topicId,
            userId: request.user?.id ?? null,
          });

      revisions = await Promise.all(
        revisions.map(async (rev) => {
          const [prevRedacted, nextRedacted] = await Promise.all([
            redactProtectedContent({
              content: rev.previousContent,
              topicId: post.topicId,
              userId: request.user?.id ?? null,
              isAuthor: !!topicVis.isAuthor,
              canManage: !!(topicVis.canManage || canManage),
              precomputedHasReplied,
            }),
            redactProtectedContent({
              content: rev.newContent,
              topicId: post.topicId,
              userId: request.user?.id ?? null,
              isAuthor: !!topicVis.isAuthor,
              canManage: !!(topicVis.canManage || canManage),
              precomputedHasReplied,
            }),
          ]);
          return {
            ...rev,
            previousContent: prevRedacted.content,
            newContent: nextRedacted.content,
          };
        })
      );
    }

    return {
      items: revisions,
      canRestore: Boolean(canManage || isPostAuthor),
      canDelete: Boolean(canManage),
      maxRevisions: MAX_REVISIONS_PER_POST,
    };
  });

  // 恢复帖子至指定历史版本修改前的内容（仅作者或版主/管理员）
  fastify.post('/:id/revisions/:revisionId/restore', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['posts'],
      description: '恢复帖子至指定历史版本修改前的内容',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id', 'revisionId'],
        properties: {
          id: { type: 'number' },
          revisionId: { type: 'number' },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { id, revisionId } = request.params;
      const [post] = await db
        .select({
          id: posts.id,
          topicId: posts.topicId,
          userId: posts.userId,
          postNumber: posts.postNumber,
          approvalStatus: posts.approvalStatus,
          isDeleted: posts.isDeleted,
        })
        .from(posts)
        .where(eq(posts.id, id))
        .limit(1);

      if (!post || post.isDeleted) {
        return reply.code(404).send({ error: '帖子不存在' });
      }

      const topicVis = await checkTopicVisibility({
        topicId: post.topicId,
        user: request.user,
        permission: fastify.permission,
      });
      if (!topicVis.visible) {
        return reply.code(404).send({ error: '帖子不存在' });
      }

      const canManage = await fastify.permission.can(request, 'dashboard.posts', {
        categoryId: topicVis.topic.categoryId,
      });
      const isOwner = request.user.id === post.userId;
      if (!canManage && !isOwner) {
        return reply.code(403).send({ error: '没有权限恢复该帖子' });
      }

      if (topicVis.topic.isClosed && !canManage) {
        return reply.code(403).send({ error: '话题已关闭，无法恢复帖子' });
      }

      // 与普通编辑一致：走三层审核决策引擎（修复此前误读已废弃的 content_moderation_enabled）
      const targetType = post.postNumber === 1 ? OPLOG_TARGET_TYPES.TOPIC : OPLOG_TARGET_TYPES.POST;
      const targetId = post.postNumber === 1 ? post.topicId : id;
      const revPreview = await getPostRevisionById(id, revisionId);
      if (!revPreview) {
        return reply.code(404).send({ error: '历史版本不存在' });
      }

      let evalResult = null;
      if (isOwner && !canManage) {
        const restoredText = `${revPreview.previousTitle || topicVis.topic.title}\n${revPreview.previousContent || ''}`;
        evalResult = await fastify.moderation.evaluate({
          targetType,
          operation: post.approvalStatus === 'rejected' ? 'resubmit' : 'edit',
          request,
          context: { categoryId: topicVis.topic.categoryId },
          content: restoredText,
        });
        if (evalResult.decision === 'reject') {
          return reply.code(400).send({
            error: evalResult.rejectReason || '待恢复的历史内容未通过安全风控检测',
          });
        }
      }

      // 已过审帖子由普通作者恢复历史版本且命中审核 → 走 stage 暂存修订，线上继续保留已过审旧版
      if (evalResult?.decision === 'review' && post.approvalStatus === 'approved') {
        const [livePost] = await db
          .select({ content: posts.content })
          .from(posts)
          .where(eq(posts.id, id))
          .limit(1);

        const restoredTitle = post.postNumber === 1 && revPreview.previousTitle ? revPreview.previousTitle : null;
        const restoreReason = revPreview.version === 1 ? '恢复至初始版本' : `恢复至 v${revPreview.version} 修改前`;

        await fastify.moderation.stageChange({
          targetType,
          targetId,
          operation: 'edit',
          submittedBy: request.user.id,
          scopeKey: topicVis.topic.categoryId ? `category:${topicVis.topic.categoryId}` : null,
          triggerSource: evalResult.triggerSource || 'manual',
          riskSignals: evalResult.riskSignals || null,
          payload:
            post.postNumber === 1
              ? {
                  title: restoredTitle || undefined,
                  content: revPreview.previousContent,
                  editReason: restoreReason,
                  editorId: request.user.id,
                }
              : {
                  content: revPreview.previousContent,
                  editReason: restoreReason,
                  editorId: request.user.id,
                },
          snapshot: {
            title: restoredTitle || topicVis.topic.title,
            excerpt: revPreview.previousContent,
            content: revPreview.previousContent,
            href: post.postNumber === 1 ? `/topic/${post.topicId}` : getPostHref(post.topicId, post.postNumber),
            hrefLabel: post.postNumber === 1 ? '查看话题' : '查看回复',
            diff:
              post.postNumber === 1
                ? {
                    kind: 'fields',
                    before: { 标题: topicVis.topic.title, 正文: livePost?.content ?? '' },
                    after: { 标题: restoredTitle || topicVis.topic.title, 正文: revPreview.previousContent },
                  }
                : {
                    kind: 'text',
                    before: livePost?.content ?? '',
                    after: revPreview.previousContent,
                  },
            meta: [
              { label: '变更类型', value: `历史版本恢复（${restoreReason}）` },
              ...(post.postNumber > 1 ? [{ label: '楼层', value: `#${post.postNumber}` }] : []),
            ],
          },
        });

        return {
          message: '历史版本恢复已提交审核，审核通过前仍展示当前内容',
          pendingRevision: true,
          requiresApproval: true,
          restoredVersion: revPreview.version,
        };
      }

      const requiresGateReapproval = Boolean(
        evalResult?.decision === 'review' && post.approvalStatus !== 'approved'
      );
      const shouldDirectApproveRejected = Boolean(
        evalResult?.decision === 'approve' && post.approvalStatus === 'rejected'
      );

      // 被驳回（已退费）的回复通过历史版本恢复重提时，同步重新预扣回复积分
      let restoreDeductedCost = 0;
      let restoreDeductRefId = null;
      if (
        post.postNumber > 1 &&
        post.approvalStatus === 'rejected' &&
        (requiresGateReapproval || shouldDirectApproveRejected)
      ) {
        const charged = await chargeReplyCreditIfNeeded(request, {
          topicId: post.topicId,
          refPrefix: `post_reply_restore_${id}`,
        });
        restoreDeductedCost = charged.deductedReplyCost;
        restoreDeductRefId = charged.deductRefId;
      }

      let result;
      try {
        result = await restorePostRevision(id, revisionId, request.user.id, {
          nextApprovalStatus: requiresGateReapproval
            ? 'pending'
            : shouldDirectApproveRejected
              ? 'approved'
              : null,
        });
      } catch (restoreErr) {
        await rollbackReplyCredit(request.user.id, {
          topicId: post.topicId,
          deductedReplyCost: restoreDeductedCost,
          deductRefId: restoreDeductRefId,
        });
        throw restoreErr;
      }

      if (shouldDirectApproveRejected) {
        if (post.postNumber === 1) {
          await db.transaction((tx) => incrementTopicTagCountsInTx(tx, post.topicId));
          await publishApprovedTopicEffects(fastify, post.topicId);
        } else if (result.post) {
          await db.transaction((tx) => applyApprovedPostCountersInTx(tx, result.post));
          await publishApprovedPostEffects(fastify, result.post.id);
        }
      }

      if (canManage && fastify.moderation) {
        await fastify.moderation
          .cancelPending({
            targetType,
            targetId,
            reason: '管理员已直接恢复历史版本',
          })
          .catch(() => {});
      }

      if (requiresGateReapproval) {
        await fastify.moderation.enqueueGate({
          targetType,
          targetId,
          operation: post.approvalStatus === 'rejected' ? 'resubmit' : 'create',
          submittedBy: request.user.id,
          scopeKey: topicVis.topic.categoryId ? `category:${topicVis.topic.categoryId}` : null,
          triggerSource: evalResult?.triggerSource || 'resubmit',
          riskSignals: evalResult?.riskSignals || null,
          skipSetStatus: true,
          meta:
            restoreDeductedCost > 0
              ? {
                  creditDeducted: restoreDeductedCost,
                  deductRefId: restoreDeductRefId,
                  topicId: post.topicId,
                }
              : undefined,
          snapshot: {
            title: result.restoredTitle || topicVis.topic.title,
            excerpt: result.post?.content || null,
            content: result.post?.content || null,
            href: post.postNumber === 1 ? `/topic/${post.topicId}` : getPostHref(post.topicId, post.postNumber),
            hrefLabel: post.postNumber === 1 ? '查看话题' : '查看回复',
            meta: [{ label: '原因', value: '历史版本恢复重审' }],
          },
        });

        if (post.postNumber === 1) {
          fastify.eventBus?.emit(EVENTS.TOPIC_PENDING, {
            id: topicVis.topic.id,
            userId: topicVis.topic.userId,
            title: topicVis.topic.title,
            slug: topicVis.topic.slug,
            categoryId: topicVis.topic.categoryId,
            createdAt: topicVis.topic.createdAt,
          });
        } else {
          fastify.eventBus?.emit(EVENTS.POST_PENDING, {
            id: result.post?.id ?? id,
            userId: post.userId,
            topicId: post.topicId,
            postNumber: post.postNumber,
            createdAt: post.createdAt,
          });
        }
      }

      const baseMessage =
        result.restoredVersion === 1 ? '已恢复至初始版本' : '已恢复至修改前的内容';

      return {
        message: requiresGateReapproval ? `${baseMessage}，等待重新审核后公开` : baseMessage,
        requiresApproval: requiresGateReapproval,
        ...result,
      };
    } catch (err) {
      if (err.statusCode) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });

  // 辅助函数：校验帖子存在且当前用户具备对应分类的 dashboard.posts 管理权限
  // 直接按帖子所属分类校验 dashboard.posts，避免仅具帖子管理权的版主受限于私有/待审话题的 dashboard.topics 权限
  async function resolveManageablePost(request, postId, forbiddenMessage) {
    const [post] = await db
      .select({
        id: posts.id,
        topicId: posts.topicId,
        postNumber: posts.postNumber,
        isDeleted: posts.isDeleted,
        topicTitle: topics.title,
        categoryId: topics.categoryId,
        topicIsDeleted: topics.isDeleted,
      })
      .from(posts)
      .innerJoin(topics, eq(topics.id, posts.topicId))
      .where(eq(posts.id, postId))
      .limit(1);

    if (!post || post.isDeleted || post.topicIsDeleted) {
      throw Object.assign(new Error('帖子不存在'), { statusCode: 404 });
    }

    const canManage = await fastify.permission.can(request, 'dashboard.posts', {
      categoryId: post.categoryId,
    });
    if (!canManage) {
      throw Object.assign(new Error(forbiddenMessage), { statusCode: 403 });
    }

    return post;
  }

  // 辅助函数：构造编辑历史清理的操作日志目标信息（严禁写入被删除的敏感历史正文）
  function buildRevisionOplogTarget(post) {
    if (post.postNumber === 1) {
      return {
        targetType: OPLOG_TARGET_TYPES.TOPIC,
        targetId: post.topicId,
        targetLabel: post.topicTitle?.slice(0, 100) || null,
      };
    }
    return {
      targetType: OPLOG_TARGET_TYPES.POST,
      targetId: post.id,
      targetLabel: `#${post.postNumber} 楼`,
    };
  }

  // 删除单条编辑历史（仅版主/管理员，用于彻底抹除含敏感或违规内容的历史快照）
  fastify.delete('/:id/revisions/:revisionId', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['posts'],
      description: '删除单条帖子编辑历史（需管理权限）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id', 'revisionId'],
        properties: {
          id: { type: 'number' },
          revisionId: { type: 'number' },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { id, revisionId } = request.params;
      const post = await resolveManageablePost(request, id, '没有权限删除编辑历史');
      const deleted = await deletePostRevision(id, revisionId);

      if (fastify.oplog) {
        await fastify.oplog.add({
          action: OPLOG_ACTIONS.DELETE_REVISION,
          ...buildRevisionOplogTarget(post),
          moderatorId: request.user.id,
          reason: `删除了编辑历史 v${deleted.version}`,
          metadata: {
            postId: id,
            revisionId: deleted.id,
            version: deleted.version,
          },
          ip: request.ip,
        });
      }

      return {
        message: '已删除该条编辑历史',
        deletedId: deleted.id,
        version: deleted.version,
      };
    } catch (err) {
      if (err.statusCode) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });

  // 清空某帖子的全部编辑历史（仅版主/管理员）
  fastify.delete('/:id/revisions', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['posts'],
      description: '清空帖子全部编辑历史（需管理权限）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'number' },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { id } = request.params;
      const post = await resolveManageablePost(request, id, '没有权限清空编辑历史');
      const { deletedCount } = await clearPostRevisions(id);

      if (deletedCount > 0 && fastify.oplog) {
        await fastify.oplog.add({
          action: OPLOG_ACTIONS.CLEAR_REVISIONS,
          ...buildRevisionOplogTarget(post),
          moderatorId: request.user.id,
          reason: `清空了全部 ${deletedCount} 条编辑历史`,
          metadata: {
            postId: id,
            deletedCount,
          },
          ip: request.ip,
        });
      }

      return {
        message: '已清空该帖的编辑历史',
        deletedCount,
      };
    } catch (err) {
      if (err.statusCode) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });

  // 切换帖子多态 Emoji 表情反应
  fastify.post('/:id/reactions', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['posts'],
      description: '添加或取消帖子的 Emoji 表情反应',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'number' } },
      },
      body: {
        type: 'object',
        required: ['emoji'],
        properties: {
          emoji: { type: 'string', minLength: 1, maxLength: 16 },
        },
      },
    },
  }, async (request, reply) => {
    const { id } = request.params;
    const { emoji } = request.body;

    const [post] = await db
      .select({ id: posts.id, topicId: posts.topicId, isDeleted: posts.isDeleted, approvalStatus: posts.approvalStatus })
      .from(posts)
      .where(eq(posts.id, id))
      .limit(1);

    if (!post || post.isDeleted || post.approvalStatus !== 'approved') {
      return reply.code(404).send({ error: '帖子不存在' });
    }

    const topicVis = await checkTopicVisibility({
      topicId: post.topicId,
      user: request.user,
      permission: fastify.permission,
    });
    if (!topicVis.visible) {
      return reply.code(404).send({ error: '帖子不存在' });
    }

    try {
      const result = await togglePostReaction(id, request.user.id, emoji);
      publishTopicEvent(post.topicId, 'reaction_updated', {
        postId: id,
        emoji,
        added: result.added,
      });
      return result;
    } catch (err) {
      if (err.statusCode) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });
}
