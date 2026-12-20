/**
 * 会员扩展前端通用常量（AdminMembershipPage / UserMembershipPage / MembershipOrdersTable 共享）
 */

export const BILLING_CYCLES = [
  { value: 'monthly', label: '月卡', defaultDays: 30 },
  { value: 'quarterly', label: '季卡', defaultDays: 90 },
  { value: 'yearly', label: '年卡', defaultDays: 365 },
  { value: 'lifetime', label: '终身', defaultDays: null },
  { value: 'custom', label: '自定义', defaultDays: 30 },
];

export const BILLING_CYCLE_LABELS = {
  monthly: '月卡',
  quarterly: '季卡',
  yearly: '年卡',
  lifetime: '终身',
  custom: '自定义',
};

export const BILLING_CYCLE_UNIT = {
  monthly: '/月',
  quarterly: '/季',
  yearly: '/年',
  lifetime: '/终身',
  custom: '',
};

export const MEMBER_STATUS_META = {
  active: { label: '生效中', variant: 'default' },
  paused: { label: '挂起保留', variant: 'secondary' },
  queued: { label: '顺延排队', variant: 'outline' },
  expired: { label: '已到期', variant: 'secondary' },
  revoked: { label: '已撤销', variant: 'destructive' },
};

export const ORDER_STATUS_META = {
  pending: { label: '待支付', variant: 'outline' },
  fulfilled: { label: '已完成', variant: 'default' },
  needs_manual_review: { label: '需人工复核', variant: 'destructive' },
  cancelled: { label: '已取消', variant: 'secondary' },
  refunded: { label: '已退款', variant: 'secondary' },
};

export const ACTION_TYPE_LABELS = {
  purchase: '开通',
  renew: '续费',
  upgrade: '升级',
  queue: '顺延',
  admin_grant: '后台授予',
};

export const PLAN_COLOR_PRESETS = [
  '#f59e0b',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
  '#10b981',
  '#ef4444',
];
