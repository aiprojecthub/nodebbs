'use client';

import { useEffect, useRef } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { onlineApi } from '@/lib/api';
import {
  ONLINE_HEARTBEAT_INTERVAL_MS,
  clearOnlinePingPending,
  hasPresenceIdentityChanged,
  markOnlinePingPending,
  recordOnlinePingSuccess,
  shouldThrottleOnlinePing,
  subscribeCrossTabPresence,
} from '@/lib/onlinePresence';

/**
 * 全局在线活跃心跳组件
 * - 仅在前台可见（document.visibilityState === 'visible'）时按 2 分钟周期上报
 * - 通过 localStorage 在多标签页间共享节流与最新在线统计，避免多标签页放大请求
 * - 登录态切换（游客 ↔ 会员）时立即上报一次，且在有在途请求时自动排队补发、丢弃过期响应
 */
export function OnlinePresence() {
  const { user, loading } = useAuth();
  const inFlightRef = useRef(false);
  const pendingForceRef = useRef(false);
  const latestIdentityRef = useRef('');
  const activeSendPingRef = useRef(null);

  const identity = user?.id ? `u:${user.id}` : 'guest';
  latestIdentityRef.current = identity;

  useEffect(() => {
    if (loading || typeof window === 'undefined') {
      return undefined;
    }

    let disposed = false;

    const sendPing = async ({ force = false } = {}) => {
      if (disposed || document.visibilityState !== 'visible') {
        return;
      }

      const targetIdentity = latestIdentityRef.current;

      if (inFlightRef.current) {
        if (force) {
          pendingForceRef.current = true;
        }
        return;
      }

      if (!force && shouldThrottleOnlinePing(targetIdentity)) {
        return;
      }

      inFlightRef.current = true;
      markOnlinePingPending(targetIdentity);

      try {
        const data = await onlineApi.ping();
        // 若在请求期间登录身份已切换，丢弃旧响应，交由下方补发逻辑按新身份上报
        if (disposed || latestIdentityRef.current !== targetIdentity) {
          clearOnlinePingPending(targetIdentity);
          return;
        }

        recordOnlinePingSuccess({
          identity: targetIdentity,
          online: data?.online,
          at: Date.now(),
        });
      } catch {
        // 失败仅清理在途租约，不写入 pingAt，确保切回前台或下次触发可立即重试
        clearOnlinePingPending(targetIdentity);
      } finally {
        inFlightRef.current = false;
        // 若旧 effect 在途期间被新 identity effect 排队强制上报，通过最新 runner 立即补发
        if (pendingForceRef.current && activeSendPingRef.current) {
          pendingForceRef.current = false;
          activeSendPingRef.current({ force: true });
        }
      }
    };

    activeSendPingRef.current = sendPing;

    const identityChanged = hasPresenceIdentityChanged(identity);
    sendPing({ force: identityChanged });

    const timer = window.setInterval(() => {
      sendPing();
    }, ONLINE_HEARTBEAT_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        sendPing();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    const unsubscribeCrossTab = subscribeCrossTabPresence();

    return () => {
      disposed = true;
      if (activeSendPingRef.current === sendPing) {
        activeSendPingRef.current = null;
      }
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      unsubscribeCrossTab();
    };
  }, [identity, loading]);

  return null;
}
