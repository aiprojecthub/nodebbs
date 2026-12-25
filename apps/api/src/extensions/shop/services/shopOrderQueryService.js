import db from '../../../db/index.js';
import { users } from '../../../db/schema.js';
import { shopOrders } from '../schema.js';
import { eq, ne, and, or, ilike, desc, count, inArray } from 'drizzle-orm';
import { loadLedgerCurrencyMetaMap } from '../../../utils/commerce.js';
import { getFulfillmentModeByType } from '../constants.js';
import { parseMetadata } from './shopHelpers.js';

/**
 * 批量补齐商城订单关联用户信息、币种元数据与快照派生字段
 */
async function enrichShopOrderRows(rows, ledger = null, { isAdmin = false, viewerUserId = null } = {}) {
  const userIds = [
    ...new Set(rows.flatMap((r) => [r.buyerUserId, r.recipientUserId]).filter((id) => id != null)),
  ];
  const currencyCodes = [
    ...new Set(
      rows
        .flatMap((r) => [r.currencyCode, r.settledCurrency])
        .filter((c) => Boolean(c) && c !== 'CNY' && c !== 'FREE')
    ),
  ];

  const [userRows, currencyMap] = await Promise.all([
    userIds.length > 0
      ? db
          .select({ id: users.id, username: users.username, name: users.name })
          .from(users)
          .where(inArray(users.id, userIds))
      : [],
    loadLedgerCurrencyMetaMap(ledger, currencyCodes),
  ]);

  const userMap = new Map(userRows.map((u) => [u.id, u]));

  return rows.map((row) => {
    const snapshot = parseMetadata(row.itemSnapshot);
    const itemType = snapshot.type || 'avatar_frame';
    const fulfillmentMode = getFulfillmentModeByType(itemType);
    const buyer = row.buyerUserId ? userMap.get(row.buyerUserId) : null;
    const recipient = row.recipientUserId ? userMap.get(row.recipientUserId) : null;
    const curr = currencyMap.get(row.currencyCode);
    const effectiveSettledCurrency = row.settledCurrency || row.currencyCode;
    const isFiatSettled = effectiveSettledCurrency === 'CNY';
    const settledCurrMeta = isFiatSettled
      ? { name: '人民币', symbol: '¥', precision: 2 }
      : currencyMap.get(effectiveSettledCurrency) || curr;

    const isRefunded = row.status === 'refunded';
    const isGiftOrder = Boolean(
      row.buyerUserId && row.recipientUserId && row.buyerUserId !== row.recipientUserId
    );
    const rawCodes = Array.isArray(row.fulfillmentReceipt?.codes) ? row.fulfillmentReceipt.codes : [];
    const isGiftSenderViewing = Boolean(
      !isAdmin && isGiftOrder && viewerUserId && Number(viewerUserId) === Number(row.buyerUserId)
    );
    const canViewCodes = !isRefunded && !isGiftSenderViewing;
    const safeReceipt =
      row.fulfillmentReceipt && typeof row.fulfillmentReceipt === 'object' && !canViewCodes
        ? { ...row.fulfillmentReceipt, codes: [] }
        : row.fulfillmentReceipt;

    return {
      ...row,
      fulfillmentReceipt: safeReceipt,
      itemName: snapshot.name || `商品 #${row.itemId}`,
      itemType,
      itemImageUrl: snapshot.imageUrl || null,
      fulfillmentMode,
      codes: canViewCodes ? rawCodes : [],
      codesHiddenForSender: Boolean(
        !isRefunded && isGiftSenderViewing && fulfillmentMode === 'code_delivery'
      ),
      settledCurrency: effectiveSettledCurrency,
      settledUnitAmount: row.settledUnitAmount ?? row.unitPrice,
      settledTotalAmount: row.settledTotalAmount ?? row.totalAmount,
      settledCurrencyName: settledCurrMeta?.name || effectiveSettledCurrency,
      settledCurrencySymbol: settledCurrMeta?.symbol || '',
      settledCurrencyPrecision: settledCurrMeta?.precision ?? 0,
      buyerUsername: buyer?.username || null,
      buyerName: buyer?.name || null,
      recipientUsername: recipient?.username || null,
      recipientName: recipient?.name || null,
      currencyName: curr?.name || row.currencyCode,
      currencySymbol: curr?.symbol || '',
      currencyPrecision: curr?.precision ?? 0,
    };
  });
}

/**
 * 查询商城订单列表
 */
export async function getShopOrders({
  userId = null,
  viewerUserId = null,
  status = null,
  paymentChannel = null,
  keyword = null,
  page = 1,
  limit = 20,
  isAdmin = false,
  ledger = null,
} = {}) {
  const offset = (page - 1) * limit;
  const conditions = [];

  if (userId) {
    if (isAdmin) {
      conditions.push(or(eq(shopOrders.buyerUserId, userId), eq(shopOrders.recipientUserId, userId)));
    } else {
      conditions.push(
        or(
          eq(shopOrders.recipientUserId, userId),
          and(eq(shopOrders.buyerUserId, userId), ne(shopOrders.paymentChannel, 'admin_grant'))
        )
      );
    }
  }
  if (status) conditions.push(eq(shopOrders.status, status));
  if (paymentChannel) conditions.push(eq(shopOrders.paymentChannel, paymentChannel));
  if (keyword && String(keyword).trim()) {
    const pattern = `%${String(keyword).trim()}%`;
    conditions.push(
      or(
        ilike(shopOrders.orderNo, pattern),
        ilike(shopOrders.paymentOrderNo, pattern),
        ilike(shopOrders.itemSnapshot, pattern)
      )
    );
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [rows, [{ count: total }]] = await Promise.all([
    db
      .select()
      .from(shopOrders)
      .where(whereClause)
      .orderBy(desc(shopOrders.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ count: count() }).from(shopOrders).where(whereClause),
  ]);

  const items = await enrichShopOrderRows(rows, ledger, {
    isAdmin,
    viewerUserId: viewerUserId ?? userId,
  });
  return { items, total: Number(total || 0), page, limit };
}
