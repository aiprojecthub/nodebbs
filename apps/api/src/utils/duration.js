/**
 * 通用限时/永久权益时长叠加与多单重算纯函数工具
 * 供 shop（限时头像框/道具）、badges（限时勋章）等扩展共享，避免跨扩展复制时长算法。
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 校验并规范化有效天数（null/undefined/'' -> null 永久；正整数 -> 天数）
 * @param {number|string|null|undefined} raw
 * @returns {number|null}
 */
export function normalizeDurationDays(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw Object.assign(new Error('有效天数必须为正整数，留空表示永久有效'), {
      statusCode: 400,
      code: 'INVALID_DURATION_DAYS',
    });
  }
  return n;
}

/**
 * 根据现有到期时间与本次授予时长，计算下一次到期时间：
 * - 永久（null）永不被降级为限时
 * - 本次授予永久（durationDays = null）直接升级为永久（null）
 * - 否则在 max(currentExpiresAt, now) 基础上顺延 durationDays 天
 *
 * @param {Date|string|null|undefined} currentExpiresAt
 * @param {number|null|undefined} durationDays
 * @param {Date} [now]
 * @param {{ exists?: boolean }} [opts]
 * @returns {{ expiresAt: Date|null, wasPermanent: boolean, previousExpiresAt: Date|null }}
 */
export function computeStackedExpiry(
  currentExpiresAt,
  durationDays,
  now = new Date(),
  { exists = false } = {}
) {
  const prevDate = currentExpiresAt ? new Date(currentExpiresAt) : null;
  const wasPermanent = exists && prevDate === null;

  // 已永久持有：不降级
  if (wasPermanent) {
    return { expiresAt: null, wasPermanent: true, previousExpiresAt: null };
  }

  // 本次授予永久
  if (!durationDays || durationDays <= 0) {
    return { expiresAt: null, wasPermanent: false, previousExpiresAt: prevDate };
  }

  const baseMs =
    prevDate && prevDate.getTime() > now.getTime() ? prevDate.getTime() : now.getTime();

  return {
    expiresAt: new Date(baseMs + durationDays * DAY_MS),
    wasPermanent: false,
    previousExpiresAt: prevDate,
  };
}

/**
 * 基于一组剩余有效的授予记录（按时间正序重放），精确重算最终到期状态。
 * 彻底解决单字段扣减在「多次续期后退旧单」或「限时升终身再退旧单」时的时长误删/复活问题。
 *
 * 每条记录形如：
 *   { grantedAt: Date|string, durationDays: number|null, expiresAt?: Date|string|null }
 *   - durationDays === null && !expiresAt 表示永久授予
 *   - durationDays > 0 表示顺延指定天数
 *   - 否则若提供绝对 expiresAt，则与当前到期时间取较晚值
 *
 * @param {Array<{ grantedAt?: Date|string, durationDays?: number|null, expiresAt?: Date|string|null }>} grants
 * @returns {{ hasAny: boolean, isPermanent: boolean, expiresAt: Date|null }}
 */
export function recomputeExpiryFromGrants(grants) {
  if (!Array.isArray(grants) || grants.length === 0) {
    return { hasAny: false, isPermanent: false, expiresAt: null };
  }

  const sorted = [...grants].sort((a, b) => {
    const ta = a.grantedAt ? new Date(a.grantedAt).getTime() : 0;
    const tb = b.grantedAt ? new Date(b.grantedAt).getTime() : 0;
    return ta - tb;
  });

  let currentExpiresAt = null;
  let hasActive = false;

  for (const grant of sorted) {
    if (hasActive && currentExpiresAt === null) {
      // 已永久持有
      return { hasAny: true, isPermanent: true, expiresAt: null };
    }

    const grantedAt = grant.grantedAt ? new Date(grant.grantedAt) : new Date();
    const durationDays =
      grant.durationDays === null || grant.durationDays === undefined
        ? null
        : Number(grant.durationDays);

    if (durationDays === null && !grant.expiresAt) {
      return { hasAny: true, isPermanent: true, expiresAt: null };
    }

    if (Number.isInteger(durationDays) && durationDays > 0) {
      const baseMs =
        hasActive && currentExpiresAt && currentExpiresAt.getTime() > grantedAt.getTime()
          ? currentExpiresAt.getTime()
          : grantedAt.getTime();
      currentExpiresAt = new Date(baseMs + durationDays * DAY_MS);
      hasActive = true;
    } else if (grant.expiresAt) {
      const target = new Date(grant.expiresAt);
      if (!Number.isNaN(target.getTime())) {
        if (!hasActive || !currentExpiresAt || target.getTime() > currentExpiresAt.getTime()) {
          currentExpiresAt = target;
        }
        hasActive = true;
      }
    }
  }

  return {
    hasAny: hasActive,
    isPermanent: hasActive && currentExpiresAt === null,
    expiresAt: currentExpiresAt,
  };
}
