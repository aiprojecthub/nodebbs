/**
 * 前端扩展组合根（同构模块：纯配置与导航声明，Server / Client 均可安全导入）
 *
 * 与后端 apps/api/src/extensions/manifest.js 保持一一对应。
 * 停用某扩展只需注释掉 ENABLED_WEB_EXTENSIONS 中对应行：
 * - Provider / 全局小部件自动卸载
 * - 管理后台与个人中心侧边栏菜单自动隐藏
 * - 对应路由页面由 <ExtensionGate> 自动返回 404
 */
import { createWebExtensionRegistry, defineWebExtension } from '@/extensions/registry';
import {
  buildAdminLedgerTxHref,
  buildAdminMembershipOrderHref,
  buildAdminPaymentOrderHref,
  buildAdminShopOrderHref,
} from '@/lib/commerce';

export const ENABLED_WEB_EXTENSIONS = [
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

const ALL_WEB_EXTENSIONS = new Map(
  [
    defineWebExtension({
      id: 'ledger',
      name: '账本系统',
      dashboardNav: [
        {
          group: 'finance',
          href: '/dashboard/ledger',
          icon: 'Coins',
          label: '货币管理',
          permission: 'dashboard.extensions',
          order: 10,
        },
      ],
      contributions: {
        'payment.bizTypes': [
          {
            type: 'ledger_recharge',
            label: '账户充值',
            getAdminOrderHref: (order) =>
              order?.orderNo ? buildAdminLedgerTxHref({ keyword: order.orderNo }) : null,
            getAdminOrderLabel: () => '查看入账流水',
          },
        ],
        'ledger.referenceTypes': [
          {
            type: 'reversal',
            label: '冲正原流水',
            getAdminHref: (refId) => (refId ? buildAdminLedgerTxHref({ keyword: `#${refId}` }) : null),
          },
        ],
        'ledger.transactionTypes': ['admin_grant', 'admin_deduct'],
      },
      profileNav: [
        {
          group: 'rewards-shop',
          href: '/profile/wallet',
          icon: 'Wallet',
          label: '我的钱包',
          requiresWallet: true,
          order: 10,
        },
        ...(ENABLED_WEB_EXTENSIONS.includes('payment')
          ? [
              {
                group: 'rewards-shop',
                href: '/profile/recharge',
                icon: 'CreditCard',
                label: '账户充值',
                requiredCapability: 'recharge',
                order: 15,
              },
            ]
          : []),
      ],
    }),
    defineWebExtension({
      id: 'payment',
      name: '支付系统',
      dashboardNav: [
        {
          group: 'finance',
          href: '/dashboard/payment',
          icon: 'CreditCard',
          label: '支付管理',
          permission: 'dashboard.extensions',
          order: 20,
        },
      ],
      contributions: {
        'ledger.referenceTypes': [
          {
            type: 'payment_order',
            label: '支付订单',
            getAdminHref: (refId) => (refId ? buildAdminPaymentOrderHref({ keyword: refId }) : null),
          },
        ],
        'ledger.transactionTypes': [
          'payment_recharge',
          'payment_recharge_bonus',
          'payment_recharge_refund',
          'payment_recharge_bonus_refund',
        ],
      },
    }),
    defineWebExtension({
      id: 'shop',
      name: '积分商城',
      dependencies: ['ledger'],
      dashboardNav: [
        {
          group: 'commerce',
          href: '/dashboard/shop',
          icon: 'ShoppingCart',
          label: '商城管理',
          permission: 'dashboard.extensions',
          order: 10,
        },
      ],
      contributions: {
        'payment.bizTypes': [
          {
            type: 'shop_order',
            label: '商城直购',
            getAdminOrderHref: (order) =>
              order?.bizOrderNo ? buildAdminShopOrderHref({ keyword: order.bizOrderNo }) : null,
          },
        ],
        'ledger.referenceTypes': [
          {
            type: 'shop_order',
            label: '商城订单',
            getAdminHref: (refId) => (refId ? buildAdminShopOrderHref({ keyword: refId }) : null),
          },
        ],
        'ledger.transactionTypes': [
          'shop_purchase',
          'gift_sent',
          'shop_purchase_reversal',
          'gift_sent_reversal',
        ],
      },
      profileNav: [
        {
          group: 'rewards-shop',
          href: '/profile/shop',
          icon: 'ShoppingCart',
          labelTemplate: '{currencyName}商城',
          label: '积分商城',
          requiresWalletOrPayment: true,
          order: 20,
        },
        {
          group: 'rewards-shop',
          href: '/profile/items',
          icon: 'Package',
          label: '我的道具',
          requiresWalletOrPayment: true,
          order: 30,
        },
      ],
    }),
    defineWebExtension({
      id: 'badges',
      name: '勋章系统',
      dashboardNav: [
        {
          group: 'commerce',
          href: '/dashboard/badges',
          icon: 'Medal',
          label: '勋章管理',
          permission: 'dashboard.extensions',
          order: 30,
        },
      ],
      profileNav: [
        {
          group: 'rewards-shop',
          href: '/profile/badges',
          icon: 'Medal',
          label: '我的勋章',
          order: 40,
        },
      ],
    }),
    defineWebExtension({
      id: 'rewards',
      name: '激励与打赏',
      dependencies: ['ledger'],
      contributions: {
        'ledger.transactionTypes': [
          'check_in',
          'post_topic',
          'post_reply',
          'receive_like',
          'reward_post',
          'receive_reward',
        ],
      },
    }),
    defineWebExtension({
      id: 'ads',
      name: '广告系统',
      dashboardNav: [
        {
          group: 'commerce',
          href: '/dashboard/ads',
          icon: 'Megaphone',
          label: '广告管理',
          permission: 'dashboard.ads',
          order: 40,
        },
      ],
    }),
    defineWebExtension({
      id: 'emojis',
      name: '表情包系统',
      dashboardNav: [
        {
          group: 'assets',
          href: '/dashboard/emojis',
          icon: 'Smile',
          label: '表情管理',
          permission: 'dashboard.emojis',
          order: 30,
        },
      ],
    }),
    defineWebExtension({
      id: 'invitations',
      name: '邀请码系统',
      dashboardNav: [
        {
          group: 'users',
          href: '/dashboard/invitations',
          icon: 'Gift',
          label: '邀请码',
          permission: 'dashboard.invitations',
          order: 30,
        },
      ],
    }),
    defineWebExtension({
      id: 'conversations',
      name: '会话系统',
      profileNav: [
        {
          group: 'messages',
          href: '/messages',
          icon: 'Mail',
          label: '站内信',
          order: 10,
        },
      ],
    }),
    defineWebExtension({
      id: 'social',
      name: '社交系统',
      profileNav: [
        {
          group: 'account',
          href: '/profile/blocked',
          icon: 'ShieldOff',
          label: '拉黑用户',
          order: 20,
        },
      ],
    }),
    defineWebExtension({
      id: 'membership',
      name: '会员系统',
      dashboardNav: [
        {
          group: 'commerce',
          href: '/dashboard/membership',
          icon: 'Crown',
          label: '会员管理',
          permission: 'dashboard.extensions',
          order: 20,
        },
      ],
      contributions: {
        'payment.bizTypes': [
          {
            type: 'membership_order',
            label: '会员直购',
            getAdminOrderHref: (order) =>
              order?.bizOrderNo ? buildAdminMembershipOrderHref({ keyword: order.bizOrderNo }) : null,
          },
        ],
        'ledger.referenceTypes': [
          {
            type: 'membership_order',
            label: '会员订单',
            getAdminHref: (refId) =>
              refId ? buildAdminMembershipOrderHref({ keyword: refId }) : null,
          },
        ],
        'ledger.transactionTypes': ['membership_purchase', 'membership_purchase_reversal'],
      },
      profileNav: [
        {
          group: 'rewards-shop',
          href: '/profile/membership',
          icon: 'Crown',
          label: '会员中心',
          requiredCapability: 'membership',
          order: 5,
        },
      ],
    }),
  ].map((ext) => [ext.id, ext])
);

export const webExtensions = ENABLED_WEB_EXTENSIONS.map((id) => {
  const ext = ALL_WEB_EXTENSIONS.get(id);
  if (!ext) {
    throw new Error(`[web-extensions] ENABLED_WEB_EXTENSIONS 中包含未知扩展: ${id}`);
  }
  return ext;
});

export const extensionRegistry = createWebExtensionRegistry(webExtensions);

export function isExtensionEnabled(id) {
  return extensionRegistry.has(id);
}
