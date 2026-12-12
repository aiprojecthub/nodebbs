import db from '#core/db/index.js';
import { categories, topics, posts } from '#modules/forum/db/schema.js';
import { and, eq, gt } from 'drizzle-orm';

// :::protected{attrs}\n...\n::: 块（行首 ::: 结束）
export const PROTECTED_BLOCK_PATTERN = String.raw`:::protected\{([^}]*)\}\n([\s\S]*?)^:::\s*$`;

/**
 * 规范化角色 ID 数组（去重、转为正整数）
 * @param {unknown} value
 * @returns {number[]}
 */
export function normalizeRoleIds(value) {
  if (!Array.isArray(value)) return [];
  const unique = new Set();
  for (const item of value) {
    const id = Number(item);
    if (Number.isInteger(id) && id > 0) {
      unique.add(id);
    }
  }
  return [...unique];
}

/**
 * 转义 LIKE / ILIKE 通配符，防止用户输入 % 或 _ 触发全表通配扫描。
 * @param {string} value
 * @returns {string}
 */
export function escapeLike(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

/**
 * 剥离所有 :::protected{...}::: 块（含截断导致的未闭合尾部），供摘要与搜索结果安全展示。
 * @param {string|null|undefined} text
 * @returns {string}
 */
export function stripProtectedBlocks(text) {
  if (!text) return '';
  return String(text)
    .replace(new RegExp(PROTECTED_BLOCK_PATTERN, 'gm'), '')
    .replace(/:::protected\{[^}]*\}[\s\S]*$/m, '');
}

/**
 * 检查指定用户是否已在话题中发表过有效回复（用于受保护块批量脱敏预查，避免 N+1）
 */
export async function hasUserRepliedToTopic({ topicId, userId }) {
  if (!userId) return false;
  const replyRows = await db
    .select({ id: posts.id })
    .from(posts)
    .where(
      and(
        eq(posts.topicId, topicId),
        eq(posts.userId, userId),
        gt(posts.postNumber, 1),
        eq(posts.isDeleted, false),
        eq(posts.approvalStatus, 'approved')
      )
    )
    .limit(1);
  return replyRows.length > 0;
}

/**
 * 检查文本是否包含受保护块，并对无权查看的用户执行服务端脱敏。
 * 用于主题详情首帖与单帖 GET /api/posts/:id 保持完全一致的保护语义。
 *
 * @param {object} params
 * @param {string} params.content
 * @param {number} params.topicId
 * @param {number|null} params.userId
 * @param {boolean} params.isAuthor
 * @param {boolean} params.canManage
 * @param {boolean|null} [params.precomputedHasReplied] - 批量脱敏时预查好的回复状态，避免重复查库
 * @returns {Promise<{ content: string, hasProtectedContent: boolean, hasReplied: boolean }>}
 */
export async function redactProtectedContent({
  content,
  topicId,
  userId,
  isAuthor,
  canManage,
  precomputedHasReplied = null,
}) {
  const raw = content || '';
  const testRe = new RegExp(PROTECTED_BLOCK_PATTERN, 'gm');
  const hasProtectedContent = testRe.test(raw);
  if (!hasProtectedContent) {
    return { content: raw, hasProtectedContent: false, hasReplied: false };
  }

  let hasReplied = false;
  if (isAuthor || canManage) {
    hasReplied = true;
  } else if (typeof precomputedHasReplied === 'boolean') {
    hasReplied = precomputedHasReplied;
  } else if (userId) {
    hasReplied = await hasUserRepliedToTopic({ topicId, userId });
  }

  const replaceRe = new RegExp(PROTECTED_BLOCK_PATTERN, 'gm');
  const redacted = raw.replace(replaceRe, (match, attrsStr) => {
    if (isAuthor || canManage) return match;

    const typeMatch = attrsStr.match(/type="([^"]*)"/);
    const type = typeMatch ? typeMatch[1] : '';

    switch (type) {
      case 'reply':
        if (hasReplied) return match;
        break;
      default:
        break;
    }

    return `:::protected-hidden{type="${type}"}\n:::`;
  });

  return { content: redacted, hasProtectedContent: true, hasReplied };
}

/**
 * 一次性加载全部分类层级元信息，用于计算有效私有链路（祖先私有自动向子孙继承）与环检测。
 * @returns {Promise<{
 *   rows: Array<{ id: number, parentId: number|null, isPrivate: boolean, allowedRoleIds: number[] }>,
 *   map: Map<number, { id: number, parentId: number|null, isPrivate: boolean, allowedRoleIds: number[] }>,
 *   getPrivateChain: (categoryId: number) => Array<{ id: number, allowedRoleIds: number[] }>,
 *   isEffectivelyPrivate: (categoryId: number) => boolean,
 *   getPublicCategoryIds: () => number[],
 * }>}
 */
