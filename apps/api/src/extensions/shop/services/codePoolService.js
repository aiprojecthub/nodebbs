import db from '../../../db/index.js';
import { shopItems, shopOrders, shopCodePool, shopOrderDeliverables } from '../schema.js';
import { eq, and, or, isNull, gt, desc, asc, sql, count, inArray } from 'drizzle-orm';
import { SHOP_ORDER_STATUSES } from '../constants.js';
import { safeParseJson } from '../../../utils/json.js';

function poolErr(message, statusCode = 400, code = 'CODE_POOL_ERROR') {
  return Object.assign(new Error(message), { statusCode, code });
}

/**
 * 查询单个商品当前待支付（PENDING）订单占用的数量
 */
async function getPendingQuantityForItem(itemId, trx = db) {
  const [row] = await trx
    .select({
      pendingForItem: sql`COALESCE(SUM(${shopOrders.quantity}), 0)::int`,
    })
    .from(shopOrders)
    .where(
      and(
        eq(shopOrders.itemId, itemId),
        eq(shopOrders.status, SHOP_ORDER_STATUSES.PENDING)
      )
    );
  return Number(row?.pendingForItem || 0);
}

/**
 * 在事务内加商品卡密池咨询锁，并校验可用库存是否足以满足本次购买（扣除外支付 PENDING 待支付预占量）
 */
