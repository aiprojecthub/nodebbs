/**
 * 角色管理 API
 * 仅管理员可访问
 */

import { eq, desc, ne, inArray } from 'drizzle-orm';
import db from '../../db/index.js';
import { roles, permissions, rolePermissions, userRoles, users } from '../../db/schema.js';
import { getRbacConfig, ALLOWED_ROLES_PERMISSIONS } from '../../config/rbac.js';

export default async function rolesRoutes(fastify, options) {
  const { permission } = fastify;

  // ============ RBAC 配置 API ============

  // 获取 RBAC 配置（公开接口，用于前端渲染）
  fastify.get(
    '/config',
    {
      schema: {
        tags: ['roles'],
        description: '获取 RBAC 配置（模块、操作定义）',
        response: {
          200: {
            type: 'object',
            properties: {
              modules: { type: 'array', items: { type: 'object', additionalProperties: true } },
              commonActions: { type: 'array', items: { type: 'object', additionalProperties: true } },
              moduleSpecialActions: { type: 'object', additionalProperties: { type: 'array', items: { type: 'object', additionalProperties: true } } },
              conditionTypes: { type: 'object', additionalProperties: { type: 'object', additionalProperties: true } },
              // 每项形如 { key, options?, defaultValue? }；additionalProperties 必须为 true，
              // 否则权限侧的特化字段会被 Fastify 的 response 序列化静默丢弃
              permissionConditions: {
                type: 'object',
                additionalProperties: {
                  type: 'array',
                  items: { type: 'object', additionalProperties: true },
                },
              },
              allowedRolePermissions: { type: 'object', additionalProperties: { type: 'array', items: { type: 'string' } } },
            },
          },
        },
      },
    },
    async (request, reply) => {
      return getRbacConfig();
    }
  );

  // ============ 角色 CRUD ============

  // 获取所有角色
  fastify.get(
    '/',
    {
      preHandler: [fastify.requirePermission('dashboard.roles')],
      schema: {
        tags: ['roles'],
        description: '获取所有角色列表',
        response: {
          200: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'number' },
                slug: { type: 'string' },
                name: { type: 'string' },
                description: { type: 'string' },
                color: { type: 'string' },
                icon: { type: 'string' },
                isSystem: { type: 'boolean' },
                isDefault: { type: 'boolean' },
                isDisplayed: { type: 'boolean' },
                priority: { type: 'number' },
                managedBy: { type: ['string', 'null'] },
                managedLabel: { type: ['string', 'null'] },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const [allRoles, managedRolesMap] = await Promise.all([
        permission.getAllRoles(),
        fastify.roleLifecycle?.getManagedRoles
          ? fastify.roleLifecycle.getManagedRoles()
          : Promise.resolve(new Map()),
      ]);
      return allRoles.map((r) => {
        const managed = managedRolesMap.get(r.id);
        return {
          ...r,
          managedBy: managed?.source || null,
          managedLabel: managed?.label || null,
        };
      });
    }
  );

  // 获取公开角色信息（无需登录）
  fastify.get(
    '/public',
    {
      schema: {
        tags: ['roles'],
        description: '获取公开角色信息（用于展示）',
        response: {
          200: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                slug: { type: 'string' },
                name: { type: 'string' },
                color: { type: 'string' },
                icon: { type: 'string' },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const publicRoles = await db
        .select({
          slug: roles.slug,
          name: roles.name,
          color: roles.color,
          icon: roles.icon,
        })
        .from(roles)
        .where(eq(roles.isDisplayed, true))
        .orderBy(desc(roles.priority));
      return publicRoles;
    }
  );

  // 角色选项（登录可访问）
  // 供普通用户在内容侧按角色授权时选择，如话题附件的「限定角色可下载」。
  // 与 /public 的差别：带 id（授权需要）、不限于 isDisplayed；但只暴露展示字段。
  fastify.get(
    '/options',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['roles'],
        description: '获取可选角色列表（用于内容侧按角色授权）',
        security: [{ bearerAuth: [] }],
        response: {
          200: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'number' },
                name: { type: 'string' },
                color: { type: ['string', 'null'] },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      return db
        .select({
          id: roles.id,
          name: roles.name,
          color: roles.color,
        })
        .from(roles)
        // guest 是未登录用户的角色，按角色授权时选它没有意义（下载本身就要求登录）
        .where(ne(roles.slug, 'guest'))
        .orderBy(desc(roles.priority));
    }
  );

  // 创建角色
  fastify.post(
    '/',
    {
      preHandler: [fastify.requirePermission('dashboard.roles')],
      schema: {
        tags: ['roles'],
        description: '创建新角色',
        body: {
          type: 'object',
          required: ['slug', 'name'],
          properties: {
            slug: { type: 'string', minLength: 1, maxLength: 50 },
            name: { type: 'string', minLength: 1, maxLength: 100 },
            description: { type: 'string' },
            color: { type: 'string' },
            icon: { type: 'string' },
            isDefault: { type: 'boolean' },
            isDisplayed: { type: 'boolean' },
            priority: { type: 'number' },
          },
        },
      },
    },
    async (request, reply) => {
      const { slug, name, description, color, icon, isDefault, isDisplayed, priority } = request.body;

      // 检查 slug 是否已存在
      const existing = await permission.getRoleBySlug(slug);
      if (existing) {
        return reply.code(400).send({ error: '角色标识已存在' });
      }

      const [newRole] = await db
        .insert(roles)
        .values({
          slug,
          name,
          description,
          color,
          icon,
          isSystem: false,
          isDefault: isDefault || false,
          isDisplayed: isDisplayed !== false,
          priority: priority || 0,
        })
        .returning();

      return newRole;
    }
  );

  // 获取角色详情
  fastify.get(
    '/:id',
    {
      preHandler: [fastify.requirePermission('dashboard.roles')],
      schema: {
        tags: ['roles'],
        description: '获取角色详情',
        params: {
          type: 'object',
          properties: {
            id: { type: 'number' },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const [role] = await db.select().from(roles).where(eq(roles.id, id)).limit(1);

      if (!role) {
        return reply.code(404).send({ error: '角色不存在' });
      }

      // 获取角色的权限
      const rolePerms = await permission.getRolePermissions(id);

      return { ...role, permissions: rolePerms };
    }
  );

  // 更新角色
  fastify.patch(
    '/:id',
    {
      preHandler: [fastify.requirePermission('dashboard.roles')],
      schema: {
        tags: ['roles'],
        description: '更新角色',
        params: {
          type: 'object',
          properties: {
            id: { type: 'number' },
          },
        },
        body: {
          type: 'object',
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 100 },
            description: { type: 'string' },
            color: { type: 'string' },
            icon: { type: 'string' },
            isDefault: { type: 'boolean' },
            isDisplayed: { type: 'boolean' },
            priority: { type: 'number' },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const updateData = { ...request.body };

      const [role] = await db.select().from(roles).where(eq(roles.id, id)).limit(1);
      if (!role) {
        return reply.code(404).send({ error: '角色不存在' });
      }

      // 系统角色不允许修改 slug
      if (role.isSystem && updateData.slug) {
        delete updateData.slug;
      }

      const [updated] = await db
        .update(roles)
        .set(updateData)
        .where(eq(roles.id, id))
        .returning();

      // 清除角色展示信息缓存，确保 displayRole 及时更新
      await permission.invalidateRolesDisplayCache();

      return updated;
    }
  );

  // 删除角色
  fastify.delete(
    '/:id',
    {
      preHandler: [fastify.requirePermission('dashboard.roles')],
      schema: {
        tags: ['roles'],
        description: '删除角色',
        params: {
          type: 'object',
          properties: {
            id: { type: 'number' },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;

      const [role] = await db.select().from(roles).where(eq(roles.id, id)).limit(1);
      if (!role) {
        return reply.code(404).send({ error: '角色不存在' });
      }

      if (role.isSystem) {
        return reply.code(400).send({ error: '系统角色不能删除' });
      }

      // 删除前通知扩展执行关联校验或清理（如 membership 拦截删除绑定角色、invitations 清理对应角色规则）
      if (fastify.roleLifecycle) {
        try {
          await fastify.roleLifecycle.runBeforeDelete(role);
        } catch (error) {
          if (error.statusCode) {
            return reply.code(error.statusCode).send({ error: error.message });
          }
          throw error;
        }
      }

      // 校验通过后再清除拥有该角色的用户的权限缓存
      await permission.clearRolePermissionCache(id);

      await db.delete(roles).where(eq(roles.id, id));

      return { success: true, message: '角色已删除' };
    }
  );

  // ============ 角色权限管理 ============

  // 获取角色权限
  fastify.get(
    '/:id/permissions',
    {
      preHandler: [fastify.requirePermission('dashboard.roles')],
      schema: {
        tags: ['roles'],
        description: '获取角色的权限列表',
      },
    },
    async (request, reply) => {
      const { id } = request.params;

      const [role] = await db.select().from(roles).where(eq(roles.id, parseInt(id))).limit(1);
      if (!role) {
        return reply.code(404).send({ error: '角色不存在' });
      }

      const perms = await permission.getRolePermissions(id);
      return perms;
    }
  );

  // 设置角色权限
  fastify.put(
    '/:id/permissions',
    {
      preHandler: [fastify.requirePermission('dashboard.roles')],
      schema: {
        tags: ['roles'],
        description: '设置角色的权限',
        body: {
          type: 'object',
          required: ['permissions'],
          properties: {
            permissions: {
              type: 'array',
              items: {
                type: 'object',
                required: ['permissionId'],
                properties: {
                  permissionId: { type: 'number' },
                  conditions: { type: ['object', 'null'] },
                },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const { permissions: permissionConfigs } = request.body;

      const [role] = await db.select().from(roles).where(eq(roles.id, id)).limit(1);
      if (!role) {
        return reply.code(404).send({ error: '角色不存在' });
      }

      // 服务端强制校验角色允许的权限白名单，防止绕过前端 UI 给 guest/user 等内置角色授予高危权限（如 system.bypass_rate_limit）
      const allowedSlugs = ALLOWED_ROLES_PERMISSIONS[role.slug];
      if (Array.isArray(allowedSlugs) && permissionConfigs.length > 0) {
        const requestedIds = [...new Set(permissionConfigs.map((p) => p.permissionId))];
        const permRows = await db
          .select({ id: permissions.id, slug: permissions.slug })
          .from(permissions)
          .where(inArray(permissions.id, requestedIds));
        const allowedSet = new Set(allowedSlugs);
        const disallowed = permRows.filter((p) => !allowedSet.has(p.slug));
        if (disallowed.length > 0) {
          return reply.code(400).send({
            error: `角色「${role.name}」不允许授予以下权限: ${disallowed.map((p) => p.slug).join(', ')}`,
          });
        }
      }

      await permission.setRolePermissions(id, permissionConfigs);

      return { success: true, message: '权限已更新' };
    }
  );

  // ============ 用户角色管理 ============

  // 获取用户的角色
  fastify.get(
    '/users/:userId/roles',
    {
      preHandler: [fastify.requirePermission('dashboard.roles')],
      schema: {
        tags: ['roles'],
        description: '获取用户的角色列表',
        params: {
          type: 'object',
          properties: {
            userId: { type: 'number' },
          },
        },
      },
    },
    async (request, reply) => {
      const { userId } = request.params;
      const userRolesList = await permission.getUserRoles(userId);
      return userRolesList;
    }
  );

  // 为用户分配角色
  fastify.post(
    '/users/:userId/roles',
    {
      preHandler: [fastify.requirePermission('dashboard.roles')],
      schema: {
        tags: ['roles'],
        description: '为用户分配角色',
        params: {
          type: 'object',
          properties: {
            userId: { type: 'number' },
          },
        },
        body: {
          type: 'object',
          required: ['roleId'],
          properties: {
            roleId: { type: 'number' },
            expiresAt: { type: 'string', format: 'date-time' },
          },
        },
      },
    },
    async (request, reply) => {
      const { userId } = request.params;
      const { roleId, expiresAt } = request.body;

      // 检查用户是否存在
      const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      if (!user) {
        return reply.code(404).send({ error: '用户不存在' });
      }

      // 检查角色是否存在
      const [role] = await db.select().from(roles).where(eq(roles.id, roleId)).limit(1);
      if (!role) {
        return reply.code(404).send({ error: '角色不存在' });
      }

      // 保护扩展托管角色，禁止人工绕过扩展直接分配
      if (fastify.roleLifecycle?.getManagedRoles) {
        const managedRolesMap = await fastify.roleLifecycle.getManagedRoles();
        if (managedRolesMap.has(roleId)) {
          const meta = managedRolesMap.get(roleId);
          return reply.code(400).send({
            error: `角色已由「${meta?.label || '系统扩展'}」托管，请前往对应管理页面授予或变更，勿在此手动分配`,
          });
        }
      }

      await permission.assignRoleToUser(userId, roleId, {
        expiresAt: expiresAt ? new Date(expiresAt) : null,
        assignedBy: request.user.id,
      });

      // 同步更新 users.role 字段（向后兼容）
      // 使用最高优先级角色作为主角色
      const userRolesList = await permission.getUserRoles(userId);
      const primaryRole = userRolesList.sort((a, b) => b.priority - a.priority)[0];
      if (primaryRole) {
        await db.update(users).set({ role: primaryRole.slug }).where(eq(users.id, userId));
      }

      // 清除用户缓存
      await fastify.clearUserCache(userId);

      return { success: true, message: '角色已分配' };
    }
  );

  // 移除用户角色
  fastify.delete(
    '/users/:userId/roles/:roleId',
    {
      preHandler: [fastify.requirePermission('dashboard.roles')],
      schema: {
        tags: ['roles'],
        description: '移除用户的角色',
        params: {
          type: 'object',
          properties: {
            userId: { type: 'number' },
            roleId: { type: 'number' },
          },
        },
      },
    },
    async (request, reply) => {
      const { userId, roleId } = request.params;

      // 保护扩展托管角色，禁止人工绕过扩展直接移除
      if (fastify.roleLifecycle?.getManagedRoles) {
        const managedRolesMap = await fastify.roleLifecycle.getManagedRoles();
        if (managedRolesMap.has(roleId)) {
          const meta = managedRolesMap.get(roleId);
          return reply.code(400).send({
            error: `角色已由「${meta?.label || '系统扩展'}」托管，请前往对应管理页面撤销或变更，勿在此手动移除`,
          });
        }
      }

      await permission.removeRoleFromUser(userId, roleId);

      // 同步更新 users.role 字段（向后兼容）
      const userRolesList = await permission.getUserRoles(userId);
      const primaryRole = userRolesList.sort((a, b) => b.priority - a.priority)[0];
      await db
        .update(users)
        .set({ role: primaryRole ? primaryRole.slug : 'user' })
        .where(eq(users.id, userId));

      // 清除用户缓存
      await fastify.clearUserCache(userId);

      return { success: true, message: '角色已移除' };
    }
  );

  // ============ 权限列表 ============

  // 获取所有权限
  fastify.get(
    '/permissions',
    {
      preHandler: [fastify.requirePermission('dashboard.roles')],
      schema: {
        tags: ['roles'],
        description: '获取所有权限列表',
      },
    },
    async (request, reply) => {
      const allPermissions = await permission.getAllPermissions();

      // 按模块分组
      const grouped = {};
      for (const perm of allPermissions) {
        if (!grouped[perm.module]) {
          grouped[perm.module] = [];
        }
        grouped[perm.module].push(perm);
      }

      return { permissions: allPermissions, grouped };
    }
  );

  // 创建权限
  fastify.post(
    '/permissions',
    {
      preHandler: [fastify.requirePermission('dashboard.roles')],
      schema: {
        tags: ['roles'],
        description: '创建新权限',
        body: {
          type: 'object',
          required: ['slug', 'name', 'module', 'action'],
          properties: {
            slug: { type: 'string', minLength: 1, maxLength: 100 },
            name: { type: 'string', minLength: 1, maxLength: 100 },
            description: { type: 'string' },
            module: { type: 'string', minLength: 1, maxLength: 50 },
            action: { type: 'string', minLength: 1, maxLength: 50 },
            resourceType: { type: 'string' },
          },
        },
      },
    },
    async (request, reply) => {
      const { slug, name, description, module, action, resourceType } = request.body;

      // 检查 slug 是否已存在
      const [existing] = await db
        .select()
        .from(permissions)
        .where(eq(permissions.slug, slug))
        .limit(1);

      if (existing) {
        return reply.code(400).send({ error: '权限标识已存在' });
      }

      const [newPermission] = await db
        .insert(permissions)
        .values({
          slug,
          name,
          description,
          module,
          action,
          resourceType,
          isSystem: false,
        })
        .returning();

      return newPermission;
    }
  );

  // 更新权限
  fastify.patch(
    '/permissions/:id',
    {
      preHandler: [fastify.requirePermission('dashboard.roles')],
      schema: {
        tags: ['roles'],
        description: '更新权限',
        params: {
          type: 'object',
          properties: {
            id: { type: 'number' },
          },
        },
        body: {
          type: 'object',
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 100 },
            description: { type: 'string' },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const updateData = request.body;

      const [permission] = await db
        .select()
        .from(permissions)
        .where(eq(permissions.id, id))
        .limit(1);

      if (!permission) {
        return reply.code(404).send({ error: '权限不存在' });
      }

      // 系统权限不允许修改 slug、module、action
      if (permission.isSystem) {
        delete updateData.slug;
        delete updateData.module;
        delete updateData.action;
      }

      const [updated] = await db
        .update(permissions)
        .set(updateData)
        .where(eq(permissions.id, id))
        .returning();

      return updated;
    }
  );

  // 删除权限
  fastify.delete(
    '/permissions/:id',
    {
      preHandler: [fastify.requirePermission('dashboard.roles')],
      schema: {
        tags: ['roles'],
        description: '删除权限',
        params: {
          type: 'object',
          properties: {
            id: { type: 'number' },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;

      const [permission] = await db
        .select()
        .from(permissions)
        .where(eq(permissions.id, id))
        .limit(1);

      if (!permission) {
        return reply.code(404).send({ error: '权限不存在' });
      }

      if (permission.isSystem) {
        return reply.code(400).send({ error: '系统权限不能删除' });
      }

      await db.delete(permissions).where(eq(permissions.id, id));

      return { success: true, message: '权限已删除' };
    }
  );
}