export async function loadCategoryHierarchy() {
  const rawRows = await db
    .select({
      id: categories.id,
      parentId: categories.parentId,
      isPrivate: categories.isPrivate,
      allowedRoleIds: categories.allowedRoleIds,
    })
    .from(categories);

  const rows = rawRows.map((r) => ({
    id: r.id,
    parentId: r.parentId,
    isPrivate: Boolean(r.isPrivate),
    allowedRoleIds: normalizeRoleIds(r.allowedRoleIds),
  }));

  const map = new Map(rows.map((r) => [r.id, r]));

  const getPrivateChain = (categoryId) => {
    const chain = [];
    const visited = new Set();
    let current = map.get(categoryId);
    while (current && !visited.has(current.id)) {
      visited.add(current.id);
      if (current.isPrivate) {
        chain.push({
          id: current.id,
          allowedRoleIds: current.allowedRoleIds,
        });
      }
      current = current.parentId != null ? map.get(current.parentId) : null;
    }
    return chain;
  };

  const isEffectivelyPrivate = (categoryId) => getPrivateChain(categoryId).length > 0;
  const getPublicCategoryIds = () =>
    rows.filter((r) => !isEffectivelyPrivate(r.id)).map((r) => r.id);

  return { rows, map, getPrivateChain, isEffectivelyPrivate, getPublicCategoryIds };
}

/**
 * 校验用户是否有权访问指定分类（单一权威实现）。
 * 规则：
 * 1. 祖先任意一层为私有，则当前分类有效私有；
 * 2. 有效私有分类对未登录访客一律不可见；
 * 3. 具备 dashboard.categories 或该分类 dashboard.topics 权限的管理者始终可访问；
 * 4. 普通登录用户需同时命中私有链路中每一层的 allowedRoleIds 且具备 RBAC topic.read 权限；
 * 5. 公开分类遵循 RBAC topic.read 条件。
 *
 * @param {object} params
 * @param {number} params.categoryId
 * @param {object|null} [params.user]
 * @param {object} params.permission - fastify.permission
 * @param {object} [params.hierarchy] - 可复用 loadCategoryHierarchy() 结果避免重复查库
 * @returns {Promise<{ allowed: boolean, effectiveIsPrivate: boolean, isManager: boolean, canManageTopics: boolean }>}
 */
export async function checkCategoryAccess({ categoryId, user, permission, hierarchy }) {
  const h = hierarchy || (await loadCategoryHierarchy());
  const cat = h.map.get(categoryId);
  if (!cat) {
    return { allowed: false, effectiveIsPrivate: false, isManager: false, canManageTopics: false };
  }

  const privateChain = h.getPrivateChain(categoryId);
  const effectiveIsPrivate = privateChain.length > 0;
  const userId = user?.id ?? null;

  const [canManageCategories, canManageTopics] = userId
    ? await Promise.all([
        permission.hasPermission(userId, 'dashboard.categories'),
        permission.hasPermission(userId, 'dashboard.topics', { categoryId }),
      ])
    : [false, false];

  const isManager = canManageCategories || canManageTopics;

  if (effectiveIsPrivate) {
    if (!userId) {
      return { allowed: false, effectiveIsPrivate: true, isManager: false, canManageTopics: false };
    }
    if (!isManager) {
      const userRoles = await permission.getUserRoles(userId);
      const userRoleIdSet = new Set(userRoles.map((r) => Number(r.id)));
      const matchesAllPrivateLayers = privateChain.every(
        (layer) =>
          layer.allowedRoleIds.length > 0 &&
          layer.allowedRoleIds.some((roleId) => userRoleIdSet.has(roleId))
      );
      if (!matchesAllPrivateLayers) {
        return { allowed: false, effectiveIsPrivate: true, isManager: false, canManageTopics: false };
      }
    }
  }

  if (!isManager) {
    const canRead = await permission.hasPermission(userId, 'topic.read', { categoryId });
    if (!canRead) {
      return { allowed: false, effectiveIsPrivate, isManager: false, canManageTopics: false };
    }
  }

  return { allowed: true, effectiveIsPrivate, isManager, canManageTopics };
}

/**
 * 统一校验当前用户是否有权查看指定话题（单一权威实现）。
 * 规则：isDeleted、分类有效私有 + allowedRoleIds、RBAC topic.read、approvalStatus 全部逐条校验。
 *
 * @param {object} params
 * @param {number} params.topicId
 * @param {object|null} [params.user] - request.user
 * @param {object} params.permission - fastify.permission
 * @param {boolean} [params.allowDeleted=false] - 管理者是否允许查看已软删话题
 * @returns {Promise<{ visible: boolean, topic?: object, isAuthor?: boolean, canManage?: boolean, effectiveIsPrivate?: boolean }>}
 */
