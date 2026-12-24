import { EVENTS } from '../../../constants/events.js';

const HEARTBEAT_INTERVAL_MS = 25000;
const RETRY_MS = 3000;
const MAX_CONNECTIONS_PER_USER = 5;
const CHANNEL_PREFIX = 'conversations:user:';

function getUserChannel(userId) {
  return `${CHANNEL_PREFIX}${userId}`;
}

function parseUserIdFromChannel(channel) {
  if (typeof channel !== 'string' || !channel.startsWith(CHANNEL_PREFIX)) {
    return null;
  }
  const id = Number(channel.slice(CHANNEL_PREFIX.length));
  return Number.isInteger(id) && id > 0 ? id : null;
}

function formatSseFrame(eventName, data, id = null) {
  const lines = [];
  if (id !== null && id !== undefined) {
    lines.push(`id: ${id}`);
  }
  if (eventName) {
    lines.push(`event: ${eventName}`);
  }
  const serialized = typeof data === 'string' ? data : JSON.stringify(data);
  for (const line of serialized.split('\n')) {
    lines.push(`data: ${line}`);
  }
  return `${lines.join('\n')}\n\n`;
}

/**
 * 创建会话系统 SSE 实时推送服务（原生 HTTP SSE + Redis Pub/Sub 跨进程广播）
 *
 * 特性：
 * - 零新增第三方依赖，自动透传 @fastify/cors 响应头并禁用 Nginx 缓冲（X-Accel-Buffering: no）
 * - 支持 PM2 多进程部署：仅对当前 Worker 存在活跃连接的用户按引用计数订阅 Redis 频道
 * - Redis 不可用时自动降级为单进程本地推送，不中断主业务
 * - 每用户限制最大并发 SSE 连接数（防多标签页/异常重连泄漏），25 秒心跳保活
 * - Fastify onClose 时自动清理定时器、关闭长连接并释放独立 Redis 订阅连接
 *
 * @param {import('fastify').FastifyInstance} fastify
 * @param {ReturnType<import('./conversationService.js').createConversationService>} conversationService
 */
