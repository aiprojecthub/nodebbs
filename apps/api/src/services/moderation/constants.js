/**
 * 内容审核平台底座常量、配置归一化与声明式快照协议工具
 */

export const MODERATION_MODES = {
  OFF: 'off',
  RISK_ONLY: 'risk_only',
  MANUAL: 'manual',
};

export const VALID_MODERATION_MODES = new Set(Object.values(MODERATION_MODES));

export const MODERATION_ITEM_MODES = {
  GATE: 'gate',
  STAGE: 'stage',
};

export const MODERATION_OPERATIONS = {
  CREATE: 'create',
  EDIT: 'edit',
  RESUBMIT: 'resubmit',
};

export const MODERATION_STATUSES = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
};

export const MODERATION_TRIGGER_SOURCES = {
  MANUAL: 'manual',
  AUTO_SCREENER: 'auto_screener',
  RESUBMIT: 'resubmit',
};

export const MAX_SNAPSHOT_EXCERPT_LENGTH = 240;
export const MAX_SNAPSHOT_CONTENT_LENGTH = 8000;
export const MAX_BATCH_REVIEW_COUNT = 50;

/**
 * 底座通用驳回原因预设模板（审核台快捷选择 + 自定义原因）
 */
export const DEFAULT_REJECT_REASONS = [
  {
    key: 'spam',
    label: '垃圾广告',
    defaultReason: '内容包含垃圾广告、违规推广或引流信息',
  },
  {
    key: 'illegal',
    label: '违法违规',
    defaultReason: '内容涉嫌违法违规、低俗或敏感不当信息',
  },
  {
    key: 'harassment',
    label: '人身攻击 / 不友善',
    defaultReason: '内容存在人身攻击、辱骂、引战或恶意骚扰',
  },
  {
    key: 'low_quality',
    label: '灌水 / 无意义内容',
    defaultReason: '内容过于水贴、重复刷屏或缺乏实质信息',
  },
  {
    key: 'off_topic',
    label: '偏离主题 / 分类不当',
    defaultReason: '内容与当前版块主题不符或不符合发布规范',
  },
  {
    key: 'profile_violation',
    label: '资料违规',
    defaultReason: '提交的昵称、头像或简介包含违规、侵权或冒充信息',
  },
  {
    key: 'other',
    label: '其他原因',
    defaultReason: '',
  },
];

export function truncateText(value, maxLength) {
  if (value == null) return '';
  const text = String(value).trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength)}…`;
}

/**
 * 将历史布尔值或字符串模式统一归一化为 'off' | 'risk_only' | 'manual'
 * @param {any} raw
 * @param {string} [fallback='off']
 * @returns {'off'|'risk_only'|'manual'}
 */
export function normalizeTypeMode(raw, fallback = MODERATION_MODES.OFF) {
  if (typeof raw === 'string' && VALID_MODERATION_MODES.has(raw)) {
    return raw;
  }
  if (typeof raw === 'boolean') {
    return raw ? MODERATION_MODES.MANUAL : MODERATION_MODES.OFF;
  }
  if (typeof fallback === 'string' && VALID_MODERATION_MODES.has(fallback)) {
    return fallback;
  }
  if (typeof fallback === 'boolean') {
    return fallback ? MODERATION_MODES.MANUAL : MODERATION_MODES.OFF;
  }
  return MODERATION_MODES.OFF;
}

/**
 * 规范化声明式快照协议，兼容历史旧结构快照（old/new/preview/title/topicTitle 等）
 *
 * 标准结构：
 * {
 *   title: string | null,
 *   excerpt: string | null,
 *   content: string | null,
 *   href: string | null,
 *   hrefLabel: string | null,
 *   diff: { kind: 'text'|'image'|'fields', before: any, after: any } | null,
 *   media: Array<{ type: 'image', url: string, label?: string }> | null,
 *   meta: Array<{ label: string, value: string }> | null,
 * }
 */
export function normalizeSnapshot(raw) {
  if (!raw || typeof raw !== 'object') {
    return {
      title: null,
      excerpt: null,
      content: null,
      href: null,
      hrefLabel: null,
      diff: null,
      media: null,
      meta: [],
    };
  }

  const meta = Array.isArray(raw.meta)
    ? raw.meta.filter((m) => m && m.label != null && m.value != null)
    : [];

  const media = Array.isArray(raw.media)
    ? raw.media.filter((m) => m && m.url)
    : null;

  const content = raw.content != null ? truncateText(raw.content, MAX_SNAPSHOT_CONTENT_LENGTH) : null;
  const excerptSource = raw.excerpt ?? raw.preview ?? raw.content ?? null;
  const excerpt = excerptSource != null ? truncateText(excerptSource, MAX_SNAPSHOT_EXCERPT_LENGTH) : null;

  return {
    title: raw.title ?? null,
    excerpt,
    content,
    href: raw.href ?? null,
    hrefLabel: raw.hrefLabel ?? null,
    diff: raw.diff ?? null,
    media: media && media.length > 0 ? media : null,
    meta,
  };
}
