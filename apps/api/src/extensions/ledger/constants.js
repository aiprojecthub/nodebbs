/**
 * 账本扩展常量定义
 */

// 默认货币代码
export const DEFAULT_CURRENCY_CODE = 'credits';

// 货币属性分层（用于区分免费赠金/积分、充值虚拟币与法币余额）
export const CURRENCY_KINDS = {
  VIRTUAL_POINTS: 'virtual_points',
  PAID_COIN: 'paid_coin',
  FIAT_BALANCE: 'fiat_balance',
};

export const VALID_CURRENCY_KINDS = Object.values(CURRENCY_KINDS);

// 流水资金方向
export const TRANSACTION_DIRECTIONS = {
  CREDIT: 'credit',
  DEBIT: 'debit',
  HOLD: 'hold',
  RELEASE: 'release',
  CAPTURE: 'capture',
};
