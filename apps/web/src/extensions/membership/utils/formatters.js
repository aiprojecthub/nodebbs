/**
 * 格式化会员到期简短提示（用于下拉菜单、侧栏等紧凑空间）
 * @param {object|null|undefined} membership
 * @returns {{ label: string, expiringSoon: boolean } | null}
 */
export function formatMembershipExpiry(membership) {
  if (!membership) return null;
  if (membership.isLifetime || !membership.expiresAt) {
    return { label: '终身有效', expiringSoon: false };
  }
  const expires = new Date(membership.expiresAt);
  if (Number.isNaN(expires.getTime())) return null;
  const diffMs = expires.getTime() - Date.now();
  if (diffMs <= 0) {
    return { label: '已到期', expiringSoon: true };
  }
  const daysLeft = Math.ceil(diffMs / 86400000);
  if (daysLeft <= 7) {
    return { label: `剩 ${daysLeft} 天`, expiringSoon: true };
  }
  const y = expires.getFullYear();
  const m = String(expires.getMonth() + 1).padStart(2, '0');
  const d = String(expires.getDate()).padStart(2, '0');
  return { label: `${y}-${m}-${d} 到期`, expiringSoon: false };
}

/**
 * 判断周期套餐是否支持使用当前已启用的站内货币结算
 * @param {object|null|undefined} sku
 * @param {Array<{ code?: string, isActive?: boolean }>} activeCurrencies
 * @returns {boolean}
 */
export function isSkuLedgerPayable(sku, activeCurrencies = []) {
  if (!sku?.allowLedgerPay || !Array.isArray(activeCurrencies) || activeCurrencies.length === 0) {
    return false;
  }
  return activeCurrencies.some((c) => c.code === sku.currencyCode && c.isActive !== false);
}