export async function lockAndAssertCodePoolAvailable(trx, itemId, quantity = 1) {
  await trx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`shop_pool:${itemId}`}))`);
  const rawPoolStock = await getAvailablePoolStock(itemId, trx, { excludePending: false });
  if (rawPoolStock === null) {
    return null; // 存在无限次共享码
  }

  const pendingForItem = await getPendingQuantityForItem(itemId, trx);
  const usable = rawPoolStock - pendingForItem;
  if (usable < quantity) {
    throw poolErr('商品卡密库存不足', 400, 'OUT_OF_STOCK');
  }
  return usable;
}

/**
 * 脱敏展示卡密（未揭晓明文前使用）
 */
export function maskCode(code) {
  const str = String(code || '');
  if (str.length <= 4) return '****';
  if (str.length <= 8) return `${str.slice(0, 2)}****`;
  return `${str.slice(0, 3)}****${str.slice(-3)}`;
}

/**
 * 解析批量导入的卡密文本：
 * 每行支持：`CODE`、`CODE----SECRET`、`CODE | SECRET`、`CODE\tSECRET`
 * @param {string} rawText
 * @returns {Array<{ code: string, secret: string|null }>}
 */
export function parseBulkCodesText(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];
  const lines = rawText.split(/\r?\n/);
  const result = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let code = trimmed;
    let secret = null;
    if (trimmed.includes('----')) {
      const idx = trimmed.indexOf('----');
      code = trimmed.slice(0, idx).trim();
      secret = trimmed.slice(idx + 4).trim() || null;
    } else if (trimmed.includes('\t')) {
      const idx = trimmed.indexOf('\t');
      code = trimmed.slice(0, idx).trim();
      secret = trimmed.slice(idx + 1).trim() || null;
    } else if (trimmed.includes(' | ')) {
      const idx = trimmed.indexOf(' | ');
      code = trimmed.slice(0, idx).trim();
      secret = trimmed.slice(idx + 3).trim() || null;
    }
    if (code) {
      result.push({ code, secret });
    }
  }
  return result;
}

/**
 * 查询单个商品卡密池的可用份数（返回 null 表示存在不限次数的共享码，即无限库存）
 * 默认扣除 PENDING 待支付订单占量，确保展示库存与实际可下单库存一致。
 */
export async function getAvailablePoolStock(itemId, trx = db, { excludePending = true } = {}) {
  const now = new Date();
  const [row] = await trx
    .select({
      unlimitedCount: sql`COUNT(*) FILTER (WHERE ${shopCodePool.maxClaims} IS NULL)::int`,
      remaining: sql`COALESCE(SUM(CASE WHEN ${shopCodePool.maxClaims} IS NOT NULL THEN GREATEST(0, ${shopCodePool.maxClaims} - ${shopCodePool.claimedCount}) ELSE 0 END), 0)::int`,
    })
    .from(shopCodePool)
    .where(
      and(
        eq(shopCodePool.itemId, itemId),
        eq(shopCodePool.status, 'available'),
        or(isNull(shopCodePool.expiresAt), gt(shopCodePool.expiresAt, now))
      )
    );

  if (!row) return 0;
  if (Number(row.unlimitedCount) > 0) return null;
  const rawRemaining = Number(row.remaining || 0);
  if (!excludePending || rawRemaining <= 0) return rawRemaining;

  const pendingQty = await getPendingQuantityForItem(itemId, trx);
  return Math.max(0, rawRemaining - pendingQty);
}

/**
 * 批量查询多个卡密池商品的实时可用份数（扣除 PENDING 待支付订单占量）
 * @param {number[]} itemIds
 * @returns {Promise<Map<number, number|null>>}
 */
export async function getBatchAvailablePoolStock(itemIds) {
  const map = new Map();
  if (!itemIds || itemIds.length === 0) return map;

  const now = new Date();
  const [rows, pendingRows] = await Promise.all([
    db
      .select({
        itemId: shopCodePool.itemId,
        unlimitedCount: sql`COUNT(*) FILTER (WHERE ${shopCodePool.maxClaims} IS NULL)::int`,
        remaining: sql`COALESCE(SUM(CASE WHEN ${shopCodePool.maxClaims} IS NOT NULL THEN GREATEST(0, ${shopCodePool.maxClaims} - ${shopCodePool.claimedCount}) ELSE 0 END), 0)::int`,
      })
      .from(shopCodePool)
      .where(
        and(
          inArray(shopCodePool.itemId, itemIds),
          eq(shopCodePool.status, 'available'),
          or(isNull(shopCodePool.expiresAt), gt(shopCodePool.expiresAt, now))
        )
      )
      .groupBy(shopCodePool.itemId),
    db
      .select({
        itemId: shopOrders.itemId,
        pendingQty: sql`COALESCE(SUM(${shopOrders.quantity}), 0)::int`,
      })
      .from(shopOrders)
      .where(
        and(
          inArray(shopOrders.itemId, itemIds),
          eq(shopOrders.status, SHOP_ORDER_STATUSES.PENDING)
        )
      )
      .groupBy(shopOrders.itemId),
  ]);

  const pendingMap = new Map(pendingRows.map((r) => [r.itemId, Number(r.pendingQty || 0)]));

  for (const id of itemIds) {
    map.set(id, 0);
  }
  for (const r of rows) {
    if (Number(r.unlimitedCount) > 0) {
      map.set(r.itemId, null);
    } else {
      const pending = pendingMap.get(r.itemId) || 0;
      map.set(r.itemId, Math.max(0, Number(r.remaining || 0) - pending));
    }
  }
  return map;
}

/**
 * 获取商品卡密池统计摘要（管理后台用）
 */
export async function getPoolSummary(itemId) {
  const now = new Date();
  const [[row], pendingReserved] = await Promise.all([
    db
      .select({
        totalRows: count(),
        availableRows: sql`COUNT(*) FILTER (WHERE ${shopCodePool.status} = 'available' AND (${shopCodePool.expiresAt} IS NULL OR ${shopCodePool.expiresAt} > ${now}))::int`,
        exhaustedRows: sql`COUNT(*) FILTER (WHERE ${shopCodePool.status} = 'exhausted')::int`,
        disabledRows: sql`COUNT(*) FILTER (WHERE ${shopCodePool.status} = 'disabled')::int`,
        expiredRows: sql`COUNT(*) FILTER (WHERE ${shopCodePool.status} = 'available' AND ${shopCodePool.expiresAt} IS NOT NULL AND ${shopCodePool.expiresAt} <= ${now})::int`,
        totalClaimed: sql`COALESCE(SUM(${shopCodePool.claimedCount}), 0)::int`,
        unlimitedCount: sql`COUNT(*) FILTER (WHERE ${shopCodePool.status} = 'available' AND (${shopCodePool.expiresAt} IS NULL OR ${shopCodePool.expiresAt} > ${now}) AND ${shopCodePool.maxClaims} IS NULL)::int`,
        remainingClaims: sql`COALESCE(SUM(CASE WHEN ${shopCodePool.status} = 'available' AND (${shopCodePool.expiresAt} IS NULL OR ${shopCodePool.expiresAt} > ${now}) AND ${shopCodePool.maxClaims} IS NOT NULL THEN GREATEST(0, ${shopCodePool.maxClaims} - ${shopCodePool.claimedCount}) ELSE 0 END), 0)::int`,
      })
      .from(shopCodePool)
      .where(eq(shopCodePool.itemId, itemId)),
    getPendingQuantityForItem(itemId),
  ]);

  const hasUnlimited = Number(row?.unlimitedCount || 0) > 0;
  return {
    totalRows: Number(row?.totalRows || 0),
    availableRows: Number(row?.availableRows || 0),
    exhaustedRows: Number(row?.exhaustedRows || 0),
    disabledRows: Number(row?.disabledRows || 0),
    expiredRows: Number(row?.expiredRows || 0),
    totalClaimed: Number(row?.totalClaimed || 0),
    pendingReserved,
    hasUnlimited,
    remainingClaims: hasUnlimited ? null : Number(row?.remainingClaims || 0),
  };
}

/**
 * 列出商品卡密池记录（管理员）
 */
export async function listItemCodes(itemId, { page = 1, limit = 20, status = null, batchNo = null } = {}) {
  const offset = (page - 1) * limit;
  const conditions = [eq(shopCodePool.itemId, itemId)];
  if (status) conditions.push(eq(shopCodePool.status, status));
  if (batchNo) conditions.push(eq(shopCodePool.batchNo, batchNo));

  const whereClause = and(...conditions);

  const [items, [{ count: total }], summary] = await Promise.all([
    db
      .select()
      .from(shopCodePool)
      .where(whereClause)
      .orderBy(desc(shopCodePool.createdAt), desc(shopCodePool.id))
      .limit(limit)
      .offset(offset),
    db.select({ count: count() }).from(shopCodePool).where(whereClause),
    getPoolSummary(itemId),
  ]);

  return {
    items,
    total: Number(total),
    page,
    limit,
    summary,
  };
}

/**
 * 批量导入卡密到商品池（支持一码一用 maxClaims=1、一码多用 maxClaims=N、无限次共享 maxClaims=null，自动跳过同商品重复码）
 */
export async function importCodesToPool(
  itemId,
  { codes = null, rawText = '', maxClaims = 1, expiresAt = null, batchNo = null, note = null } = {}
) {
  const [item] = await db
    .select({ id: shopItems.id, name: shopItems.name })
    .from(shopItems)
    .where(eq(shopItems.id, itemId))
    .limit(1);

  if (!item) {
    throw poolErr('商品不存在', 404, 'ITEM_NOT_FOUND');
  }

  let parsedList = [];
  if (Array.isArray(codes) && codes.length > 0) {
    parsedList = codes
      .map((entry) => {
        if (typeof entry === 'string') {
          return { code: entry.trim(), secret: null };
        }
        return {
          code: String(entry?.code || '').trim(),
          secret: entry?.secret ? String(entry.secret).trim() : null,
        };
      })
      .filter((e) => e.code.length > 0);
  } else if (rawText) {
    parsedList = parseBulkCodesText(rawText);
  }

  // 批内先按 code 去重
  const seen = new Set();
  const dedupedList = [];
  for (const entry of parsedList) {
    if (seen.has(entry.code)) continue;
    seen.add(entry.code);
    dedupedList.push(entry);
  }

  if (dedupedList.length === 0) {
    throw poolErr('请至少输入一条有效卡密', 400, 'EMPTY_CODES');
  }

  if (dedupedList.length > 1000) {
    throw poolErr('单次最多批量导入 1000 条卡密', 400, 'TOO_MANY_CODES');
  }

  let normalizedMaxClaims = 1;
  if (maxClaims === null || maxClaims === '' || maxClaims === 0) {
    normalizedMaxClaims = null;
  } else {
    const n = Number(maxClaims);
    if (!Number.isInteger(n) || n < 1) {
      throw poolErr('单码最大领取次数必须为正整数或留空（不限次数）', 400, 'INVALID_MAX_CLAIMS');
    }
    normalizedMaxClaims = n;
  }

  let parsedExpiresAt = null;
  if (expiresAt) {
    const d = new Date(expiresAt);
    if (Number.isNaN(d.getTime())) {
      throw poolErr('卡密有效期格式无效', 400, 'INVALID_EXPIRES_AT');
    }
    parsedExpiresAt = d;
  }

  const effectiveBatchNo = String(batchNo || `B${Date.now()}`).trim().slice(0, 64);
  const cleanNote = note ? String(note).trim().slice(0, 200) : null;

  const inserted = await db
    .insert(shopCodePool)
    .values(
      dedupedList.map((entry) => ({
        itemId,
        code: entry.code,
        secret: entry.secret,
        maxClaims: normalizedMaxClaims,
        claimedCount: 0,
        status: 'available',
        expiresAt: parsedExpiresAt,
        batchNo: effectiveBatchNo,
        note: cleanNote,
      }))
    )
    .onConflictDoNothing({ target: [shopCodePool.itemId, shopCodePool.code] })
    .returning();

  const skippedCount = parsedList.length - inserted.length;
  const summary = await getPoolSummary(itemId);

  return {
    message:
      skippedCount > 0
        ? `成功导入 ${inserted.length} 条卡密，自动跳过 ${skippedCount} 条重复卡密`
        : `成功导入 ${inserted.length} 条卡密`,
    importedCount: inserted.length,
    skippedCount,
    batchNo: effectiveBatchNo,
    summary,
  };
}

/**
 * 在卡密池锁内校验移除/禁用目标卡密后，剩余可用份数不得低于待支付订单占量（防止支付回调缺码）
 */
async function assertPoolCoversPendingAfterRemoving(trx, targetRow) {
  const now = new Date();
  const isCurrentlyActive =
    targetRow.status === 'available' &&
    (!targetRow.expiresAt || new Date(targetRow.expiresAt) > now);
  if (!isCurrentlyActive) return;

  const pendingQty = await getPendingQuantityForItem(targetRow.itemId, trx);
  if (pendingQty <= 0) return;

  const [other] = await trx
    .select({
      unlimitedCount: sql`COUNT(*) FILTER (WHERE ${shopCodePool.maxClaims} IS NULL)::int`,
      remaining: sql`COALESCE(SUM(CASE WHEN ${shopCodePool.maxClaims} IS NOT NULL THEN GREATEST(0, ${shopCodePool.maxClaims} - ${shopCodePool.claimedCount}) ELSE 0 END), 0)::int`,
    })
    .from(shopCodePool)
    .where(
      and(
        eq(shopCodePool.itemId, targetRow.itemId),
        sql`${shopCodePool.id} <> ${targetRow.id}`,
        eq(shopCodePool.status, 'available'),
        or(isNull(shopCodePool.expiresAt), gt(shopCodePool.expiresAt, now))
      )
    );

  if (Number(other?.unlimitedCount || 0) > 0) return;
  const remainingAfter = Number(other?.remaining || 0);
  if (remainingAfter < pendingQty) {
    throw poolErr(
      `当前有 ${pendingQty} 份待支付订单预占卡密，操作后可用余量（${remainingAfter}）不足，请等待待支付订单完成或超时后再操作`,
      409,
      'POOL_RESERVED_BY_PENDING_ORDERS'
    );
  }
}

/**
 * 启用或禁用单条卡密（事务 + 卡密池咨询锁 + 待支付占量保护）
 */
export async function updatePoolCodeStatus(codeId, nextStatus) {
  if (!['available', 'disabled'].includes(nextStatus)) {
    throw poolErr('无效的卡密状态，仅支持 available 或 disabled', 400, 'INVALID_STATUS');
  }

  return await db.transaction(async (tx) => {
    const [peek] = await tx
      .select({ id: shopCodePool.id, itemId: shopCodePool.itemId })
      .from(shopCodePool)
      .where(eq(shopCodePool.id, codeId))
      .limit(1);

    if (!peek) {
      throw poolErr('卡密记录不存在', 404, 'CODE_NOT_FOUND');
    }

    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`shop_pool:${peek.itemId}`}))`);

    const [existing] = await tx
      .select()
      .from(shopCodePool)
      .where(eq(shopCodePool.id, codeId))
      .for('update')
      .limit(1);

    if (!existing) {
      throw poolErr('卡密记录不存在', 404, 'CODE_NOT_FOUND');
    }

    if (
      nextStatus === 'available' &&
      existing.maxClaims !== null &&
      existing.claimedCount >= existing.maxClaims
    ) {
      throw poolErr('该卡密已达领取上限，无法重新启用', 400, 'CODE_EXHAUSTED');
    }

    if (nextStatus === 'disabled') {
      await assertPoolCoversPendingAfterRemoving(tx, existing);
    }

    const [updated] = await tx
      .update(shopCodePool)
      .set({ status: nextStatus })
      .where(eq(shopCodePool.id, codeId))
      .returning();

    return updated;
  });
}

