'use client';

import { createContext, useContext, useMemo } from 'react';

const DEFAULT_STATE = Object.freeze({
  hasAnyFiatSku: false,
  hasAnyLedgerSku: false,
});

const MembershipContext = createContext(DEFAULT_STATE);

/**
 * 会员扩展运行时上下文（直接消费 RootLayout SSR 注入的公开在售计划可用性，零额外客户端请求）
 */
export function MembershipProvider({
  hasAnyFiatSku = false,
  hasAnyLedgerSku = false,
  children,
}) {
  const value = useMemo(
    () => ({
      hasAnyFiatSku: Boolean(hasAnyFiatSku),
      hasAnyLedgerSku: Boolean(hasAnyLedgerSku),
    }),
    [hasAnyFiatSku, hasAnyLedgerSku],
  );

  return <MembershipContext.Provider value={value}>{children}</MembershipContext.Provider>;
}

export function useMembershipAvailability() {
  return useContext(MembershipContext) || DEFAULT_STATE;
}
