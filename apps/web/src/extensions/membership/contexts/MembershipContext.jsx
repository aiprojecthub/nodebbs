'use client';

import { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { membershipApi } from '@/extensions/membership/api';

const DISABLED_MEMBERSHIP_STATE = Object.freeze({
  hasPurchasablePlans: false,
  refreshMembershipPlans: async () => {},
});

const MembershipContext = createContext(DISABLED_MEMBERSHIP_STATE);

/**
 * 会员扩展运行时上下文（直接消费 RootLayout SSR 注入的可购方案状态，零额外首屏请求；
 * 同时支持管理后台变更等级或周期后主动刷新客户端软导航状态）
 */
export function MembershipProvider({ hasPurchasablePlans: initialHasPlans = false, children }) {
  const [hasPurchasablePlans, setHasPurchasablePlans] = useState(Boolean(initialHasPlans));
  const requestSeqRef = useRef(0);

  useEffect(() => {
    setHasPurchasablePlans(Boolean(initialHasPlans));
  }, [initialHasPlans]);

  const refreshMembershipPlans = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    try {
      const res = await membershipApi.getPlans();
      if (seq !== requestSeqRef.current) return;
      setHasPurchasablePlans(Array.isArray(res?.items) && res.items.length > 0);
    } catch {
      // 忽略刷新失败，保留现有状态
    }
  }, []);

  const value = useMemo(
    () => ({
      hasPurchasablePlans,
      refreshMembershipPlans,
    }),
    [hasPurchasablePlans, refreshMembershipPlans],
  );

  return (
    <MembershipContext.Provider value={value}>
      {children}
    </MembershipContext.Provider>
  );
}

/**
 * 获取当前站点是否存在可购买的会员方案（membership 扩展未启用时安全降级为 false）
 */
export function useMembership() {
  return useContext(MembershipContext) || DISABLED_MEMBERSHIP_STATE;
}
