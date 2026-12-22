/**
 * 后端启用扩展清单（纯数据模块，无任何运行时/DB/env 副作用）
 *
 * 供服务器启动（extensions/index.js）与初始化脚本（scripts/init/index.js）共同读取，
 * 确保扩展启停的唯一事实来源（Single Source of Truth）。
 *
 * 停用某扩展只需注释掉对应行；若其他启用扩展依赖它，启动时会自动报错提示。
 */
export const ENABLED_EXTENSIONS = [
  'ledger',
  'payment',
  'shop',
  'badges',
  'rewards',
  'ads',
  'emojis',
  'invitations',
  'conversations',
  'social',
  'membership',
];
