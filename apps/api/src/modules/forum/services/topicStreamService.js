/**
 * 话题实时事件广播服务（SSE Pub/Sub）
 *
 * 轻量进程内事件总线：按 topicId 分桶维护连接监听器。
 * 用于向正在浏览话题的读者实时推送新回复、表情反应变更、最佳答案变更等事件，
 * 客户端收到后按需提示“有 N 条新回复”，避免无感刷新或打断阅读位置。
 */

/** @type {Map<number, Set<(payload: { event: string, data: object }) => void>>} */
const topicListeners = new Map();

/**
 * 订阅指定话题的实时事件
 * @param {number} topicId
 * @param {(payload: { event: string, data: object }) => void} listener
 * @returns {() => void} 取消订阅函数
 */
export function subscribeTopicStream(topicId, listener) {
  const id = Number(topicId);
  if (!topicListeners.has(id)) {
    topicListeners.set(id, new Set());
  }
  const set = topicListeners.get(id);
  set.add(listener);

  return () => {
    set.delete(listener);
    if (set.size === 0) {
      topicListeners.delete(id);
    }
  };
}

/**
 * 向指定话题的全部在线订阅者推送事件
 * @param {number} topicId
 * @param {string} event - 事件名（如 'new_post' | 'post_deleted' | 'reaction_updated' | 'solution_updated'）
 * @param {object} data
 */
export function publishTopicEvent(topicId, event, data) {
  const set = topicListeners.get(Number(topicId));
  if (!set || set.size === 0) return;

  const payload = { event, data: { ...data, timestamp: Date.now() } };
  for (const listener of set) {
    try {
      listener(payload);
    } catch {
      // 单个监听器异常不影响其余连接
    }
  }
}
