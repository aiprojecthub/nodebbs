/**
 * 后端扩展组合根（composition root）
 *
 * 决策：静态显式启停（与 modules/index.js 一致，不使用 AutoLoad 盲加载）。
 * 如需在新项目中停用某扩展，直接从此数组注释即可；启动时会自动校验 dependencies。
 */
import { defineExtension } from './loader.js';
import ledgerPlugin from './ledger/index.js';
import shopPlugin from './shop/index.js';
import badgesPlugin from './badges/index.js';
import rewardsPlugin from './rewards/index.js';
import adsPlugin from './ads/index.js';
import emojisPlugin from './emojis/index.js';

export const extensions = [
  defineExtension({
    id: 'ledger',
    name: '账本系统',
    plugin: ledgerPlugin,
  }),
  defineExtension({
    id: 'shop',
    name: '积分商城',
    dependencies: ['ledger'],
    staticDirs: ['items', 'frames'],
    plugin: shopPlugin,
  }),
  defineExtension({
    id: 'badges',
    name: '勋章系统',
    dependencies: ['ledger'],
    staticDirs: ['badges'],
    plugin: badgesPlugin,
  }),
  defineExtension({
    id: 'rewards',
    name: '激励与打赏',
    dependencies: ['ledger'],
    plugin: rewardsPlugin,
  }),
  defineExtension({
    id: 'ads',
    name: '广告系统',
    plugin: adsPlugin,
  }),
  defineExtension({
    id: 'emojis',
    name: '表情包系统',
    staticDirs: ['emojis'],
    plugin: emojisPlugin,
  }),
];
