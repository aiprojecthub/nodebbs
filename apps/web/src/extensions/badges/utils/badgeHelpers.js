/**
 * 勋章元数据、解锁条件与佩戴增益的安全解析工具
 */

export function safeParseJson(value, fallback = {}) {
  if (!value) return fallback;
  if (typeof value === 'object') return value;
  if (typeof value !== 'string') return fallback;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function parseBadgeMetadata(badge) {
  if (!badge) return {};
  return safeParseJson(badge.itemMetadata || badge.metadata, {});
}

export function parseBadgeCondition(badge) {
  if (!badge) return {};
  return safeParseJson(badge.unlockCondition, {});
}

export function getBadgeDescription(badge) {
  if (!badge) return '';
  const metadata = parseBadgeMetadata(badge);
  return String(badge.description || metadata.description || '').trim();
}

export function getBadgeConditionText(badge) {
  if (!badge) return null;
  const condition = parseBadgeCondition(badge);
  if (badge.category === 'manual' || condition.type === 'manual') {
    return '通过管理员发放或商城购买获得';
  }
  if (condition.type === 'checkin_streak' && condition.threshold) {
    return `连续签到满 ${condition.threshold} 天`;
  }
  if (condition.type === 'post_count' && condition.threshold) {
    return `累计发布 ${condition.threshold} 条回复`;
  }
  if (condition.type === 'topic_count' && condition.threshold) {
    return `累计发布 ${condition.threshold} 个话题`;
  }
  if (condition.type === 'like_received_count' && condition.threshold) {
    return `累计获得 ${condition.threshold} 次点赞`;
  }
  if (condition.type === 'registration_days' && condition.threshold) {
    return `注册满 ${condition.threshold} 天`;
  }
  return null;
}

export function getBadgeEffectItems(badge, currencyName = '积分') {
  const metadata = parseBadgeMetadata(badge);
  const effects = metadata?.effects || {};
  const list = [];

  if (Number(effects.checkInBonus) > 0) {
    list.push({
      key: 'checkInBonus',
      label: `签到奖励 +${effects.checkInBonus} ${currencyName}`,
    });
  }
  if (Number(effects.checkInBonusPercent) > 0) {
    list.push({
      key: 'checkInBonusPercent',
      label: `签到奖励 +${effects.checkInBonusPercent}%`,
    });
  }
  if (Number(effects.replyCostReductionPercent) > 0) {
    list.push({
      key: 'replyCostReductionPercent',
      label: `回复消耗 -${effects.replyCostReductionPercent}%`,
    });
  }

  return list;
}

export function isDistinctConditionText(description, conditionText) {
  if (!conditionText) return false;
  if (!description) return true;
  const normalize = (str) => str.replace(/\s+/g, '').trim();
  return normalize(description) !== normalize(conditionText);
}
