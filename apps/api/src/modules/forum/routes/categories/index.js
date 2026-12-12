import db from '#core/db/index.js';
import { roles } from '#core/db/schema.js';
import { categories, topics } from '#modules/forum/db/schema.js';
import { eq, ne, sql, desc, ilike, and, or, count, inArray } from 'drizzle-orm';
import { generateSlug } from '#core/utils/slug.js';
import {
  checkCategoryAccess,
  escapeLike,
  getReadableCategoryIds,
  loadCategoryHierarchy,
  normalizeRoleIds,
  wouldCreateCategoryCycle,
} from '../../services/visibilityService.js';

/**
 * 校验并过滤 allowedRoleIds（排除 guest 与不存在的角色 ID）
 */
async function sanitizeAllowedRoleIds(rawIds) {
  const ids = normalizeRoleIds(rawIds);
  if (ids.length === 0) return [];

  const validRoles = await db
    .select({ id: roles.id })
    .from(roles)
    .where(and(inArray(roles.id, ids), ne(roles.slug, 'guest')));

  const validSet = new Set(validRoles.map((r) => r.id));
  return ids.filter((id) => validSet.has(id));
}

export default async function categoryRoutes(fastify, options) {
  // 获取可分配给私有分类的角色列表（排除 guest；仅分类管理者可访问）
  // 注意：静态路由需放在 '/:slug' 之前
  fastify.get('/assignable-roles', {
    preHandler: [fastify.requirePermission('dashboard.categories')],
    schema: {
      tags: ['categories', 'admin'],
      description: '获取私有分类可授权的角色列表（仅分类管理者）',
      security: [{ bearerAuth: [] }],
    },
  }, async () => {
    return db
      .select({
        id: roles.id,
        slug: roles.slug,
        name: roles.name,
        description: roles.description,
        color: roles.color,
        isSystem: roles.isSystem,
        priority: roles.priority,
      })
      .from(roles)
      .where(ne(roles.slug, 'guest'))
      .orderBy(desc(roles.priority), roles.id);
  });

  // 批量更新分类排序（仅管理员）
  // 注意：此路由需要放在 GET '/' 之前，避免被通配符路由覆盖
  fastify.patch('/batch-reorder', {
    preHandler: [fastify.requirePermission('dashboard.categories')],
    schema: {
      tags: ['categories', 'admin'],
      description: '批量更新分类排序（仅管理员）',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['items'],
        properties: {
          items: {
            type: 'array',
            items: {
              type: 'object',
              required: ['id', 'position'],
              properties: {
                id: { type: 'number' },
                position: { type: 'number' }
              }
            }
          }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            message: { type: 'string' },
            updated: { type: 'number' }
          }
        }
      }
    }
  }, async (request, reply) => {
    const { items } = request.body;

    if (!items || items.length === 0) {
      return reply.code(400).send({ error: '排序项不能为空' });
    }

    // 批量更新每个分类的 position
    let updatedCount = 0;
    for (const item of items) {
      const [updated] = await db
        .update(categories)
        .set({ position: item.position })
        .where(eq(categories.id, item.id))
        .returning();
      
      if (updated) {
        updatedCount++;
      }
    }

    return { message: '排序更新成功', updated: updatedCount };
  });

  // 获取所有分类
  fastify.get('/', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['categories'],
      description: '获取所有分类（平铺返回）',
      querystring: {
        type: 'object',
        properties: {
          isFeatured: { type: 'boolean' },
          search: { type: 'string' }
        }
      }
    }
  }, async (request, reply) => {
    const { isFeatured, search } = request.query;
    const { user } = request;

    // 构建查询条件
    let conditions = [];

    // 添加搜索条件
    if (search && search.trim()) {
      const pattern = `%${escapeLike(search.trim())}%`;
      conditions.push(
        or(
          ilike(categories.name, pattern),
          ilike(categories.description, pattern)
        )
      );
    }

    // 添加精选过滤
    if (isFeatured !== undefined) {
      conditions.push(eq(categories.isFeatured, isFeatured));
    }

    // 构建查询
    let query = db.select().from(categories);
    if (conditions.length > 0) {
      query = query.where(and(...conditions));
    }

    // 排序：精选分类优先，其后按 position 升序、name 升序（全部版块均支持排序）
    let allCategories;
    if (isFeatured === true) {
      allCategories = await query.orderBy(
        categories.position,
        categories.name
      );
    } else {
      allCategories = await query.orderBy(
        desc(categories.isFeatured),
        categories.position,
        categories.name
      );
    }

    // 统一经 visibilityService 计算当前用户可读分类（含祖先私有继承、allowedRoleIds、管理者与 RBAC）
    const hierarchy = await loadCategoryHierarchy();
    const readableIds = await getReadableCategoryIds({
      request,
      permission: fastify.permission,
      includePrivateForManager: true,
      hierarchy,
    });
    const readableSet = new Set(readableIds);
    allCategories = allCategories.filter((cat) => readableSet.has(cat.id));

    const canManageCategories = await fastify.permission.can(request, 'dashboard.categories');

    // 批量查询话题统计信息与最新话题（2 次查询替代 3N+1 轮询）
    const categoryIds = allCategories.map((c) => c.id);
    if (categoryIds.length === 0) {
      return [];
    }

    const topicStatConditions = [
      inArray(topics.categoryId, categoryIds),
      eq(topics.isDeleted, false),
      ...(!canManageCategories ? [eq(topics.approvalStatus, 'approved')] : []),
    ];

    const [statsRows, latestRows] = await Promise.all([
      db
        .select({
          categoryId: topics.categoryId,
          topicCount: count(),
          postCount: sql`COALESCE(SUM(${topics.postCount}), 0)`,
          viewCount: sql`COALESCE(SUM(${topics.viewCount}), 0)`,
        })
        .from(topics)
        .where(and(...topicStatConditions))
        .groupBy(topics.categoryId),

      db
        .selectDistinctOn([topics.categoryId], {
          categoryId: topics.categoryId,
          id: topics.id,
          title: topics.title,
          slug: topics.slug,
          createdAt: topics.createdAt,
          updatedAt: topics.updatedAt,
        })
        .from(topics)
        .where(and(...topicStatConditions))
        .orderBy(topics.categoryId, desc(topics.lastPostAt), desc(topics.id)),
    ]);

    const statsByCategory = new Map(statsRows.map((r) => [r.categoryId, r]));
    const latestByCategory = new Map(latestRows.map((r) => [r.categoryId, r]));

    const categoriesWithStats = allCategories.map((category) => {
      const stat = statsByCategory.get(category.id);
      const latest = latestByCategory.get(category.id);
      const effectiveIsPrivate = hierarchy.isEffectivelyPrivate(category.id);
      return {
        ...category,
        effectiveIsPrivate,
        // 仅分类管理者可查看具体的角色 ID 配置，避免向普通用户暴露角色策略
        allowedRoleIds: canManageCategories ? normalizeRoleIds(category.allowedRoleIds) : [],
        topicCount: stat ? Number(stat.topicCount) : 0,
        postCount: stat ? Number(stat.postCount) : 0,
        viewCount: stat ? Number(stat.viewCount) : 0,
        latestTopic: latest
          ? {
              id: latest.id,
              title: latest.title,
              slug: latest.slug,
              createdAt: latest.createdAt,
              updatedAt: latest.updatedAt,
            }
          : null,
      };
    });

    // 平铺返回所有分类，不组装层级结构
    return categoriesWithStats;
  });

  // 获取单个分类
  fastify.get('/:slug', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['categories'],
      description: '根据标识获取分类',
      params: {
        type: 'object',
        required: ['slug'],
        properties: {
          slug: { type: 'string' }
        }
      }
    }
  }, async (request, reply) => {
    const { slug } = request.params;
    const { user } = request;

    const [category] = await db.select().from(categories).where(eq(categories.slug, slug)).limit(1);

    if (!category) {
      return reply.code(404).send({ error: '分类不存在' });
    }

    const hierarchy = await loadCategoryHierarchy();
    const access = await checkCategoryAccess({
      categoryId: category.id,
      user: request.user ?? null,
      permission: fastify.permission,
      hierarchy,
    });

    // 无权限访问私有或受限分类统一返回 404，不暴露私有 slug 存在性
    if (!access.allowed) {
      return reply.code(404).send({ error: '分类不存在' });
    }

    const canManageCategories = await fastify.permission.can(request, 'dashboard.categories');

    // 获取有效话题数量（排除已软删与未审核话题）
    const [{ count: topicCount }] = await db
      .select({ count: count() })
      .from(topics)
      .where(
        and(
          eq(topics.categoryId, category.id),
          eq(topics.isDeleted, false),
          ...(!access.isManager ? [eq(topics.approvalStatus, 'approved')] : [])
        )
      );

    // 获取子分类（经同一可见性引擎过滤私有与无权限子分类）
    const readableIds = await getReadableCategoryIds({
      request,
      permission: fastify.permission,
      includePrivateForManager: true,
      hierarchy,
    });
    const readableSet = new Set(readableIds);

    let subcategories = await db
      .select()
      .from(categories)
      .where(eq(categories.parentId, category.id))
      .orderBy(
        desc(categories.isFeatured),
        categories.position,
        categories.name
      );

    subcategories = subcategories
      .filter((sub) => readableSet.has(sub.id))
      .map((sub) => ({
        ...sub,
        effectiveIsPrivate: hierarchy.isEffectivelyPrivate(sub.id),
        allowedRoleIds: canManageCategories ? normalizeRoleIds(sub.allowedRoleIds) : [],
      }));

    return {
      ...category,
      effectiveIsPrivate: access.effectiveIsPrivate,
      allowedRoleIds: canManageCategories ? normalizeRoleIds(category.allowedRoleIds) : [],
      topicCount,
      subcategories
    };
  });

  // 创建分类（仅管理员）
  fastify.post('/', {
    preHandler: [fastify.requirePermission('dashboard.categories')],
    schema: {
      tags: ['categories', 'admin'],
      description: '创建新分类（仅管理员）',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', maxLength: 100 },
          slug: { type: 'string', maxLength: 100 },
          description: { type: 'string' },
          color: { type: 'string', pattern: '^#[0-9A-Fa-f]{6}$' },
          icon: { type: 'string', maxLength: 50 },
          parentId: { type: ['number', 'null'] },
          position: { type: 'number' },
          isPrivate: { type: 'boolean' },
          allowedRoleIds: { type: 'array', items: { type: 'number' } },
          isFeatured: { type: 'boolean' }
        }
      }
    }
  }, async (request, reply) => {
    const { name, description, color, icon, parentId, position, isPrivate, allowedRoleIds, isFeatured } = request.body;
    let { slug } = request.body;

    // 未提供标识时自动生成，并限制长度
    if (!slug) {
      slug = generateSlug(name, { maxLength: 100 });
    }

    // 检查标识是否已存在
    const [existing] = await db.select().from(categories).where(eq(categories.slug, slug)).limit(1);
    if (existing) {
      return reply.code(400).send({ error: '该标识的分类已存在' });
    }

    // 如提供父分类则校验其存在，并检测父分类链是否私有
    let parentIsEffectivelyPrivate = false;
    if (parentId) {
      const hierarchy = await loadCategoryHierarchy();
      if (!hierarchy.map.has(parentId)) {
        return reply.code(404).send({ error: '父分类不存在' });
      }
      parentIsEffectivelyPrivate = hierarchy.isEffectivelyPrivate(parentId);
    }

    const finalIsPrivate = Boolean(isPrivate);
    const finalAllowedRoleIds = finalIsPrivate ? await sanitizeAllowedRoleIds(allowedRoleIds) : [];
    // 私有分类或其子分类不允许设为公开精选导航
    const finalIsFeatured = (finalIsPrivate || parentIsEffectivelyPrivate) ? false : Boolean(isFeatured);

    const [newCategory] = await db.insert(categories).values({
      name,
      slug,
      description,
      color: color || '#000000',
      icon,
      parentId,
      position: position !== undefined ? position : 0,
      isPrivate: finalIsPrivate,
      allowedRoleIds: finalAllowedRoleIds,
      isFeatured: finalIsFeatured,
    }).returning();

    return {
      ...newCategory,
      effectiveIsPrivate: finalIsPrivate || parentIsEffectivelyPrivate,
    };
  });

  // 更新分类（仅管理员）
  fastify.patch('/:id', {
    preHandler: [fastify.requirePermission('dashboard.categories')],
    schema: {
      tags: ['categories', 'admin'],
      description: '更新分类（仅管理员）',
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
        properties: {
          name: { type: 'string', maxLength: 100 },
          slug: { type: 'string', maxLength: 100 },
          description: { type: 'string' },
          color: { type: 'string', pattern: '^#[0-9A-Fa-f]{6}$' },
          icon: { type: 'string', maxLength: 50 },
          parentId: { type: ['number', 'null'] },
          position: { type: 'number' },
          isPrivate: { type: 'boolean' },
          allowedRoleIds: { type: 'array', items: { type: 'number' } },
          isFeatured: { type: 'boolean' }
        }
      }
    }
  }, async (request, reply) => {
    const { id } = request.params;

    const [category] = await db.select().from(categories).where(eq(categories.id, id)).limit(1);

    if (!category) {
      return reply.code(404).send({ error: '分类不存在' });
    }

    // 若标识变更则检查唯一性
    if (request.body.slug && request.body.slug !== category.slug) {
      const [existing] = await db.select().from(categories).where(eq(categories.slug, request.body.slug)).limit(1);
      if (existing) {
        return reply.code(400).send({ error: '该标识的分类已存在' });
      }
    }

    const hierarchy = await loadCategoryHierarchy();
    const nextParentId = request.body.parentId !== undefined ? request.body.parentId : category.parentId;

    // 若变更父分类，校验父分类存在且不构成环
    if (request.body.parentId !== undefined && request.body.parentId !== null) {
      if (!hierarchy.map.has(request.body.parentId)) {
        return reply.code(404).send({ error: '父分类不存在' });
      }
      if (await wouldCreateCategoryCycle(id, request.body.parentId)) {
        return reply.code(400).send({ error: '不能将父分类设置为自身或其子分类' });
      }
    }

    const updates = { ...request.body };
    const nextIsPrivate =
      request.body.isPrivate !== undefined ? Boolean(request.body.isPrivate) : Boolean(category.isPrivate);
    const parentIsEffectivelyPrivate =
      nextParentId != null ? hierarchy.isEffectivelyPrivate(nextParentId) : false;

    if (!nextIsPrivate) {
      // 切回公开分类时清空残留角色白名单
      updates.allowedRoleIds = [];
    } else if (request.body.allowedRoleIds !== undefined) {
      updates.allowedRoleIds = await sanitizeAllowedRoleIds(request.body.allowedRoleIds);
    }

    // 私有分类或私有父分类下的子分类不允许开启公开精选
    if (nextIsPrivate || parentIsEffectivelyPrivate) {
      updates.isFeatured = false;
    }

    const [updatedCategory] = await db.update(categories).set(updates).where(eq(categories.id, id)).returning();

    // 若本分类变为有效私有（自身新设为私有，或被移入私有父分类下），同步关闭全部子孙分类的公开精选标记
    const wasEffectivelyPrivate = hierarchy.isEffectivelyPrivate(id);
    const nextEffectivelyPrivate = nextIsPrivate || parentIsEffectivelyPrivate;
    if (nextEffectivelyPrivate && !wasEffectivelyPrivate) {
      const descendants = [];
      const queue = [id];
      const visited = new Set([id]);
      while (queue.length > 0) {
        const cur = queue.shift();
        for (const row of hierarchy.rows) {
          if (row.parentId === cur && !visited.has(row.id)) {
            visited.add(row.id);
            descendants.push(row.id);
            queue.push(row.id);
          }
        }
      }
      if (descendants.length > 0) {
        await db
          .update(categories)
          .set({ isFeatured: false })
          .where(inArray(categories.id, descendants));
      }
    }

    return {
      ...updatedCategory,
      effectiveIsPrivate: nextIsPrivate || parentIsEffectivelyPrivate,
    };
  });

  // 删除分类（仅管理员）
  fastify.delete('/:id', {
    preHandler: [fastify.requirePermission('dashboard.categories')],
    schema: {
      tags: ['categories', 'admin'],
      description: '删除分类（仅管理员）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'number' }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            message: { type: 'string' }
          }
        }
      }
    }
  }, async (request, reply) => {
    const { id } = request.params;

    const [category] = await db.select().from(categories).where(eq(categories.id, id)).limit(1);

    if (!category) {
      return reply.code(404).send({ error: '分类不存在' });
    }

    // 检查分类下是否有子分类
    const [childCount] = await db
      .select({ count: count() })
      .from(categories)
      .where(eq(categories.parentId, id));

    if (childCount.count > 0) {
      return reply.code(400).send({ error: '无法删除包含子分类的分类，请先移除或迁移子分类' });
    }

    // 检查分类下是否有话题
    const [topicCount] = await db.select({ count: count() }).from(topics).where(eq(topics.categoryId, id));

    if (topicCount.count > 0) {
      return reply.code(400).send({ error: '无法删除包含话题的分类' });
    }

    await db.delete(categories).where(eq(categories.id, id));

    return { message: '分类删除成功' };
  });
}