/**
 * 删除未被领取过的卡密（事务 + 卡密池咨询锁 + 待支付占量保护 + 原子条件删除）
 */
export async function deletePoolCode(codeId) {
  return await db.transaction(async (tx) => {
    const [peek] = await tx
      .select({ id: shopCodePool.id, itemId: shopCodePool.itemId })
      .from(shopCodePool)
      .where(eq(shopCodePool.id, codeId))
      .limit(1);

    if (!peek) {
      throw poolErr('卡密记录不存在', 404, 'CODE_NOT_FOUND');
    }

    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`shop_pool:${peek.itemId}`}))`);

    const [existing] = await tx
      .select()
      .from(shopCodePool)
      .where(eq(shopCodePool.id, codeId))
      .for('update')
      .limit(1);

    if (!existing) {
      throw poolErr('卡密记录不存在', 404, 'CODE_NOT_FOUND');
    }

    if (existing.claimedCount > 0) {
      throw poolErr('该卡密已被领取过，不可删除，请改为禁用', 409, 'CODE_ALREADY_CLAIMED');
    }

    await assertPoolCoversPendingAfterRemoving(tx, existing);

    const deleted = await tx
      .delete(shopCodePool)
      .where(and(eq(shopCodePool.id, codeId), eq(shopCodePool.claimedCount, 0)))
      .returning({ id: shopCodePool.id });

    if (deleted.length === 0) {
      throw poolErr('该卡密已被领取过，不可删除，请改为禁用', 409, 'CODE_ALREADY_CLAIMED');
    }

    return { message: '删除成功' };
  });
}

/**
 * 在事务内从卡密池原子分配 quantity 份凭证并落库 shop_order_deliverables
 */
export async function allocateCodesFromPool(
  trx,
  { itemId, quantity = 1, orderId, ownerUserId, usageGuide = null }
) {
  const now = new Date();
  await trx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`shop_pool:${itemId}`}))`);

  const candidates = await trx
    .select()
    .from(shopCodePool)
    .where(
      and(
        eq(shopCodePool.itemId, itemId),
        eq(shopCodePool.status, 'available'),
        or(isNull(shopCodePool.expiresAt), gt(shopCodePool.expiresAt, now)),
        or(isNull(shopCodePool.maxClaims), sql`${shopCodePool.claimedCount} < ${shopCodePool.maxClaims}`)
      )
    )
    .orderBy(asc(shopCodePool.id))
    .limit(quantity)
    .for('update');

  if (candidates.length === 0) {
    throw poolErr('商品卡密库存不足', 400, 'OUT_OF_STOCK');
  }

  const allocations = [];
  const rowState = candidates.map((row) => ({
    row,
    usedInTx: 0,
    remaining: row.maxClaims === null ? Infinity : Math.max(0, row.maxClaims - row.claimedCount),
  }));

  let remainingToAllocate = quantity;
  for (const state of rowState) {
    if (remainingToAllocate <= 0) break;
    if (state.remaining > 0) {
      state.usedInTx += 1;
      state.remaining -= 1;
      remainingToAllocate -= 1;
      allocations.push(state.row);
    }
  }

  if (remainingToAllocate > 0) {
    for (const state of rowState) {
      while (remainingToAllocate > 0 && state.remaining > 0) {
        state.usedInTx += 1;
        state.remaining -= 1;
        remainingToAllocate -= 1;
        allocations.push(state.row);
      }
    }
  }

  if (remainingToAllocate > 0) {
    throw poolErr('商品卡密库存不足', 400, 'OUT_OF_STOCK');
  }

  for (const state of rowState) {
    if (state.usedInTx <= 0) continue;
    const nextClaimed = state.row.claimedCount + state.usedInTx;
    const isExhausted = state.row.maxClaims !== null && nextClaimed >= state.row.maxClaims;
    await trx
      .update(shopCodePool)
      .set({
        claimedCount: nextClaimed,
        status: isExhausted ? 'exhausted' : 'available',
      })
      .where(eq(shopCodePool.id, state.row.id));
  }

  const deliverables = await trx
    .insert(shopOrderDeliverables)
    .values(
      allocations.map((row) => ({
        orderId,
        ownerUserId,
        deliverableType: 'pool_code',
        sourcePoolId: row.id,
        payload: {
          code: row.code,
          ...(row.secret ? { secret: row.secret } : {}),
          ...(row.note ? { note: row.note } : {}),
          ...(row.expiresAt ? { expiresAt: row.expiresAt.toISOString() } : {}),
          ...(usageGuide ? { usageGuide } : {}),
        },
        status: 'issued',
      }))
    )
    .returning();

  return deliverables;
}

