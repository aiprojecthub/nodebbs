import db from '../../../db/index.js';
import { shopItems, shopOrders, shopCodePool } from '../schema.js';
import { eq, and, desc, asc, sql, count, inArray } from 'drizzle-orm';
import { SHOP_ORDER_STATUSES, isCodePoolItemType } from '../constants.js';

function poolErr(message, statusCode = 400, code = 'CODE_POOL_ERROR') {
  return Object.assign(new Error(message), { statusCode, code });
}

async function getPendingQuantityForItem(itemId, trx = db) {
  const [row] = await trx
    .select({
      pendingForItem: sql`COALESCE(SUM(${shopOrders.quantity}), 0)::int`,
    })
    .from(shopOrders)
    .where(and(eq(shopOrders.itemId, itemId), eq(shopOrders.status, SHOP_ORDER_STATUSES.PENDING)));
  return Number(row?.pendingForItem || 0);
}

/**
 * 事务内加卡密池锁并校验可用库存（扣除 PENDING 外部支付占量）
 */
export async function lockAndAssertCodePoolAvailable(trx, itemId, quantity = 1) {
  await trx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`shop_pool:${itemId}`}))`);
  const rawStock = await getAvailablePoolStock(itemId, trx, { excludePending: false });
  const pendingQty = await getPendingQuantityForItem(itemId, trx);
  const usable = rawStock - pendingQty;
  if (usable < quantity) {
    throw poolErr('商品卡密库存不足', 400, 'OUT_OF_STOCK');
  }
  return usable;
}

/**
 * 解析批量导入的卡密文本：每行支持 `CODE`、`CODE----SECRET`、`CODE | SECRET`、`CODE\tSECRET`
 */
export function parseBulkCodesText(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];
  const result = [];
  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let code = trimmed;
    let secret = null;
    for (const sep of ['----', '\t', ' | ']) {
      if (trimmed.includes(sep)) {
        const idx = trimmed.indexOf(sep);
        code = trimmed.slice(0, idx).trim();
        secret = trimmed.slice(idx + sep.length).trim() || null;
        break;
      }
    }
    if (code) result.push({ code, secret });
  }
  return result;
}

/**
 * 查询单个卡密商品的可用库存（一码一用，默认扣除待支付订单占量）
 */
export async function getAvailablePoolStock(itemId, trx = db, { excludePending = true } = {}) {
  const [row] = await trx
    .select({ available: count() })
    .from(shopCodePool)
    .where(and(eq(shopCodePool.itemId, itemId), eq(shopCodePool.status, 'available')));

  const rawAvailable = Number(row?.available || 0);
  if (!excludePending || rawAvailable <= 0) return rawAvailable;

  const pendingQty = await getPendingQuantityForItem(itemId, trx);
  return Math.max(0, rawAvailable - pendingQty);
}

/**
 * 批量查询多个卡密商品的实时可用库存
 */
export async function getBatchAvailablePoolStock(itemIds) {
  const map = new Map();
  if (!itemIds || itemIds.length === 0) return map;

  const [availRows, pendingRows] = await Promise.all([
    db
      .select({ itemId: shopCodePool.itemId, available: count() })
      .from(shopCodePool)
      .where(and(inArray(shopCodePool.itemId, itemIds), eq(shopCodePool.status, 'available')))
      .groupBy(shopCodePool.itemId),
    db
      .select({
        itemId: shopOrders.itemId,
        pendingQty: sql`COALESCE(SUM(${shopOrders.quantity}), 0)::int`,
      })
      .from(shopOrders)
      .where(and(inArray(shopOrders.itemId, itemIds), eq(shopOrders.status, SHOP_ORDER_STATUSES.PENDING)))
      .groupBy(shopOrders.itemId),
  ]);

  const availMap = new Map(availRows.map((r) => [r.itemId, Number(r.available || 0)]));
  const pendingMap = new Map(pendingRows.map((r) => [r.itemId, Number(r.pendingQty || 0)]));

  for (const id of itemIds) {
    const raw = availMap.get(id) || 0;
    const pending = pendingMap.get(id) || 0;
    map.set(id, Math.max(0, raw - pending));
  }
  return map;
}

/**
 * 获取卡密池概览统计
 */
export async function getPoolSummary(itemId) {
  const [statusRows, pendingQty] = await Promise.all([
    db
      .select({ status: shopCodePool.status, total: count() })
      .from(shopCodePool)
      .where(eq(shopCodePool.itemId, itemId))
      .groupBy(shopCodePool.status),
    getPendingQuantityForItem(itemId),
  ]);

  const counts = { available: 0, claimed: 0, disabled: 0 };
  for (const row of statusRows) {
    if (row.status in counts) counts[row.status] = Number(row.total || 0);
  }
  const total = counts.available + counts.claimed + counts.disabled;

  return {
    total,
    available: counts.available,
    claimed: counts.claimed,
    disabled: counts.disabled,
    pendingReserved: pendingQty,
    usable: Math.max(0, counts.available - pendingQty),
  };
}

/**
 * 管理端分页查看商品卡密池
 */
export async function listItemCodes(itemId, { page = 1, limit = 20, status = null } = {}) {
  const offset = (page - 1) * limit;
  const conditions = [eq(shopCodePool.itemId, itemId)];
  if (status) conditions.push(eq(shopCodePool.status, status));
  const whereClause = and(...conditions);

  const [items, [{ total }], summary] = await Promise.all([
    db
      .select({
        id: shopCodePool.id,
        itemId: shopCodePool.itemId,
        code: shopCodePool.code,
        secret: shopCodePool.secret,
        note: shopCodePool.note,
        status: shopCodePool.status,
        orderId: shopCodePool.orderId,
        claimedByUserId: shopCodePool.claimedByUserId,
        claimedAt: shopCodePool.claimedAt,
        createdAt: shopCodePool.createdAt,
        orderNo: shopOrders.orderNo,
      })
      .from(shopCodePool)
      .leftJoin(shopOrders, eq(shopCodePool.orderId, shopOrders.id))
      .where(whereClause)
      .orderBy(desc(shopCodePool.id))
      .limit(limit)
      .offset(offset),
    db.select({ total: count() }).from(shopCodePool).where(whereClause),
    getPoolSummary(itemId),
  ]);

  return {
    items,
    summary,
    page,
    limit,
    total: Number(total || 0),
  };
}

/**
 * 批量导入卡密（一码一用，自动去重）
 */
export async function importCodesToPool(itemId, { rawText = '', items = null, note = null } = {}) {
  const [item] = await db.select().from(shopItems).where(eq(shopItems.id, itemId)).limit(1);
  if (!item) throw poolErr('商品不存在', 404, 'ITEM_NOT_FOUND');
  if (!isCodePoolItemType(item.type)) {
    throw poolErr('仅卡密类商品支持导入卡密池', 400, 'NOT_CODE_ITEM');
  }

  const parsedEntries = Array.isArray(items) && items.length > 0
    ? items
        .map((e) => ({
          code: String(e?.code || '').trim(),
          secret: e?.secret ? String(e.secret).trim() : null,
          note: e?.note ? String(e.note).trim().slice(0, 200) : null,
        }))
        .filter((e) => e.code)
    : parseBulkCodesText(rawText);

  if (parsedEntries.length === 0) {
    throw poolErr('请至少输入一条有效卡密', 400, 'EMPTY_CODES');
  }
  if (parsedEntries.length > 1000) {
    throw poolErr('单次最多导入 1000 条卡密，请分批导入', 400, 'TOO_MANY_CODES');
  }

  const dedupMap = new Map();
  for (const entry of parsedEntries) {
    if (!dedupMap.has(entry.code)) dedupMap.set(entry.code, entry);
  }
  const uniqueEntries = [...dedupMap.values()];
  const commonNote = note ? String(note).trim().slice(0, 200) : null;

  const inserted = await db
    .insert(shopCodePool)
    .values(
      uniqueEntries.map((entry) => ({
        itemId,
        code: entry.code,
        secret: entry.secret || null,
        note: entry.note || commonNote,
        status: 'available',
      }))
    )
    .onConflictDoNothing({ target: [shopCodePool.itemId, shopCodePool.code] })
    .returning({ id: shopCodePool.id });

  const summary = await getPoolSummary(itemId);
  return {
    importedCount: inserted.length,
    duplicateCount: parsedEntries.length - inserted.length,
    summary,
  };
}

/**
 * 切换单条未发放卡密的状态（available <-> disabled）
 */
export async function updatePoolCodeStatus(codeId, nextStatus) {
  if (!['available', 'disabled'].includes(nextStatus)) {
    throw poolErr('仅支持切换为 available 或 disabled', 400, 'INVALID_CODE_STATUS');
  }

  return await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(shopCodePool)
      .where(eq(shopCodePool.id, codeId))
      .for('update')
      .limit(1);
    if (!row) throw poolErr('卡密记录不存在', 404, 'CODE_NOT_FOUND');
    if (row.status === 'claimed') {
      throw poolErr('已发放给订单的卡密不可修改状态', 400, 'CODE_ALREADY_CLAIMED');
    }

    if (row.status === 'available' && nextStatus === 'disabled') {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`shop_pool:${row.itemId}`}))`);
      const usableAfter = (await getAvailablePoolStock(row.itemId, tx)) - 1;
      if (usableAfter < 0) {
        throw poolErr('当前存在待支付订单占用该库存，暂不可停用此卡密', 409, 'POOL_RESERVED_BY_PENDING');
      }
    }

    const [updated] = await tx
      .update(shopCodePool)
      .set({ status: nextStatus, updatedAt: new Date() })
      .where(eq(shopCodePool.id, codeId))
      .returning();
    return updated;
  });
}

