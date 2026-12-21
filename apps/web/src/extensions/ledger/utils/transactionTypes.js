/**
 * Transaction type mappings and utilities
 */

export const TRANSACTION_TYPES = {
  CHECK_IN: 'check_in',
  POST_TOPIC: 'post_topic',
  POST_REPLY: 'post_reply',
  RECEIVE_LIKE: 'receive_like',
  REWARD_POST: 'reward_post',
  RECEIVE_REWARD: 'receive_reward',
  BUY_AVATAR_FRAME: 'buy_avatar_frame',
  BUY_BADGE: 'buy_badge',
  BUY_ITEM: 'buy_item',
  INVITE_USER: 'invite_user',
  ADMIN_GRANT: 'admin_grant',
  ADMIN_DEDUCT: 'admin_deduct',
  GIFT_SENT: 'gift_sent',
  SHOP_PURCHASE: 'shop_purchase',
  SHOP_PURCHASE_REVERSAL: 'shop_purchase_reversal',
  GIFT_SENT_REVERSAL: 'gift_sent_reversal',
  MEMBERSHIP_PURCHASE: 'membership_purchase',
  MEMBERSHIP_PURCHASE_REVERSAL: 'membership_purchase_reversal',
  GENERATE_INVITATION: 'generate_invitation',
  LOTTERY_FREEZE: 'lottery_freeze',
  LOTTERY_GRANT: 'lottery_grant',
  LOTTERY_REFUND: 'lottery_refund',
  ATTACHMENT_PURCHASE: 'attachment_purchase',
  ATTACHMENT_PURCHASE_REFUND: 'attachment_purchase_refund',
  SHOP_REFUND: 'shop_refund',
  HOLD: 'hold',
  RELEASE: 'release',
  CAPTURE: 'capture',
  PAYMENT_RECHARGE: 'payment_recharge',
  PAYMENT_RECHARGE_BONUS: 'payment_recharge_bonus',
  PAYMENT_RECHARGE_REFUND: 'payment_recharge_refund',
  PAYMENT_RECHARGE_BONUS_REFUND: 'payment_recharge_bonus_refund',
};

export const TRANSACTION_TYPE_LABELS = {
  [TRANSACTION_TYPES.CHECK_IN]: '签到',
  [TRANSACTION_TYPES.POST_TOPIC]: '发布话题',
  [TRANSACTION_TYPES.POST_REPLY]: '发布回复',
  [TRANSACTION_TYPES.RECEIVE_LIKE]: '获得点赞',
  [TRANSACTION_TYPES.REWARD_POST]: '打赏帖子',
  [TRANSACTION_TYPES.RECEIVE_REWARD]: '收到打赏',
  [TRANSACTION_TYPES.BUY_AVATAR_FRAME]: '购买头像框',
  [TRANSACTION_TYPES.BUY_BADGE]: '购买勋章',
  [TRANSACTION_TYPES.BUY_ITEM]: '购买商品',
  [TRANSACTION_TYPES.INVITE_USER]: '邀请用户',
  [TRANSACTION_TYPES.ADMIN_GRANT]: '管理员发放',
  [TRANSACTION_TYPES.ADMIN_DEDUCT]: '管理员扣除',
  [TRANSACTION_TYPES.GIFT_SENT]: '赠送商品',
  [TRANSACTION_TYPES.SHOP_PURCHASE]: '购买商品',
  [TRANSACTION_TYPES.SHOP_PURCHASE_REVERSAL]: '商城退款冲正',
  [TRANSACTION_TYPES.GIFT_SENT_REVERSAL]: '赠礼退款冲正',
  [TRANSACTION_TYPES.MEMBERSHIP_PURCHASE]: '开通会员',
  [TRANSACTION_TYPES.MEMBERSHIP_PURCHASE_REVERSAL]: '会员退款冲正',
  [TRANSACTION_TYPES.GENERATE_INVITATION]: '生成邀请码',
  [TRANSACTION_TYPES.LOTTERY_FREEZE]: '抽奖冻结',
  [TRANSACTION_TYPES.LOTTERY_GRANT]: '抽奖中奖',
  [TRANSACTION_TYPES.LOTTERY_REFUND]: '抽奖退还',
  [TRANSACTION_TYPES.ATTACHMENT_PURCHASE]: '购买附件',
  [TRANSACTION_TYPES.ATTACHMENT_PURCHASE_REFUND]: '附件购买退款',
  [TRANSACTION_TYPES.SHOP_REFUND]: '商城退款',
  [TRANSACTION_TYPES.HOLD]: '资金冻结',
  [TRANSACTION_TYPES.RELEASE]: '资金解冻',
  [TRANSACTION_TYPES.CAPTURE]: '冻结结算',
  [TRANSACTION_TYPES.PAYMENT_RECHARGE]: '在线充值',
  [TRANSACTION_TYPES.PAYMENT_RECHARGE_BONUS]: '充值赠送',
  [TRANSACTION_TYPES.PAYMENT_RECHARGE_REFUND]: '充值退款',
  [TRANSACTION_TYPES.PAYMENT_RECHARGE_BONUS_REFUND]: '充值赠金收回',
};

