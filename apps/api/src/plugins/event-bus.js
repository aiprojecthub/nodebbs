import fp from 'fastify-plugin';
import { EventEmitter } from 'node:events';

/**
 * 事件总线插件
 * 提供简易事件总线，用于模块解耦。
 * - 自动包裹 async listener 的异常，防止未捕获错误
 * - 维护原始 listener 与包装函数的映射，保证 off() 能正确注销监听
 * - Fastify 关闭时自动清理所有监听器
 */
async function eventBusPlugin(fastify, options) {
  const emitter = new EventEmitter();
  /** @type {Map<string, Map<Function, Function[]>>} */
  const listenerMap = new Map();

  const normalizeSource = (opts) => {
    const raw = typeof opts === 'string' ? opts : opts?.source;
    return typeof raw === 'string' ? raw.trim() : '';
  };

  const trackWrapper = (event, listener, wrapped) => {
    let byListener = listenerMap.get(event);
    if (!byListener) {
      byListener = new Map();
      listenerMap.set(event, byListener);
    }
    let wrappers = byListener.get(listener);
    if (!wrappers) {
      wrappers = [];
      byListener.set(listener, wrappers);
    }
    wrappers.push(wrapped);
  };

  const untrackWrapper = (event, listener, targetWrapped) => {
    const byListener = listenerMap.get(event);
    if (!byListener) return null;
    const wrappers = byListener.get(listener);
    if (!wrappers || wrappers.length === 0) return null;

    let removed = null;
    if (targetWrapped) {
      const idx = wrappers.indexOf(targetWrapped);
      if (idx !== -1) {
        [removed] = wrappers.splice(idx, 1);
      }
    } else {
      removed = wrappers.pop();
    }

    if (wrappers.length === 0) byListener.delete(listener);
    if (byListener.size === 0) listenerMap.delete(event);
    return removed;
  };

  const register = (event, listener, opts, once = false) => {
    const source = normalizeSource(opts);
    const wrapped = async (...args) => {
      if (once) {
        untrackWrapper(event, listener, wrapped);
      }
      try {
        await listener(...args);
      } catch (error) {
        fastify.log.error(
          { err: error, event, ...(source ? { source } : {}) },
          '[事件总线] 事件处理异常',
        );
      }
    };

    trackWrapper(event, listener, wrapped);
    if (once) {
      emitter.once(event, wrapped);
    } else {
      emitter.on(event, wrapped);
    }

    const tag = source ? ` (${source})` : '';
    const action = once ? '注册一次性监听器' : '注册监听器';
    fastify.log.debug(`[事件总线] ${action}: ${event}${tag}`);
  };

  // 为 fastify 实例挂载事件总线方法
  fastify.decorate('eventBus', {
    emit: (event, ...args) => {
      fastify.log.debug(`[事件总线] 触发事件: ${event}`);
      emitter.emit(event, ...args);
    },
    emitAsync: async (event, ...args) => {
      fastify.log.debug(`[事件总线] 异步等待触发事件: ${event}`);
      const handlers = emitter.listeners(event);
      await Promise.all(handlers.map((fn) => fn(...args)));
    },
    /**
     * @param {string} event
     * @param {Function} listener
     * @param {string | { source?: string }} [opts]
     */
    on: (event, listener, opts) => {
      register(event, listener, opts, false);
    },
    off: (event, listener) => {
      const wrapped = untrackWrapper(event, listener);
      emitter.off(event, wrapped || listener);
    },
    /**
     * @param {string} event
     * @param {Function} listener
     * @param {string | { source?: string }} [opts]
     */
    once: (event, listener, opts) => {
      register(event, listener, opts, true);
    },
  });

  // Fastify 关闭时清理所有监听器
  fastify.addHook('onClose', () => {
    emitter.removeAllListeners();
    listenerMap.clear();
    fastify.log.debug('[事件总线] 所有监听器已清理');
  });
}

export default fp(eventBusPlugin, {
  name: 'event-bus',
});