/**
 * 删除单条未发放的卡密
 */
export async function deletePoolCode(codeId) {
  return await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(shopCodePool)
      .where(eq(shopCodePool.id, codeId))
      .for('update')
      .limit(1);
    if (!row) throw poolErr('卡密记录不存在', 404, 'CODE_NOT_FOUND');
    if (row.status === 'claimed') {
      throw poolErr('已发放的卡密记录不可删除，以保留订单审计线索', 400, 'CODE_ALREADY_CLAIMED');
    }

    if (row.status === 'available') {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`shop_pool:${row.itemId}`}))`);
      const usableAfter = (await getAvailablePoolStock(row.itemId, tx)) - 1;
      if (usableAfter < 0) {
        throw poolErr('当前存在待支付订单占用该库存，暂不可删除此卡密', 409, 'POOL_RESERVED_BY_PENDING');
      }
    }

    await tx.delete(shopCodePool).where(eq(shopCodePool.id, codeId));
    return { message: '删除成功' };
  });
}

/**
 * 在事务内原子分配指定数量的可用卡密并直接绑定到订单
 */
export async function allocateCodesFromPool(
  trx,
  { itemId, orderId, ownerUserId, quantity = 1, now = new Date() }
) {
  await trx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`shop_pool:${itemId}`}))`);

  const rows = await trx
    .select()
    .from(shopCodePool)
    .where(and(eq(shopCodePool.itemId, itemId), eq(shopCodePool.status, 'available')))
    .orderBy(asc(shopCodePool.id))
    .limit(quantity)
    .for('update', { skipLocked: true });

  if (rows.length < quantity) {
    throw poolErr('商品卡密库存不足，无法完成发码', 400, 'OUT_OF_STOCK');
  }

  const ids = rows.map((r) => r.id);
  await trx
    .update(shopCodePool)
    .set({
      status: 'claimed',
      orderId,
      claimedByUserId: ownerUserId,
      claimedAt: now,
      updatedAt: now,
    })
    .where(inArray(shopCodePool.id, ids));

  return rows.map((r) => ({
    poolId: r.id,
    code: r.code,
    secret: r.secret || null,
    note: r.note || null,
  }));
}

/**
 * 退款时回收/作废订单关联卡密（restock=true 时退回卡密池重新可用，否则标记停用）
 */
export async function releaseOrderCodes(trx, { orderId, restock = false }) {
  const now = new Date();
  if (restock) {
    await trx
      .update(shopCodePool)
      .set({
        status: 'available',
        orderId: null,
        claimedByUserId: null,
        claimedAt: null,
        updatedAt: now,
      })
      .where(eq(shopCodePool.orderId, orderId));
  } else {
    await trx
      .update(shopCodePool)
      .set({ status: 'disabled', updatedAt: now })
      .where(eq(shopCodePool.orderId, orderId));
  }
}