export function createRealtimeService(fastify, conversationService, governanceService) {
  /** @type {Map<number, Set<{ id: number, res: import('node:http').ServerResponse, heartbeatTimer: NodeJS.Timeout, createdAt: number }>>} */
  const connectionsByUser = new Map();
  /** @type {Set<number>} */
  const subscribedUsers = new Set();
  /** @type {Map<number, Promise<void>>} */
  const pendingSubscribes = new Map();
  let nextConnectionId = 1;
  let subscriber = null;
  let subscriberReady = false;
  let subscriberInitPromise = null;
  let closed = false;

  /**
   * 懒初始化专用 Redis 订阅客户端（独立于主 Redis 连接，避免阻塞普通命令）
   */
  async function ensureSubscriber() {
    if (closed || !fastify.redis || typeof fastify.redis.duplicate !== 'function') {
      return null;
    }
    if (subscriber && subscriberReady) {
      return subscriber;
    }
    if (subscriberInitPromise) {
      return subscriberInitPromise;
    }

    subscriberInitPromise = (async () => {
      try {
        const sub = fastify.redis.duplicate();

        sub.on('message', (channel, rawPayload) => {
          const userId = parseUserIdFromChannel(channel);
          if (!userId) return;
          try {
            const parsed = JSON.parse(rawPayload);
            if (parsed?.event) {
              deliverLocal(userId, parsed.event, parsed.data, parsed.id);
            }
          } catch (err) {
            fastify.log.warn(
              { err, channel },
              '[会话实时] 解析 Redis Pub/Sub 消息失败'
            );
          }
        });

        sub.on('error', (err) => {
          fastify.log.warn({ err }, '[会话实时] Redis 订阅连接异常');
        });

        sub.on('ready', async () => {
          subscriberReady = true;
          subscribedUsers.clear();
          // 断线重连后自动恢复当前 Worker 上所有在线用户的频道订阅
          const activeUserIds = Array.from(connectionsByUser.keys());
          if (activeUserIds.length > 0) {
            const channels = activeUserIds.map(getUserChannel);
            try {
              await sub.subscribe(...channels);
              for (const uid of activeUserIds) {
                const set = connectionsByUser.get(uid);
                if (!closed && set && set.size > 0) {
                  subscribedUsers.add(uid);
                } else {
                  sub.unsubscribe(getUserChannel(uid)).catch(() => {});
                }
              }
            } catch (err) {
              fastify.log.warn({ err }, '[会话实时] Redis 重连恢复订阅失败');
            }
          }
        });

        sub.on('end', () => {
          subscriberReady = false;
          subscribedUsers.clear();
        });

        if (sub.status === 'wait') {
          await sub.connect();
        }
        subscriber = sub;
        subscriberReady = sub.status === 'ready';
        return subscriber;
      } catch (err) {
        fastify.log.warn(
          { err },
          '[会话实时] 初始化 Redis Pub/Sub 订阅器失败，降级为单进程推送'
        );
        subscriber = null;
        subscriberReady = false;
        return null;
      } finally {
        subscriberInitPromise = null;
      }
    })();

    return subscriberInitPromise;
  }

  /**
   * 向当前进程内指定用户的所有活跃 SSE 连接写入事件帧
   */
  function deliverLocal(userId, eventName, data, id = null) {
    const set = connectionsByUser.get(userId);
    if (!set || set.size === 0) return;

    const frame = formatSseFrame(eventName, data, id);
    for (const conn of Array.from(set)) {
      try {
        if (!conn.res.writableEnded && !conn.res.destroyed) {
          conn.res.write(frame);
        } else {
          detachConnection(userId, conn);
        }
      } catch {
        detachConnection(userId, conn);
      }
    }
  }

  /**
   * 向一组目标用户推送实时事件（优先走 Redis Pub/Sub 广播到全部 Worker，异常时本地兜底）
   * @param {number[]} userIds
   * @param {string} eventName
   * @param {object} data
   * @param {string|number|null} [id=null]
   */
  async function publishToUsers(userIds, eventName, data, id = null) {
    if (closed || !Array.isArray(userIds) || userIds.length === 0) return;
    const uniqueIds = Array.from(
      new Set(userIds.filter((uid) => Number.isInteger(uid) && uid > 0))
    );
    if (uniqueIds.length === 0) return;

    const payload = JSON.stringify({ event: eventName, data, id });

    if (fastify.redis && fastify.redis.status === 'ready') {
      try {
        await Promise.all(
          uniqueIds.map((uid) =>
            fastify.redis.publish(getUserChannel(uid), payload)
          )
        );
        // 若本进程尚未建立订阅器（如仅发送端无本地订阅），确保本地也不漏推
        if (!subscriber || !subscriberReady) {
          for (const uid of uniqueIds) {
            deliverLocal(uid, eventName, data, id);
          }
        }
        return;
      } catch (err) {
        fastify.log.warn(
          { err, eventName },
          '[会话实时] Redis publish 失败，降级为本地推送'
        );
      }
    }

    for (const uid of uniqueIds) {
      deliverLocal(uid, eventName, data, id);
    }
  }

  /**
   * 原子化确保指定用户的 Redis 频道处于已订阅状态；
   * 若在 subscribe 异步在途期间连接数归零，立即退订防止频道泄漏。
   */
  async function ensureUserSubscribed(userId) {
    if (closed || subscribedUsers.has(userId)) return;
    if (pendingSubscribes.has(userId)) {
      return pendingSubscribes.get(userId);
    }

    const task = (async () => {
      const sub = await ensureSubscriber();
      if (closed || !sub) return;

      const activeBefore = connectionsByUser.get(userId);
      if (!activeBefore || activeBefore.size === 0) return;

      if (sub.status === 'ready' || sub.status === 'connecting') {
        const channel = getUserChannel(userId);
        try {
          await sub.subscribe(channel);
          const activeAfter = connectionsByUser.get(userId);
          if (closed || !activeAfter || activeAfter.size === 0) {
            subscribedUsers.delete(userId);
            await sub.unsubscribe(channel).catch(() => {});
          } else {
            subscribedUsers.add(userId);
          }
        } catch (err) {
          fastify.log.warn(
            { err, userId },
            '[会话实时] 订阅用户 Redis 频道失败'
          );
        }
      }
    })().finally(() => {
      pendingSubscribes.delete(userId);
    });

    pendingSubscribes.set(userId, task);
    return task;
  }

  /**
   * 清理并移除单个 SSE 连接（最后一个连接退出时取消该用户的 Redis 频道订阅）
   */
  function detachConnection(userId, conn) {
    if (conn.heartbeatTimer) {
      clearInterval(conn.heartbeatTimer);
      conn.heartbeatTimer = null;
    }

    const set = connectionsByUser.get(userId);
    if (!set) return;
    set.delete(conn);

    if (set.size === 0) {
      connectionsByUser.delete(userId);
      const wasSubscribed = subscribedUsers.delete(userId);
      if (wasSubscribed && subscriber && subscriberReady) {
        subscriber.unsubscribe(getUserChannel(userId)).catch(() => {});
      }
    }
  }

  /**
   * 将当前 HTTP 请求升级为 SSE 长连接流
   * @param {import('fastify').FastifyRequest} request
   * @param {import('fastify').FastifyReply} reply
   */
  async function attachStream(request, reply) {
    if (closed) {
      return reply.code(503).send({ error: '服务正在重启，请稍后重连' });
    }

    const userId = request.user.id;
    const rawRes = reply.raw;

    // 透传 Fastify 钩子（如 @fastify/cors、rate-limit）已写入的响应头
    for (const [key, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) {
        rawRes.setHeader(key, value);
      }
    }

    reply.hijack();

    rawRes.statusCode = 200;
    rawRes.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    rawRes.setHeader('Cache-Control', 'no-cache, no-transform');
    rawRes.setHeader('Connection', 'keep-alive');
    rawRes.setHeader('X-Accel-Buffering', 'no');
    if (typeof rawRes.flushHeaders === 'function') {
      rawRes.flushHeaders();
    }

    let userSet = connectionsByUser.get(userId);
    if (!userSet) {
      userSet = new Set();
      connectionsByUser.set(userId, userSet);
    }

    // 超出单用户并发上限时，平滑关闭最早建立的连接
    if (userSet.size >= MAX_CONNECTIONS_PER_USER) {
      const oldest = userSet.values().next().value;
      if (oldest) {
        detachConnection(userId, oldest);
        try {
          if (!oldest.res.writableEnded) {
            oldest.res.write(
              formatSseFrame('replaced', { reason: 'too_many_connections' })
            );
            oldest.res.end();
          }
        } catch {
          // 忽略已关闭连接错误
        }
      }
    }

    const conn = {
      id: nextConnectionId++,
      res: rawRes,
      heartbeatTimer: null,
      createdAt: Date.now(),
    };

    let disconnected = false;
    const onDisconnect = () => {
      if (disconnected) return;
      disconnected = true;
      detachConnection(userId, conn);
    };

    // 在任何 await 之前立即绑定断连监听，防止客户端在异步初始化期间提前断开造成定时器与连接泄漏
    request.raw.once('close', onDisconnect);
    request.raw.once('aborted', onDisconnect);
    rawRes.once('close', onDisconnect);

    if (request.raw.destroyed || rawRes.writableEnded || rawRes.destroyed) {
      onDisconnect();
      return;
    }

    conn.heartbeatTimer = setInterval(() => {
      if (disconnected || rawRes.writableEnded || rawRes.destroyed) {
        onDisconnect();
        return;
      }
      try {
        rawRes.write(': ping\n\n');
      } catch {
        onDisconnect();
      }
    }, HEARTBEAT_INTERVAL_MS);

    userSet.add(conn);

    // 幂等确保当前 Worker 已订阅该用户的 Redis 频道（内部处理在途退订竞态）
    await ensureUserSubscribed(userId);

    if (disconnected) return;

    // 写入重连建议间隔与握手事件（携带当前未读计数与全站开关快照）
    let unread = { count: 0, totalUnread: 0, mutedUnread: 0 };
    let enabled = true;
    try {
      const [unreadData, configData] = await Promise.all([
        conversationService.getUnreadCount(userId),
        governanceService?.getConfig
          ? governanceService.getConfig()
          : Promise.resolve({ enabled: true }),
      ]);
      unread = unreadData;
      enabled = Boolean(configData?.enabled ?? true);
    } catch {
      // 握手查询失败不阻断建连
    }

    if (!disconnected && !rawRes.writableEnded && !rawRes.destroyed) {
      rawRes.write(`retry: ${RETRY_MS}\n`);
      rawRes.write(
        formatSseFrame('connected', {
          userId,
          serverTime: new Date().toISOString(),
          enabled,
          unread: { ...unread, enabled },
        })
      );
    }
  }

  /**
   * 绑定 eventBus 会话事件至实时推送管道
   */
  function bindEventBus() {
    if (!fastify.eventBus) return;

    fastify.eventBus.on(
      EVENTS.CONVERSATION_MESSAGE_CREATED,
      async (payload) => {
        const targets = [
          ...(payload.recipientIds || []),
          ...(payload.senderId ? [payload.senderId] : []),
        ];
        await publishToUsers(
          targets,
          'message.created',
          {
            conversationId: payload.conversationId,
            conversationType: payload.conversationType,
            message: {
              id: payload.messageId,
              conversationId: payload.conversationId,
              senderId: payload.senderId,
              type: payload.type || 'text',
              content: payload.content,
              metadata: payload.metadata || null,
              replyToMessageId: payload.replyToMessageId || null,
              clientMessageId: payload.clientMessageId || null,
              isRecalled: false,
              recalledAt: null,
              isRead: false,
              readAt: null,
              createdAt: payload.createdAt,
              senderUsername: payload.senderUsername || null,
              senderName: payload.senderName || null,
              senderAvatar: payload.senderAvatar || null,
            },
          },
          `msg:${payload.messageId}`
        );
      },
      { source: 'conversations-realtime' }
    );

    fastify.eventBus.on(
      EVENTS.CONVERSATION_MESSAGE_RECALLED,
      async (payload) => {
        await publishToUsers(
          payload.participantIds || [],
          'message.recalled',
          {
            conversationId: payload.conversationId,
            messageId: payload.messageId,
            recalledBy: payload.recalledBy,
            recalledAt: payload.recalledAt,
          },
          `recall:${payload.messageId}`
        );
      },
      { source: 'conversations-realtime' }
    );

    fastify.eventBus.on(
      EVENTS.CONVERSATION_READ,
      async (payload) => {
        await publishToUsers(
          payload.participantIds || [],
          'conversation.read',
          {
            conversationId: payload.conversationId,
            userId: payload.userId,
            lastReadMessageId: payload.lastReadMessageId,
            readAt: payload.readAt,
          },
          `read:${payload.conversationId}:${payload.userId}:${payload.lastReadMessageId || 0}`
        );
      },
      { source: 'conversations-realtime' }
    );
  }

  /**
   * 释放所有 SSE 连接与 Redis 订阅客户端（Fastify onClose 调用）
   */
  async function destroy() {
    closed = true;
    for (const [userId, set] of connectionsByUser.entries()) {
      for (const conn of Array.from(set)) {
        if (conn.heartbeatTimer) {
          clearInterval(conn.heartbeatTimer);
          conn.heartbeatTimer = null;
        }
        try {
          if (!conn.res.writableEnded && !conn.res.destroyed) {
            conn.res.end();
          }
        } catch {
          // 忽略关闭异常
        }
      }
      connectionsByUser.delete(userId);
    }

    subscribedUsers.clear();
    pendingSubscribes.clear();

    if (subscriber) {
      const sub = subscriber;
      subscriber = null;
      subscriberReady = false;
      try {
        sub.disconnect();
      } catch {
        // 忽略断开异常
      }
    }
  }

  function getRealtimeStats() {
    let totalConnections = 0;
    for (const set of connectionsByUser.values()) {
      totalConnections += set.size;
    }
    return {
      onlineUsers: connectionsByUser.size,
      totalConnections,
      redisPubSubReady: subscriberReady,
    };
  }

  bindEventBus();

  return {
    attachStream,
    publishToUsers,
    getRealtimeStats,
    destroy,
  };
}
