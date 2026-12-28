'use client';

import { useEffect, useState } from 'react';
import {
  getRecentOnlineSnapshot,
  subscribeOnlineStats,
} from '@/lib/onlinePresence';

/**
 * 订阅在线人数实时更新（兼容 SSR 首屏渲染与 Suspense 流式挂载竞态）
 * @param {Object|null|undefined} initialOnline - 服务端初始统计数据
 * @returns {{ members: number, guests: number, total: number }}
 */
export function useOnlineStats(initialOnline) {
  const initialMembers = initialOnline?.members ?? 0;
  const initialGuests = initialOnline?.guests ?? 0;
  const initialTotal = initialOnline?.total ?? 0;

  const [liveOnline, setLiveOnline] = useState(null);

  // 路由切换拿到新的服务端统计时，优先展示最新 SSR 数据
  useEffect(() => {
    setLiveOnline(null);
  }, [initialMembers, initialGuests, initialTotal]);

  useEffect(() => {
    const recent = getRecentOnlineSnapshot();
    if (recent) {
      setLiveOnline(recent);
    }

    return subscribeOnlineStats((nextOnline) => {
      setLiveOnline(nextOnline);
    });
  }, []);

  return liveOnline ?? {
    members: initialMembers,
    guests: initialGuests,
    total: initialTotal,
  };
}
