'use client';

export const ONLINE_HEARTBEAT_INTERVAL_MS = 2 * 60 * 1000; // 2 分钟
const ONLINE_PRESENCE_STORAGE_KEY = 'nb_online_presence';
const THROTTLE_TOLERANCE_MS = 5000; // 给定时器抖动留 5 秒容差
const PENDING_LEASE_MS = 15 * 1000; // 跨标签页并发请求租约（15 秒），失败即清理不阻塞重试
const RECENT_SNAPSHOT_MAX_AGE_MS = 5000;

const EMPTY_STATE = {
  pingAt: 0,
  identity: '',
  pendingAt: 0,
  pendingIdentity: '',
  online: null,
  onlineUpdatedAt: 0,
};

const listeners = new Set();
let memoryState = { ...EMPTY_STATE };

function normalizeOnlineStats(raw) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const total = Number(raw.total);
  if (!Number.isFinite(total)) {
    return null;
  }

  const members = Number(raw.members);
  const guests = Number(raw.guests);

  return {
    members: Number.isFinite(members) ? members : 0,
    guests: Number.isFinite(guests) ? guests : 0,
    total,
  };
}

function parsePresencePayload(rawText) {
  if (!rawText) {
    return null;
  }

  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }

    const online = normalizeOnlineStats(parsed.online);
    return {
      pingAt: Number(parsed.pingAt) || 0,
      identity: typeof parsed.identity === 'string' ? parsed.identity : '',
      pendingAt: Number(parsed.pendingAt) || 0,
      pendingIdentity: typeof parsed.pendingIdentity === 'string' ? parsed.pendingIdentity : '',
      online,
      onlineUpdatedAt: online ? Number(parsed.onlineUpdatedAt) || 0 : 0,
    };
  } catch {
    return null;
  }
}

function readPresenceState() {
  if (typeof window === 'undefined') {
    return memoryState;
  }

  try {
    const parsed = parsePresencePayload(window.localStorage.getItem(ONLINE_PRESENCE_STORAGE_KEY));
    if (parsed) {
      memoryState = parsed;
    }
  } catch {
    // 隐私模式或存储受限时回退到内存态
  }

  return memoryState;
}

function savePresenceState(next) {
  memoryState = next;

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(ONLINE_PRESENCE_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // 忽略存储写入失败
    }
  }

  return next;
}

function emitOnlineStats(online) {
  if (!online) {
    return;
  }

  listeners.forEach((listener) => {
    try {
      listener(online);
    } catch {
      // 单个订阅者异常不影响其它监听
    }
  });
}

export function shouldThrottleOnlinePing(identity, now = Date.now()) {
  const state = readPresenceState();

  const recentlyPinged =
    state.identity === identity &&
    state.pingAt > 0 &&
    now - state.pingAt < ONLINE_HEARTBEAT_INTERVAL_MS - THROTTLE_TOLERANCE_MS;

  if (recentlyPinged) {
    return true;
  }

  const pendingInAnotherTab =
    state.pendingIdentity === identity &&
    state.pendingAt > 0 &&
    now - state.pendingAt < PENDING_LEASE_MS;

  return pendingInAnotherTab;
}

export function hasPresenceIdentityChanged(identity) {
  const state = readPresenceState();
  return Boolean(state.identity) && state.identity !== identity;
}

export function markOnlinePingPending(identity, now = Date.now()) {
  const current = readPresenceState();
  savePresenceState({
    ...current,
    pendingAt: now,
    pendingIdentity: identity,
  });
}

export function clearOnlinePingPending(identity) {
  const current = readPresenceState();
  if (current.pendingIdentity !== identity) {
    return;
  }

  savePresenceState({
    ...current,
    pendingAt: 0,
    pendingIdentity: '',
  });
}

export function recordOnlinePingSuccess({ identity, online, at = Date.now() }) {
  const current = readPresenceState();
  const normalizedOnline = normalizeOnlineStats(online);
  const next = {
    ...current,
    pingAt: at,
    identity,
    pendingAt: 0,
    pendingIdentity: '',
    // 仅当服务端实际返回 online 时更新快照；返回 {}（无 system.stats 权限）时清空旧快照避免误用过期数据
    online: normalizedOnline,
    onlineUpdatedAt: normalizedOnline ? at : 0,
  };

  savePresenceState(next);

  if (normalizedOnline) {
    emitOnlineStats(normalizedOnline);
  }
}

export function getRecentOnlineSnapshot(now = Date.now()) {
  const state = readPresenceState();
  if (!state.online || state.onlineUpdatedAt <= 0) {
    return null;
  }

  if (now - state.onlineUpdatedAt > RECENT_SNAPSHOT_MAX_AGE_MS) {
    return null;
  }

  return state.online;
}

export function subscribeOnlineStats(listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 监听其它标签页对 localStorage 的在线状态写入，同步节流元数据与最新统计
 * @returns {() => void}
 */
export function subscribeCrossTabPresence() {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const handleStorage = (event) => {
    if (event.key !== ONLINE_PRESENCE_STORAGE_KEY) {
      return;
    }

    const parsed = parsePresencePayload(event.newValue);
    if (!parsed) {
      return;
    }

    const prevOnlineUpdatedAt = memoryState.onlineUpdatedAt;
    memoryState = parsed;

    if (parsed.online && parsed.onlineUpdatedAt > prevOnlineUpdatedAt) {
      emitOnlineStats(parsed.online);
    }
  };

  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener('storage', handleStorage);
  };
}