/**
 * 退款时校验并撤销订单交付物（事务内锁定交付物与卡密池，防止并发揭晓明文后仍被无损退回重售）
 */
export async function revokeOrderDeliverables(
  trx,
  orderId,
  { itemId = null, force = false, restock = true } = {}
) {
  if (itemId) {
    await trx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`shop_pool:${itemId}`}))`);
  }

  const deliverables = await trx
    .select()
    .from(shopOrderDeliverables)
    .where(eq(shopOrderDeliverables.orderId, orderId))
    .for('update');

  if (deliverables.length === 0) return { revokedCount: 0, restockedCount: 0 };

  const hasViewed = deliverables.some((d) => d.viewedAt !== null || d.status === 'viewed');
  if (hasViewed && !force) {
    throw poolErr(
      '该订单的卡密/凭证已被查看，无法自动退款；如需继续退款请勾选「强制退款」',
      400,
      'DELIVERABLE_ALREADY_VIEWED'
    );
  }

  let revokedCount = 0;
  let restockedCount = 0;
  const poolDecrementMap = new Map();

  for (const d of deliverables) {
    if (d.status === 'revoked') continue;
    revokedCount += 1;
    if (restock && !d.viewedAt && d.sourcePoolId) {
      poolDecrementMap.set(d.sourcePoolId, (poolDecrementMap.get(d.sourcePoolId) || 0) + 1);
      restockedCount += 1;
    }
  }

  if (revokedCount > 0) {
    await trx
      .update(shopOrderDeliverables)
      .set({ status: 'revoked' })
      .where(eq(shopOrderDeliverables.orderId, orderId));
  }

  for (const [poolId, decCount] of poolDecrementMap.entries()) {
    await trx
      .update(shopCodePool)
      .set({
        claimedCount: sql`GREATEST(0, ${shopCodePool.claimedCount} - ${decCount})`,
        status: sql`CASE WHEN ${shopCodePool.status} = 'exhausted' THEN 'available' ELSE ${shopCodePool.status} END`,
      })
      .where(eq(shopCodePool.id, poolId));
  }

  return { revokedCount, restockedCount };
}

/**
 * 查询订单交付物（卡密/凭证）
 * reveal=true 时在事务内锁定订单与交付物，原子标记 viewedAt 并与并发退款互斥
 */
export async function getOrderDeliverables(orderNo, userId, { isAdmin = false, reveal = false } = {}) {
  const fetchAndMaybeReveal = async (trx, lockRows) => {
    let orderQuery = trx.select().from(shopOrders).where(eq(shopOrders.orderNo, orderNo));
    if (lockRows) orderQuery = orderQuery.for('update');
    const [order] = await orderQuery.limit(1);

    if (!order) {
      throw poolErr('订单不存在', 404, 'ORDER_NOT_FOUND');
    }

    const isOwner = order.buyerUserId === userId || order.recipientUserId === userId;
    if (!isOwner && !isAdmin) {
      throw poolErr('无权查看该订单的凭证', 403, 'FORBIDDEN');
    }

    if (reveal && isOwner && order.status === SHOP_ORDER_STATUSES.REFUNDED) {
      throw poolErr('该订单已退款，凭证已失效', 400, 'ORDER_REFUNDED');
    }

    let delivQuery = trx
      .select()
      .from(shopOrderDeliverables)
      .where(eq(shopOrderDeliverables.orderId, order.id))
      .orderBy(asc(shopOrderDeliverables.id));
    if (lockRows) delivQuery = delivQuery.for('update');
    const rows = await delivQuery;

    const now = new Date();
    if (reveal && isOwner && rows.length > 0) {
      const unviewedIds = rows
        .filter((r) => r.status === 'issued' && !r.viewedAt)
        .map((r) => r.id);
      if (unviewedIds.length > 0) {
        await trx
          .update(shopOrderDeliverables)
          .set({ status: 'viewed', viewedAt: now })
          .where(inArray(shopOrderDeliverables.id, unviewedIds));
        rows.forEach((r) => {
          if (unviewedIds.includes(r.id)) {
            r.status = 'viewed';
            r.viewedAt = now;
          }
        });
      }
    }

    return { order, rows };
  };

  const { order, rows } = reveal
    ? await db.transaction((trx) => fetchAndMaybeReveal(trx, true))
    : await fetchAndMaybeReveal(db, false);

  const snapshot = safeParseJson(order.itemSnapshot, {});
  const snapMeta = safeParseJson(snapshot.metadata, {});
  const usageGuide = snapMeta.usageGuide || null;

  const deliverables = rows.map((row) => {
    const payload = row.payload || {};
    const isRevoked = row.status === 'revoked';
    const isRevealed = !isRevoked && Boolean(reveal || isAdmin || row.viewedAt || row.status === 'viewed');
    return {
      id: row.id,
      deliverableType: row.deliverableType,
      status: row.status,
      viewedAt: row.viewedAt,
      createdAt: row.createdAt,
      isRevealed,
      code: isRevealed ? payload.code : maskCode(payload.code),
      secret: isRevealed ? (payload.secret || null) : (payload.secret ? '******' : null),
      note: payload.note || null,
      expiresAt: payload.expiresAt || null,
      usageGuide: payload.usageGuide || usageGuide,
    };
  });

  return {
    orderNo: order.orderNo,
    orderStatus: order.status,
    itemName: snapshot.name || `商品 #${order.itemId}`,
    usageGuide,
    deliverables,
  };
}