export async function checkTopicVisibility({ topicId, user, permission, allowDeleted = false }) {
  const [topic] = await db
    .select({
      id: topics.id,
      title: topics.title,
      userId: topics.userId,
      categoryId: topics.categoryId,
      isDeleted: topics.isDeleted,
      isClosed: topics.isClosed,
      approvalStatus: topics.approvalStatus,
      categoryIsPrivate: categories.isPrivate,
    })
    .from(topics)
    .innerJoin(categories, eq(categories.id, topics.categoryId))
    .where(eq(topics.id, topicId))
    .limit(1);

  if (!topic) {
    return { visible: false };
  }

  const userId = user?.id ?? null;
  const isAuthor = userId !== null && userId === topic.userId;

  const access = await checkCategoryAccess({
    categoryId: topic.categoryId,
    user,
    permission,
  });

  const canManage = access.canManageTopics;

  if (topic.isDeleted && (!allowDeleted || !canManage)) {
    return { visible: false, topic, isAuthor, canManage, effectiveIsPrivate: access.effectiveIsPrivate };
  }

  if (!access.allowed) {
    return { visible: false, topic, isAuthor, canManage, effectiveIsPrivate: access.effectiveIsPrivate };
  }

  if (topic.approvalStatus !== 'approved' && !isAuthor && !canManage) {
    return { visible: false, topic, isAuthor, canManage, effectiveIsPrivate: access.effectiveIsPrivate };
  }

  return { visible: true, topic, isAuthor, canManage, effectiveIsPrivate: access.effectiveIsPrivate };
}

/**
 * 计算当前请求在列表/搜索/分类目录场景中可读的分类 ID 集合。
 * 统一处理：祖先私有继承、allowedRoleIds 角色授权、管理者权限（dashboard.categories / dashboard.topics）以及 RBAC topic.read。
 *
 * @param {object} params
 * @param {object} params.request
 * @param {object} params.permission - fastify.permission
 * @param {boolean} [params.includePrivateForManager=true] - 传 false 时强制按纯公开访客语义过滤（用于 Sitemap / RSS）
 * @param {object} [params.hierarchy] - 可选的已加载分类层级
 * @returns {Promise<number[]>} 可读分类 ID 数组（为空表示无任何可读分类）
 */
export async function getReadableCategoryIds({
  request,
  permission,
  includePrivateForManager = true,
  hierarchy,
}) {
  const h = hierarchy || (await loadCategoryHierarchy());
  if (h.rows.length === 0) return [];

  const userId = includePrivateForManager ? (request?.user?.id ?? null) : null;
  const effectiveRequest = includePrivateForManager ? request : { ...request, user: null };

  const [allowedByRbac, canManageAllCategories, managedTopicCategoryIds, userRoles] = await Promise.all([
    permission.getAllowedCategories(effectiveRequest, 'topic.read'),
    userId ? permission.hasPermission(userId, 'dashboard.categories') : false,
    userId ? permission.getAllowedCategories(effectiveRequest, 'dashboard.topics') : [],
    userId ? permission.getUserRoles(userId) : [],
  ]);

  const rbacSet = Array.isArray(allowedByRbac) ? new Set(allowedByRbac) : null;
  const managedTopicAll = managedTopicCategoryIds === null;
  const managedTopicSet = Array.isArray(managedTopicCategoryIds)
    ? new Set(managedTopicCategoryIds)
    : null;
  const userRoleIdSet = new Set(userRoles.map((r) => Number(r.id)));

  const readableIds = [];

  for (const row of h.rows) {
    const privateChain = h.getPrivateChain(row.id);
    const effectiveIsPrivate = privateChain.length > 0;
    const isManagerForCat =
      Boolean(userId) &&
      (canManageAllCategories || managedTopicAll || Boolean(managedTopicSet?.has(row.id)));

    if (effectiveIsPrivate) {
      if (!userId) continue;
      if (!isManagerForCat) {
        const matchesAllLayers = privateChain.every(
          (layer) =>
            layer.allowedRoleIds.length > 0 &&
            layer.allowedRoleIds.some((roleId) => userRoleIdSet.has(roleId))
        );
        if (!matchesAllLayers) continue;
      }
    }

    if (!isManagerForCat && rbacSet !== null && !rbacSet.has(row.id)) {
      continue;
    }

    readableIds.push(row.id);
  }

  return readableIds;
}

/**
 * 一次性加载分类树并安全收集指定分类及全部子孙分类 ID（防环、避免 N+1 递归查询）。
 *
 * @param {number} rootCategoryId
 * @returns {Promise<number[]>}
 */
export async function getCategoryWithDescendants(rootCategoryId) {
  const all = await db
    .select({ id: categories.id, parentId: categories.parentId })
    .from(categories);

  const childrenMap = new Map();
  for (const row of all) {
    if (row.parentId != null) {
      if (!childrenMap.has(row.parentId)) childrenMap.set(row.parentId, []);
      childrenMap.get(row.parentId).push(row.id);
    }
  }

  const visited = new Set([rootCategoryId]);
  const queue = [rootCategoryId];
  while (queue.length > 0) {
    const current = queue.shift();
    const children = childrenMap.get(current) || [];
    for (const childId of children) {
      if (!visited.has(childId)) {
        visited.add(childId);
        queue.push(childId);
      }
    }
  }

  return [...visited];
}

/**
 * 校验将 categoryId 的父分类改为 newParentId 是否会造成环。
 *
 * @param {number} categoryId
 * @param {number|null|undefined} newParentId
 * @returns {Promise<boolean>} true 表示会产生环（非法）
 */
export async function wouldCreateCategoryCycle(categoryId, newParentId) {
  if (newParentId == null) return false;
  if (newParentId === categoryId) return true;

  const descendants = await getCategoryWithDescendants(categoryId);
  return descendants.includes(newParentId);
}