export const TRANSACTION_TYPE_COLORS = {
  [TRANSACTION_TYPES.CHECK_IN]: 'default',
  [TRANSACTION_TYPES.POST_TOPIC]: 'default',
  [TRANSACTION_TYPES.POST_REPLY]: 'default',
  [TRANSACTION_TYPES.RECEIVE_LIKE]: 'default',
  [TRANSACTION_TYPES.REWARD_POST]: 'destructive',
  [TRANSACTION_TYPES.RECEIVE_REWARD]: 'default',
  [TRANSACTION_TYPES.BUY_AVATAR_FRAME]: 'destructive',
  [TRANSACTION_TYPES.BUY_BADGE]: 'destructive',
  [TRANSACTION_TYPES.BUY_ITEM]: 'destructive',
  [TRANSACTION_TYPES.INVITE_USER]: 'default',
  [TRANSACTION_TYPES.ADMIN_GRANT]: 'default',
  [TRANSACTION_TYPES.ADMIN_DEDUCT]: 'destructive',
  [TRANSACTION_TYPES.GIFT_SENT]: 'destructive',
  [TRANSACTION_TYPES.SHOP_PURCHASE]: 'destructive',
  [TRANSACTION_TYPES.SHOP_PURCHASE_REVERSAL]: 'default',
  [TRANSACTION_TYPES.GIFT_SENT_REVERSAL]: 'default',
  [TRANSACTION_TYPES.MEMBERSHIP_PURCHASE]: 'destructive',
  [TRANSACTION_TYPES.MEMBERSHIP_PURCHASE_REVERSAL]: 'default',
  [TRANSACTION_TYPES.GENERATE_INVITATION]: 'destructive',
  [TRANSACTION_TYPES.LOTTERY_FREEZE]: 'destructive',
  [TRANSACTION_TYPES.LOTTERY_GRANT]: 'default',
  [TRANSACTION_TYPES.LOTTERY_REFUND]: 'default',
  [TRANSACTION_TYPES.ATTACHMENT_PURCHASE]: 'destructive',
  [TRANSACTION_TYPES.ATTACHMENT_PURCHASE_REFUND]: 'default',
  [TRANSACTION_TYPES.SHOP_REFUND]: 'default',
  [TRANSACTION_TYPES.HOLD]: 'destructive',
  [TRANSACTION_TYPES.RELEASE]: 'default',
  [TRANSACTION_TYPES.CAPTURE]: 'destructive',
  [TRANSACTION_TYPES.PAYMENT_RECHARGE]: 'default',
  [TRANSACTION_TYPES.PAYMENT_RECHARGE_BONUS]: 'default',
  [TRANSACTION_TYPES.PAYMENT_RECHARGE_REFUND]: 'destructive',
  [TRANSACTION_TYPES.PAYMENT_RECHARGE_BONUS_REFUND]: 'destructive',
};

/**
 * 根据已启用扩展贡献的流水类型列表动态生成筛选下拉项（复用 TRANSACTION_TYPE_LABELS，零文案重复）
 * @param {string[]} types
 * @returns {Array<{ value: string, label: string }>}
 */
export function buildTransactionFilterOptions(types = []) {
  const uniqueTypes = [...new Set(types.filter(Boolean))];
  return uniqueTypes.map((type) => ({
    value: type,
    label: getTransactionTypeLabel(type),
  }));
}

/**
 * Get the label for a transaction type
 * @param {string} type - Transaction type key
 * @returns {string} Human-readable label
 */
export function getTransactionTypeLabel(type) {
  return TRANSACTION_TYPE_LABELS[type] || type;
}

/**
 * Get the badge color variant for a transaction type
 * @param {string} type - Transaction type key
 * @returns {string} Badge variant
 */
export function getTransactionTypeColor(type) {
  return TRANSACTION_TYPE_COLORS[type] || 'default';
}

/**
 * Check if a transaction type is a debit (negative amount)
 * @param {string} type - Transaction type key
 * @returns {boolean}
 */
export function isDebitTransaction(type) {
  return TRANSACTION_TYPE_COLORS[type] === 'destructive';
}
