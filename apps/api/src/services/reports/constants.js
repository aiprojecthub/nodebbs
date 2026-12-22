/**
 * 举报管理底座常量与默认预设
 */

export const REPORT_SEVERITY = {
  LOW: 'low',
  MEDIUM: 'medium',
  HIGH: 'high',
  CRITICAL: 'critical',
};

export const SEVERITY_SCORES = {
  low: 15,
  medium: 40,
  high: 70,
  critical: 100,
};

export const SEVERITY_ORDER = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

export const DISMISS_COOLDOWN_HOURS = 24;
export const MAX_SNAPSHOT_CONTENT_LENGTH = 4000;
export const MAX_SNAPSHOT_EXCERPT_LENGTH = 200;

/**
 * 底座通用内容举报原因预设（各业务/扩展适配器可覆盖或扩展）
 */
export const DEFAULT_CONTENT_REASONS = [
  {
    key: 'spam',
    label: '垃圾广告',
    defaultReason: '涉嫌发布垃圾广告或违规推广引流内容',
    severity: REPORT_SEVERITY.MEDIUM,
    requireDetail: false,
  },
  {
    key: 'harassment',
    label: '人身攻击',
    defaultReason: '存在人身攻击、辱骂或不友善言论',
    severity: REPORT_SEVERITY.HIGH,
    requireDetail: false,
  },
  {
    key: 'illegal',
    label: '违法违规',
    defaultReason: '涉嫌发布违法违规、低俗或敏感不当内容',
    severity: REPORT_SEVERITY.CRITICAL,
    requireDetail: false,
  },
  {
    key: 'misinfo',
    label: '虚假 / 侵权',
    defaultReason: '涉嫌传播虚假信息或抄袭侵犯他人权益',
    severity: REPORT_SEVERITY.MEDIUM,
    requireDetail: false,
  },
  {
    key: 'other',
    label: '其他原因',
    defaultReason: '',
    severity: REPORT_SEVERITY.LOW,
    requireDetail: true,
  },
];

/**
 * 底座内置用户举报原因预设
 */
export const USER_REPORT_REASONS = [
  {
    key: 'spam',
    label: '垃圾广告',
    defaultReason: '该用户涉嫌发布垃圾广告或恶意营销引流',
    severity: REPORT_SEVERITY.MEDIUM,
    requireDetail: false,
  },
  {
    key: 'harassment',
    label: '恶意骚扰',
    defaultReason: '该用户存在人身攻击、辱骂或恶意骚扰行为',
    severity: REPORT_SEVERITY.HIGH,
    requireDetail: false,
  },
  {
    key: 'impersonation',
    label: '冒充他人',
    defaultReason: '该用户涉嫌冒充他人身份或使用虚假信息',
    severity: REPORT_SEVERITY.MEDIUM,
    requireDetail: false,
  },
  {
    key: 'profile',
    label: '资料违规',
    defaultReason: '该用户的头像、昵称或个人简介包含违规内容',
    severity: REPORT_SEVERITY.LOW,
    requireDetail: false,
  },
  {
    key: 'illegal',
    label: '违法违规',
    defaultReason: '该用户涉嫌发布或传播违法违规内容',
    severity: REPORT_SEVERITY.CRITICAL,
    requireDetail: false,
  },
  {
    key: 'other',
    label: '其他原因',
    defaultReason: '',
    severity: REPORT_SEVERITY.LOW,
    requireDetail: true,
  },
];

/**
 * 通用封禁时长选项（单位：分钟；null 表示永久封禁）
 */
export const BAN_DURATION_OPTIONS = [
  { value: 1440, label: '封禁 1 天' },
  { value: 4320, label: '封禁 3 天' },
  { value: 10080, label: '封禁 7 天' },
  { value: 43200, label: '封禁 30 天' },
  { value: null, label: '永久封禁' },
];

export function truncateText(value, maxLength) {
  if (value == null) return '';
  const text = String(value).trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength)}…`;
}

export function pickHigherSeverity(a, b) {
  const rankA = SEVERITY_ORDER[a] || 1;
  const rankB = SEVERITY_ORDER[b] || 1;
  return rankB > rankA ? b : (a || REPORT_SEVERITY.LOW);
}

/**
 * 计算案件优先级分（按 desc 排序）
 * = 最高原因严重度基分 + 多人举报热度加权（上限 +100）
 */
export function computeCasePriority(maxSeverity, reportCount) {
  const base = SEVERITY_SCORES[maxSeverity] || SEVERITY_SCORES.low;
  const bonus = Math.min(Math.max(0, (Number(reportCount) || 1) - 1) * 10, 100);
  return base + bonus;
}
