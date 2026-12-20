/**
 * 前端扩展服务端 SSR 数据加载器（仅限 Server Components / lib/server 调用）
 *
 * 按 extensions/index.js 中启用的扩展清单并行拉取根布局所需的初始数据，
 * 避免 lib/server/layout.js 硬编码请求特定扩展接口（如 /ledger/active-currencies）。
 */
import { cache } from 'react';
import { cookies } from 'next/headers';
import { extensionRegistry } from '@/extensions';
import { summarizeMembershipPlansAvailability } from '@/extensions/membership/utils/availability';
import { fetchData, request as serverRequest } from '@/lib/server/api';

/**
 * 请求级缓存的公开支付渠道列表（RootLayout 与 ProfileLayout 同次 SSR 共享，零重复请求）
 */
const getCachedPaymentProviders = cache(async () => {
  const data = await serverRequest('/payment/providers');
  return Array.isArray(data) ? data : [];
});

const SERVER_LOADERS = {
  ledger: async ({ request, swallow }) => {
    const currenciesData = await request('/ledger/active-currencies').catch(
      swallow('/ledger/active-currencies'),
    );
    return {
      activeCurrencies: Array.isArray(currenciesData) ? currenciesData : [],
    };
  },
  payment: async ({ swallow }) => {
    const providers = await getCachedPaymentProviders().catch(
      swallow('/payment/providers'),
    );
    return {
      providers: Array.isArray(providers) ? providers : [],
    };
  },
  membership: async ({ request, swallow }) => {
    const plansData = await request('/membership/plans').catch(
      swallow('/membership/plans'),
    );
    return summarizeMembershipPlansAvailability(plansData);
  },
};

/**
 * 并行加载所有已启用扩展的根布局 SSR 初始数据
 * @param {{ request: Function, swallow: Function }} ctx
 * @returns {Promise<Record<string, any>>}
 */
export async function loadExtensionsSsrData(ctx) {
  const result = {};
  await Promise.all(
    extensionRegistry.list.map(async (ext) => {
      const loader = SERVER_LOADERS[ext.id];
      if (!loader) return;
      try {
        result[ext.id] = await loader(ctx);
      } catch (error) {
        console.error(`[web-extensions] server loader (${ext.id}) 失败:`, error);
      }
    }),
  );
  return result;
}

/**
 * 仅在个人中心（ProfileLayout）按需加载扩展运行时能力（如在线充值是否可用）
 * 复用请求级缓存的支付渠道列表，避免与 RootLayout 产生重复 SSR 请求。
 *
 * @returns {Promise<Record<string, boolean>>}
 */
export async function loadProfileExtensionCapabilities() {
  const capabilities = {
    recharge: false,
  };

  if (!extensionRegistry.has('ledger') || !extensionRegistry.has('payment')) {
    return capabilities;
  }

  const cookieStore = await cookies();
  if (!cookieStore.has('auth_token')) {
    return capabilities;
  }

  const [providers, packages] = await Promise.all([
    getCachedPaymentProviders().catch(() => []),
    fetchData('/ledger/recharge-packages', {
      fallback: [],
      select: (data) => (Array.isArray(data) ? data : []),
    }),
  ]);

  capabilities.recharge = providers.length > 0 && packages.length > 0;
  return capabilities;
}
