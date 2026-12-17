import db from '../../../db/index.js';
import { invitationCodes } from '../schema.js';
import { eq, and, desc, sql, or, like, count } from 'drizzle-orm';
import {
  generateInvitationCode,
  generateInvitationCodesBatch,
  validateInvitationCode,
  disableInvitationCode,
  enableInvitationCode,
  getInvitationStats,
} from '../services/invitationService.js';

/**
 * 邀请码路由（仅开放公开校验与管理员管理接口）
 */
export default async function invitationsRoutes(fastify) {
  // 公开：验证邀请码是否有效（注册页使用）
  fastify.post(
    '/validate',
    {
      config: { rateLimitTier: 'auth' },
      schema: {
        tags: ['invitations'],
        description: '验证邀请码是否有效',
        body: {
          type: 'object',
          required: ['code'],
          properties: {
            code: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              valid: { type: 'boolean' },
              message: { type: 'string' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const { code } = request.body;
        if (!code || !code.trim()) {
          return { valid: false, message: '请提供邀请码' };
        }
        const result = await validateInvitationCode(code.trim());
        return { valid: result.valid, message: result.message };
      } catch (error) {
        fastify.log.error(error, '验证邀请码时出错');
        return reply.code(500).send({ error: '验证邀请码失败' });
      }
    }
  );

  // ============= 管理员 API =============

  // 获取所有邀请码（管理员）
  fastify.get(
    '/all',
    {
      preHandler: [fastify.requirePermission('dashboard.invitations')],
      schema: {
        tags: ['invitations', 'admin'],
        description: '获取所有邀请码列表（管理员）',
        security: [{ bearerAuth: [] }],
        querystring: {
          type: 'object',
          properties: {
            page: { type: 'number', minimum: 1, default: 1 },
            limit: { type: 'number', minimum: 1, maximum: 100, default: 20 },
            status: {
              type: 'string',
              enum: ['active', 'used', 'expired', 'disabled'],
            },
            createdBy: { type: 'number' },
            search: { type: 'string' },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const { page = 1, limit = 20, status, createdBy, search } = request.query;
        const offset = (page - 1) * limit;

        const conditions = [];
        if (status) {
          conditions.push(eq(invitationCodes.status, status));
        }
        if (createdBy) {
          conditions.push(eq(invitationCodes.createdBy, createdBy));
        }
        if (search) {
          conditions.push(
            or(
              like(invitationCodes.code, `%${search}%`),
              like(invitationCodes.note, `%${search}%`)
            )
          );
        }

        const codes = await db
          .select({
            id: invitationCodes.id,
            code: invitationCodes.code,
            status: invitationCodes.status,
            maxUses: invitationCodes.maxUses,
            usedCount: invitationCodes.usedCount,
            expiresAt: invitationCodes.expiresAt,
            note: invitationCodes.note,
            createdAt: invitationCodes.createdAt,
            usedAt: invitationCodes.usedAt,
            createdBy: invitationCodes.createdBy,
            creatorUsername: sql`creator.username`,
            creatorName: sql`creator.name`,
            creatorAvatar: sql`creator.avatar`,
            usedBy: invitationCodes.usedBy,
            usedByUsername: sql`used_user.username`,
            usedByName: sql`used_user.name`,
            usedByAvatar: sql`used_user.avatar`,
          })
          .from(invitationCodes)
          .leftJoin(
            sql`users as creator`,
            eq(invitationCodes.createdBy, sql`creator.id`)
          )
          .leftJoin(
            sql`users as used_user`,
            eq(invitationCodes.usedBy, sql`used_user.id`)
          )
          .where(conditions.length > 0 ? and(...conditions) : undefined)
          .orderBy(desc(invitationCodes.createdAt))
          .limit(limit)
          .offset(offset);

        const [{ count: total }] = await db
          .select({ count: count() })
          .from(invitationCodes)
          .where(conditions.length > 0 ? and(...conditions) : undefined);

        const formattedCodes = codes.map((code) => ({
          id: code.id,
          code: code.code,
          status: code.status,
          maxUses: code.maxUses,
          usedCount: code.usedCount,
          expiresAt: code.expiresAt,
          note: code.note,
          createdAt: code.createdAt,
          usedAt: code.usedAt,
          creator: {
            id: code.createdBy,
            username: code.creatorUsername,
            name: code.creatorName,
            avatar: code.creatorAvatar,
          },
          usedBy: code.usedBy
            ? {
                id: code.usedBy,
                username: code.usedByUsername,
                name: code.usedByName,
                avatar: code.usedByAvatar,
              }
            : null,
        }));

        return { items: formattedCodes, page, limit, total };
      } catch (error) {
        fastify.log.error(error, '获取邀请码列表时出错');
        return reply.code(500).send({ error: '获取邀请码列表失败' });
      }
    }
  );

  // 生成邀请码（仅管理员，支持单条或批量 count）
  fastify.post(
    '/generate-admin',
    {
      preHandler: [fastify.requirePermission('dashboard.invitations')],
      schema: {
        tags: ['invitations', 'admin'],
        description: '生成邀请码（仅管理员，支持批量生成）',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          properties: {
            note: { type: 'string', maxLength: 500 },
            maxUses: { type: 'number', minimum: 1, default: 1 },
            expireDays: { type: ['number', 'null'], minimum: 1 },
            count: { type: 'number', minimum: 1, maximum: 100, default: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const { note, maxUses, expireDays, count: batchCount = 1 } = request.body || {};

        if (batchCount > 1) {
          const items = await generateInvitationCodesBatch(request.user.id, {
            count: batchCount,
            note,
            maxUses,
            expireDays,
          });
          return { items, count: items.length };
        }

        const invitation = await generateInvitationCode(request.user.id, {
          note,
          maxUses,
          expireDays,
        });

        return {
          id: invitation.id,
          code: invitation.code,
          status: invitation.status,
          maxUses: invitation.maxUses,
          usedCount: invitation.usedCount,
          expiresAt: invitation.expiresAt,
          note: invitation.note,
          createdAt: invitation.createdAt,
        };
      } catch (error) {
        fastify.log.error(error, '生成邀请码时出错');
        return reply.code(400).send({ error: error.message });
      }
    }
  );

  // 禁用邀请码（管理员）
  fastify.patch(
    '/:id/disable',
    {
      preHandler: [fastify.requirePermission('dashboard.invitations')],
      schema: {
        tags: ['invitations', 'admin'],
        description: '禁用邀请码（管理员）',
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
      try {
        const updated = await disableInvitationCode(request.params.id);
        return {
          id: updated.id,
          code: updated.code,
          status: updated.status,
        };
      } catch (error) {
        fastify.log.error(error, '禁用邀请码时出错');
        return reply.code(400).send({ error: error.message });
      }
    }
  );

  // 恢复已禁用的邀请码（管理员）
  fastify.patch(
    '/:id/enable',
    {
      preHandler: [fastify.requirePermission('dashboard.invitations')],
      schema: {
        tags: ['invitations', 'admin'],
        description: '恢复已禁用的邀请码（管理员）',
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
      try {
        return await enableInvitationCode(request.params.id);
      } catch (error) {
        fastify.log.error(error, '启用邀请码时出错');
        return reply.code(400).send({ error: error.message });
      }
    }
  );

  // 获取邀请统计（管理员）
  fastify.get(
    '/stats',
    {
      preHandler: [fastify.requirePermission('dashboard.invitations')],
      schema: {
        tags: ['invitations', 'admin'],
        description: '获取邀请统计数据（管理员）',
        security: [{ bearerAuth: [] }],
      },
    },
    async (_request, reply) => {
      try {
        return await getInvitationStats();
      } catch (error) {
        fastify.log.error(error, '获取邀请统计时出错');
        return reply.code(500).send({ error: '获取邀请统计失败' });
      }
    }
  );
}
