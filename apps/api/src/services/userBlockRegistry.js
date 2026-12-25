/**
 * 用户拉黑关系查询注册表（底座零依赖扩展点）
 *
 * - 当 `social` 扩展启用时，通过 registerUserBlockProvider 注入基于 blocked_users 表的真实查询实现；
 * - 当 `social` 扩展被停用或裁剪时，默认回退为空实现，确保论坛模块与底座零强依赖且可安全启动。
 */

let blockProvider = null;

/**
 * 由 social 扩展注册双向拉黑查询提供者
 * @param {{
 *   isMutuallyBlocked: (userId1: number, userId2: number) => Promise<boolean>,
 *   getMutuallyBlockedUserIds: (userId: number) => Promise<Set<number>>,
 *   getMutuallyBlockedAmong: (userId: number, candidateIds: number[]) => Promise<Set<number>>,
 * }} provider
 */
export function registerUserBlockProvider(provider) {
  blockProvider = provider || null;
}

/**
 * 检查两名用户之间是否存在双向拉黑关系
 * @param {number|null|undefined} userId1
 * @param {number|null|undefined} userId2
 * @returns {Promise<boolean>}
 */
export async function isMutuallyBlocked(userId1, userId2) {
  if (!userId1 || !userId2 || !blockProvider?.isMutuallyBlocked) {
    return false;
  }
  return Boolean(await blockProvider.isMutuallyBlocked(userId1, userId2));
}

/**
 * 获取与指定用户存在双向拉黑关系的全部用户 ID 集合
 * @param {number|null|undefined} userId
 * @returns {Promise<Set<number>>}
 */
export async function getMutuallyBlockedUserIds(userId) {
  if (!userId || !blockProvider?.getMutuallyBlockedUserIds) {
    return new Set();
  }
  const result = await blockProvider.getMutuallyBlockedUserIds(userId);
  return result instanceof Set ? result : new Set(result || []);
}

/**
 * 在候选用户集合中筛选与指定用户存在双向拉黑关系的用户 ID 集合
 * @param {number|null|undefined} userId
 * @param {number[]} candidateIds
 * @returns {Promise<Set<number>>}
 */
export async function getMutuallyBlockedAmong(userId, candidateIds) {
  if (
    !userId ||
    !Array.isArray(candidateIds) ||
    candidateIds.length === 0 ||
    !blockProvider?.getMutuallyBlockedAmong
  ) {
    return new Set();
  }
  const result = await blockProvider.getMutuallyBlockedAmong(userId, candidateIds);
  return result instanceof Set ? result : new Set(result || []);
}
