import {
  getTargetRewards,
  getBatchTargetRewardStats,
  getCreditRanking,
  getUserCreditRank,
} from '../services/rewardService.js';
import { DEFAULT_CURRENCY_CODE } from '../../ledger/constants.js';
import { postRewards } from '../schema.js';
import db from '../../../db/index.js';

export default async function rewardsRoutes(fastify) {
  // ============ 通用内容打赏接口 ============

  // 打赏目标内容（兼容旧参数 { postId, amount } 与通用参数 { targetType, targetId, amount }）
  fastify.post('/reward', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['rewards'],
      description: '打赏目标内容（支持通用 targetType/targetId 及兼容旧版 postId）',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['amount'],
        properties: {
          targetType: { type: 'string', minLength: 1, maxLength: 30 },
          targetId: { type: 'number' },
          postId: { type: 'number' },
          amount: { type: 'integer', minimum: 1 },
          message: { type: 'string', maxLength: 200 },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            message: { type: 'string' },
            balance: { type: 'number' },
          },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const {
        targetType: rawTargetType,
        targetId: rawTargetId,
        postId,
        amount,
        message = null,
      } = request.body;

      // 兼容旧版仅传 postId 的调用方
      const targetType = rawTargetType || (postId !== undefined ? 'post' : null);
      const targetId = rawTargetId ?? postId;

      if (!targetType || targetId === undefined || targetId === null) {
        return reply.code(400).send({ error: '缺少打赏目标参数（targetType/targetId 或 postId）' });
      }

      const handler = fastify.rewards?.getTarget(targetType);
      if (!handler) {
        return reply.code(400).send({ error: `不支持的打赏目标类型: ${targetType}` });
      }

      const resolved = await handler.resolve(targetId, { request, user: request.user });
      if (!resolved) {
        return reply.code(404).send({ error: handler.notFoundError || '打赏目标不存在' });
      }
      if (resolved.isDeleted) {
        return reply.code(400).send({ error: resolved.deletedError || '无法打赏已删除的内容' });
      }
      if (resolved.recipientId === request.user.id) {
        return reply.code(400).send({ error: resolved.selfRewardError || '不能打赏自己的内容' });
      }

      // 检查金额限制
      const minAmount = await fastify.ledger.getCurrencyConfig(DEFAULT_CURRENCY_CODE, 'reward_min_amount', 1);
      const maxAmount = await fastify.ledger.getCurrencyConfig(DEFAULT_CURRENCY_CODE, 'reward_max_amount', 1000);

      if (amount < minAmount) return reply.code(400).send({ error: `打赏金额不能低于 ${minAmount}` });
      if (amount > maxAmount) return reply.code(400).send({ error: `打赏金额不能超过 ${maxAmount}` });

      // 检查系统是否启用
      const isSystemEnabled = await fastify.ledger.isCurrencyActive(DEFAULT_CURRENCY_CODE);
      if (!isSystemEnabled) return reply.code(403).send({ error: '奖励系统未启用' });

      // 打赏留言审核：走三层决策引擎（支持 off / risk_only / manual、RBAC 免审与自动预审）
      let msgEval = null;
      if (message && fastify.moderation) {
        msgEval = await fastify.moderation.evaluate({
          targetType: 'reward_message',
          operation: 'create',
          request,
          content: message,
        });
        if (msgEval.decision === 'reject') {
          return reply.code(400).send({
            error: msgEval.rejectReason || '打赏留言未通过安全检测，请修改后重试',
          });
        }
      }
      const moderateMsg = msgEval?.decision === 'review';
      const publicMessage = moderateMsg ? null : message;

      const ledgerType = resolved.ledgerType || `reward_${targetType}`;

      // 在同一事务内原子执行转账 + 落打赏记录
      const { fromTx, reward } = await db.transaction(async (tx) => {
        const transferResult = await fastify.ledger.transfer({
          fromUserId: request.user.id,
          toUserId: resolved.recipientId,
          amount,
          currencyCode: DEFAULT_CURRENCY_CODE,
          type: ledgerType,
          referenceType: 'reward_transfer',
          referenceId: `${ledgerType}_${Date.now()}`,
          description: publicMessage || resolved.defaultDescription || '打赏内容',
          metadata: {
            message: publicMessage,
            targetType,
            targetId,
            source: 'rewards-extension',
            ...(resolved.ledgerMetadata || {}),
          },
          tx,
        });

        // 记录打赏；审核开启时 message 先不落列
        const [rewardRow] = await tx
          .insert(postRewards)
          .values({
            targetType,
            postId: targetId,
            fromUserId: request.user.id,
            toUserId: resolved.recipientId,
            amount,
            message: publicMessage,
          })
          .returning({ id: postRewards.id });

        return { fromTx: transferResult.fromTx, reward: rewardRow };
      });

      // 留言转入审核（通过后写回 post_rewards.message）；非阻断——打赏已成功，转审失败不回滚
      if (moderateMsg) {
        try {
          await fastify.moderation.stageChange({
            targetType: 'reward_message',
            targetId: reward.id,
            operation: 'create',
            field: 'message',
            value: message,
            submittedBy: request.user.id,
            triggerSource: msgEval?.triggerSource || 'manual',
            riskSignals: msgEval?.riskSignals || null,
            meta: {
              amount,
              targetType,
              targetId,
              ...(resolved.moderationSnapshot?.meta || {}),
            },
            snapshot: {
              title: '打赏留言',
              excerpt: message,
              content: message,
              href: resolved.moderationSnapshot?.href || null,
              hrefLabel: resolved.moderationSnapshot?.href ? '查看目标内容' : null,
              meta: [
                { label: '打赏金额', value: String(amount) },
                ...(resolved.moderationSnapshot?.meta?.topicTitle
                  ? [{ label: '所属话题', value: resolved.moderationSnapshot.meta.topicTitle }]
                  : []),
              ],
            },
          });
        } catch (e) {
          fastify.log.error(e, '[打赏] 留言转审失败（不阻断打赏，留言暂不展示）');
        }
      }

      // 发送通知
      await fastify.notification.send({
        userId: resolved.recipientId,
        type: resolved.notificationType || 'reward',
        triggeredByUserId: request.user.id,
        targetType,
        targetId,
        actionUrl: resolved.actionUrl || resolved.ledgerMetadata?.href || null,
        ...(resolved.notificationExtra || {}),
        message: resolved.notificationMessage || '打赏了你的内容',
        metadata: {
          amount,
          targetType,
          targetId,
          href: resolved.actionUrl || resolved.ledgerMetadata?.href || null,
          rewardMessage: publicMessage,
          ...(resolved.notificationMeta || {}),
        },
      });

      return {
        message: '打赏成功',
        balance: fromTx.balanceAfter,
      };
    } catch (error) {
      if (error.code === 'INSUFFICIENT_FUNDS' || error.message.includes('Insufficient funds')) {
        const currencyName = await fastify.ledger.getCurrencyName(DEFAULT_CURRENCY_CODE).catch(() => '');
        return reply.code(400).send({ error: `${currencyName}余额不足` });
      }
      if (error.code === 'ACCOUNT_FROZEN') {
        return reply.code(403).send({ error: '账户已被冻结，暂时无法打赏' });
      }
      if (error.code === 'CURRENCY_INACTIVE' || error.message.includes('未启用')) {
        return reply.code(403).send({ error: '奖励系统未启用' });
      }

      fastify.log.error(error, '[打赏] 失败');
      return reply.code(500).send({ error: '打赏失败' });
    }
  });

  // 通用：获取指定目标的打赏列表
  fastify.get('/targets/:targetType/:targetId', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['rewards'],
      description: '获取指定目标的打赏列表',
      params: {
        type: 'object',
        required: ['targetType', 'targetId'],
        properties: {
          targetType: { type: 'string', minLength: 1, maxLength: 30 },
          targetId: { type: 'number' },
        },
      },
      querystring: {
        type: 'object',
        properties: {
          page: { type: 'number', default: 1 },
          limit: { type: 'number', default: 20, maximum: 100 },
        },
      },
    },
  }, async (request) => {
    const { targetType, targetId } = request.params;
    const { page, limit } = request.query;
    return await getTargetRewards(targetType, parseInt(targetId, 10), { page, limit });
  });

  // 通用：批量获取多个目标的打赏统计
  fastify.post('/targets/:targetType/batch', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['rewards'],
      description: '批量获取多个目标的打赏统计',
      params: {
        type: 'object',
        required: ['targetType'],
        properties: {
          targetType: { type: 'string', minLength: 1, maxLength: 30 },
        },
      },
      body: {
        type: 'object',
        required: ['targetIds'],
        properties: {
          targetIds: { type: 'array', items: { type: 'integer' } },
        },
      },
    },
  }, async (request) => {
    const { targetType } = request.params;
    const { targetIds } = request.body;
    return await getBatchTargetRewardStats(targetType, targetIds);
  });

  // 向后兼容：获取帖子的打赏列表
  fastify.get('/posts/:postId', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['rewards'],
      description: '获取帖子的打赏列表',
      params: {
        type: 'object',
        required: ['postId'],
        properties: {
          postId: { type: 'number' },
        },
      },
      querystring: {
        type: 'object',
        properties: {
          page: { type: 'number', default: 1 },
          limit: { type: 'number', default: 20, maximum: 100 },
        },
      },
    },
  }, async (request) => {
    const { postId } = request.params;
    const { page, limit } = request.query;
    return await getTargetRewards('post', parseInt(postId, 10), { page, limit });
  });

  // 向后兼容：批量获取多个帖子的打赏统计
  fastify.post('/posts/batch', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['rewards'],
      description: '批量获取多个帖子的打赏统计',
      body: {
        type: 'object',
        required: ['postIds'],
        properties: {
          postIds: { type: 'array', items: { type: 'integer' } },
        },
      },
    },
  }, async (request) => {
    const { postIds } = request.body;
    return await getBatchTargetRewardStats('post', postIds);
  });

  // 获取积分排行榜（已登录时附带本人当前排名）
  fastify.get('/rank', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['rewards'],
      description: '获取积分排行榜',
      querystring: {
        type: 'object',
        properties: {
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
          type: { type: 'string', enum: ['balance', 'totalEarned'], default: 'balance' },
        },
      },
    },
  }, async (request) => {
    const { limit = 50, type = 'balance' } = request.query;
    const [items, myRank] = await Promise.all([
      getCreditRanking({ limit, type }),
      request.user?.id ? getUserCreditRank(request.user.id, type) : null,
    ]);
    return { items, myRank };
  });

  // ============ 管理员接口 ============

  fastify.post('/admin/grant', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['rewards', 'admin'],
      description: '发放奖励（仅管理员）',
      security: [{ bearerAuth: [] }],
    },
  }, async (request) => {
    const { userId, amount, description } = request.body;
    const tx = await fastify.ledger.grant({
      userId,
      amount,
      currencyCode: DEFAULT_CURRENCY_CODE,
      type: 'admin_grant',
      referenceType: 'admin_operation',
      referenceId: `admin_grant_${Date.now()}`,
      description: description || '管理员发放',
      metadata: { adminId: request.user.id },
    });
    return { message: '发放成功', transaction: tx };
  });

  fastify.post('/admin/deduct', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['rewards', 'admin'],
      description: '扣除奖励（仅管理员）',
      security: [{ bearerAuth: [] }],
    },
  }, async (request) => {
    const { userId, amount, description } = request.body;
    const tx = await fastify.ledger.deduct({
      userId,
      amount,
      currencyCode: DEFAULT_CURRENCY_CODE,
      type: 'admin_deduct',
      referenceType: 'admin_operation',
      referenceId: `admin_deduct_${Date.now()}`,
      description: description || '管理员扣除',
      metadata: { adminId: request.user.id },
    });
    return { message: '扣除成功', transaction: tx };
  });
}
