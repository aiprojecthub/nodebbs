/**
 * 前端扩展服务端 SSR 数据加载器（仅限 Server Components / lib/server 调用）
 *
 * 按 extensions/index.js 中启用的扩展清单并行拉取根布局所需的初始数据，
 * 避免 lib/server/layout.js 硬编码请求特定扩展接口（如 /ledger/active-currencies）。
 */
import { extensionRegistry } from '@/extensions';

const SERVER_LOADERS = {
  ledger: async ({ request, swallow }) => {
    const currenciesData = await request('/ledger/active-currencies').catch(
      swallow('/ledger/active-currencies')
    );
    return {
      activeCurrencies: Array.isArray(currenciesData) ? currenciesData : [],
    };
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
    })
  );
  return result;
}
