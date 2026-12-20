/**
 * 会员计划可购性与入口可见性领域判定（供 SSR 载荷汇总与客户端 Header/侧边栏共享）
 */

/**
 * 汇总公开会员计划中支持法币 / 站内货币购买的 SKU 存在状态
 * @param {{ items?: Array<{ skus?: Array<{ fiatPriceFen?: number | null, allowLedgerPay?: boolean }> }> } | null} plansData
 * @returns {{ hasAnyFiatSku: boolean, hasAnyLedgerSku: boolean }}
 */
export function summarizeMembershipPlansAvailability(plansData) {
  const items = Array.isArray(plansData?.items) ? plansData.items : [];
  let hasAnyFiatSku = false;
  let hasAnyLedgerSku = false;

  for (const plan of items) {
    const skus = Array.isArray(plan?.skus) ? plan.skus : [];
    for (const sku of skus) {
      if (Number(sku?.fiatPriceFen) > 0) hasAnyFiatSku = true;
      if (sku?.allowLedgerPay) hasAnyLedgerSku = true;
    }
  }

  return {
    hasAnyFiatSku,
    hasAnyLedgerSku,
  };
}

/**
 * 统一的前台「会员中心」入口可见性判定：
 * 用户拥有会员身份 ||（开启在线支付渠道 && 存在至少一个实际可购的会员计划 SKU）
 */
export function canShowMembershipEntry({
  user,
  hasPaymentProviders = false,
  isWalletEnabled = false,
  hasAnyFiatSku = false,
  hasAnyLedgerSku = false,
} = {}) {
  if (user?.membership) return true;
  if (!hasPaymentProviders) return false;
  return Boolean(hasAnyFiatSku || (isWalletEnabled && hasAnyLedgerSku));
}
