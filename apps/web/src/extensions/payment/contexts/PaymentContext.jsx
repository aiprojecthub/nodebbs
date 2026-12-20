'use client';

import { createContext, useContext, useMemo } from 'react';

const DISABLED_PAYMENT_STATE = Object.freeze({
  providers: [],
  hasPaymentProviders: false,
});

const PaymentContext = createContext(DISABLED_PAYMENT_STATE);

/**
 * 支付扩展运行时上下文（直接消费 RootLayout SSR 注入的公开支付渠道列表，零额外客户端请求）
 */
export function PaymentProvider({ providers = [], children }) {
  const value = useMemo(() => {
    const list = Array.isArray(providers) ? providers : [];
    return {
      providers: list,
      hasPaymentProviders: list.length > 0,
    };
  }, [providers]);

  return <PaymentContext.Provider value={value}>{children}</PaymentContext.Provider>;
}

/**
 * 获取当前站点已启用的在线支付渠道状态（payment 扩展未启用时安全降级为 false）
 */
export function usePayment() {
  return useContext(PaymentContext) || DISABLED_PAYMENT_STATE;
}
