/**
 * 后端扩展组合根（composition root）
 *
 * 启停开关统一由 ./manifest.js 的 ENABLED_EXTENSIONS 控制，
 * 与 scripts/init/index.js 共享同一份启用清单。
 */
import { defineExtension } from './loader.js';
import { ENABLED_EXTENSIONS } from './manifest.js';
import ledgerPlugin from './ledger/index.js';
import paymentPlugin from './payment/index.js';
import shopPlugin from './shop/index.js';
import badgesPlugin from './badges/index.js';
import rewardsPlugin from './rewards/index.js';
import adsPlugin from './ads/index.js';
import emojisPlugin from './emojis/index.js';
import invitationsPlugin from './invitations/index.js';
import conversationsPlugin from './conversations/index.js';
import socialPlugin from './social/index.js';
import membershipPlugin from './membership/index.js';

const ALL_EXTENSIONS = new Map(
  [
    defineExtension({
      id: 'ledger',
      name: '账本系统',
      plugin: ledgerPlugin,
    }),
    defineExtension({
      id: 'payment',
      name: '支付系统',
      plugin: paymentPlugin,
    }),
    defineExtension({
      id: 'shop',
      name: '积分商城',
      dependencies: ['ledger'],
      staticDirs: ['items', 'frames'],
      uploadCategories: [
        { name: 'items', label: '商品', visibility: 'public', ipxEnabled: true, badgeColor: 'purple', legacyDirs: ['item'] },
        { name: 'frames', label: '头像框', visibility: 'public', ipxEnabled: true, badgeColor: 'pink', legacyDirs: ['frame'] },
      ],
      plugin: shopPlugin,
    }),
    defineExtension({
      id: 'badges',
      name: '勋章系统',
      staticDirs: ['badges'],
      uploadCategories: [
        { name: 'badges', label: '勋章', visibility: 'public', ipxEnabled: true, badgeColor: 'yellow', legacyDirs: ['badge'] },
      ],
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
      uploadCategories: [
        { name: 'emojis', label: '表情', visibility: 'public', ipxEnabled: true, badgeColor: 'orange' },
      ],
      plugin: emojisPlugin,
    }),
    defineExtension({
      id: 'invitations',
      name: '邀请码系统',
      plugin: invitationsPlugin,
    }),
    defineExtension({
      id: 'conversations',
      name: '会话系统',
      plugin: conversationsPlugin,
    }),
    defineExtension({
      id: 'social',
      name: '社交系统',
      plugin: socialPlugin,
    }),
    defineExtension({
      id: 'membership',
      name: '会员系统',
      plugin: membershipPlugin,
    }),
  ].map((ext) => [ext.id, ext])
);

export const extensions = ENABLED_EXTENSIONS.map((id) => {
  const ext = ALL_EXTENSIONS.get(id);
  if (!ext) {
    throw new Error(`[extensions] ENABLED_EXTENSIONS 中包含未知扩展: ${id}`);
  }
  return ext;
});
