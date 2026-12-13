'use client';

import { createContext, useContext, useMemo } from 'react';
import { DEFAULT_CURRENCY_CODE } from '@/extensions/ledger/constants';

const LedgerContext = createContext(null);

// 重新导出常量，保持向后兼容
export { DEFAULT_CURRENCY_CODE };

export function LedgerProvider({ children, activeCurrencies = [] }) {
  // 直接使用 SSR 传递的数据，不进行客户端请求
  const extensions = useMemo(() => {
    const defaultCurrency = activeCurrencies.find(
      c => c.code === DEFAULT_CURRENCY_CODE && c.isActive
    );
    const hasAnyActiveCurrency = activeCurrencies.some(c => c.isActive);

    return {
      isRewardsEnabled: !!defaultCurrency,
      isWalletEnabled: hasAnyActiveCurrency,
      isShopEnabled: hasAnyActiveCurrency,
      currencies: activeCurrencies,
      defaultCurrency: defaultCurrency || null,
      loading: false,
    };
  }, [activeCurrencies]);

  return (
    <LedgerContext.Provider value={extensions}>
      {children}
    </LedgerContext.Provider>
  );
}

const DISABLED_LEDGER_STATE = {
  isRewardsEnabled: false,
  isWalletEnabled: false,
  isShopEnabled: false,
  currencies: [],
  defaultCurrency: null,
  loading: false,
};

export function useLedger() {
  const context = useContext(LedgerContext);
  // 当 ledger 扩展未启用（未挂载 LedgerProvider）时安全降级，避免组件崩溃
  return context || DISABLED_LEDGER_STATE;
}

/**
 * 获取货币名称的 hook
 * @param {string} code - 货币 code，默认为 'credits'
 * @returns {string} 货币名称，如果找不到则返回 code
 */
export function useCurrencyName(code = DEFAULT_CURRENCY_CODE) {
  const { currencies, defaultCurrency } = useLedger();

  return useMemo(() => {
    // 如果是默认货币，直接使用缓存的 defaultCurrency
    if (code === DEFAULT_CURRENCY_CODE && defaultCurrency) {
      return defaultCurrency.name;
    }
    // 否则从列表中查找
    const currency = currencies.find(c => c.code === code);
    return currency?.name || code;
  }, [code, currencies, defaultCurrency]);
}

/**
 * 获取默认货币名称（简便方法）
 * @returns {string} 默认货币名称
 */
export function useDefaultCurrencyName() {
  return useCurrencyName(DEFAULT_CURRENCY_CODE);
}

/**
 * 获取指定货币的小数精度
 * @param {string} [code]
 * @returns {number}
 */
export function useCurrencyPrecision(code = DEFAULT_CURRENCY_CODE) {
  const { currencies, defaultCurrency } = useLedger();

  return useMemo(() => {
    if (code === DEFAULT_CURRENCY_CODE && defaultCurrency) {
      return defaultCurrency.precision ?? 0;
    }
    const currency = currencies.find(c => c.code === code);
    return currency?.precision ?? 0;
  }, [code, currencies, defaultCurrency]);
}
