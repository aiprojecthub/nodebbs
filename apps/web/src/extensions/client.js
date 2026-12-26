'use client';

/**
 * 前端扩展客户端运行时绑定（仅限 Client Components 导入）
 *
 * 将各扩展的 Provider / 全局小部件 / UI 插槽绑定到 extensionRegistry 的拓扑序上，
 * 使 RootLayout 无需硬编码嵌套多个扩展 Provider。
 */
import { useMemo } from 'react';
import { extensionRegistry } from '@/extensions';
import { LedgerProvider, useLedger } from '@/extensions/ledger/contexts/LedgerContext';
import { ledgerApi } from '@/extensions/ledger/api';
import { DEFAULT_CURRENCY_CODE } from '@/extensions/ledger/constants';
import {
  formatCurrencyAmount,
  parseCurrencyInput,
  toEditableCurrencyValue,
} from '@/extensions/ledger/utils/formatters';
import { AdsProvider } from '@/extensions/ads/components';
import { EmojiProvider } from '@/components/common/Emoji/EmojiProvider';
import AutoCheckIn from '@/extensions/rewards/components/AutoCheckIn';
import { paymentApi } from '@/extensions/payment/api';
import { badgesApi } from '@/extensions/badges/api';
import { BadgeUnlockDialog } from '@/extensions/badges/components/BadgeUnlockDialog';
import { UserBadgesSlot } from '@/extensions/badges/components/UserBadgesSlot';
import { AvatarFrameSettingsLink } from '@/extensions/shop/components/user/AvatarFrameSettingsLink';
import { HeaderShopMenuItem } from '@/extensions/shop/components/user/HeaderShopMenuItem';
import {
  HeaderMembershipSubtitle,
  HeaderMembershipMenuItem,
} from '@/extensions/membership/components/HeaderMembershipSlots';
import {
  MembershipProvider,
  useMembership,
} from '@/extensions/membership/contexts/MembershipContext';
import { Mail } from 'lucide-react';
import {
  HeaderConversationsMenuItem,
  HeaderConversationsAvatarDot,
} from '@/extensions/conversations/components/HeaderConversationsSlots';
import { ConversationsProvider } from '@/extensions/conversations/contexts/ConversationsContext';
import { ProfileSendMessageSlot } from '@/extensions/conversations/components/ProfileSendMessageSlot';
import { PrivacyConversationSection } from '@/extensions/conversations/components/PrivacyConversationSection';
import { ConversationsSettingsPanel } from '@/extensions/conversations/components/admin/ConversationsSettingsPanel';
import {
  ConversationReportPreview,
  ConversationReportDetail,
} from '@/extensions/conversations/components/admin/ConversationReportRenderers';
import { PaymentCheckoutDialog } from '@/extensions/payment/components/user/PaymentCheckoutDialog';
import { PaymentProvider, usePayment } from '@/extensions/payment/contexts/PaymentContext';
import {
  PAYMENT_ORDER_STATUS_META,
  PAYMENT_PROVIDER_LABELS,
  formatFen,
  pickDefaultScene,
} from '@/extensions/payment/utils/constants';

function LedgerExtensionProvider({ initialData, children }) {
  return (
    <LedgerProvider activeCurrencies={initialData?.activeCurrencies || []}>
      {children}
    </LedgerProvider>
  );
}

function AdsExtensionProvider({ children }) {
  return <AdsProvider>{children}</AdsProvider>;
}

function EmojiExtensionProvider({ children }) {
  return <EmojiProvider>{children}</EmojiProvider>;
}

function PaymentExtensionProvider({ initialData, children }) {
  return (
    <PaymentProvider providers={initialData?.providers || []}>
      {children}
    </PaymentProvider>
  );
}

function ConversationsExtensionProvider({ children }) {
  return <ConversationsProvider>{children}</ConversationsProvider>;
}

function MembershipExtensionProvider({ initialData, children }) {
  return (
    <MembershipProvider hasPurchasablePlans={Boolean(initialData?.hasPurchasablePlans)}>
      {children}
    </MembershipProvider>
  );
}

const CLIENT_BINDINGS = {
  ledger: {
    providers: [LedgerExtensionProvider],
    service: {
      api: ledgerApi,
      DEFAULT_CURRENCY_CODE,
      formatCurrencyAmount,
      parseCurrencyInput,
      toEditableCurrencyValue,
    },
  },
  ads: {
    providers: [AdsExtensionProvider],
  },
  emojis: {
    providers: [EmojiExtensionProvider],
  },
  rewards: {
    globalWidgets: [AutoCheckIn],
  },
  shop: {
    slots: {
      'profile.avatar.actions': [
        { key: 'avatar-frame-link', order: 10, component: AvatarFrameSettingsLink },
      ],
      'header.userMenu.items': [
        { key: 'shop-entry', order: 10, component: HeaderShopMenuItem },
      ],
    },
  },
  badges: {
    service: {
      api: badgesApi,
      UnlockDialog: BadgeUnlockDialog,
    },
    slots: {
      'user.badges': [
        { key: 'user-badges-list', order: 10, component: UserBadgesSlot },
      ],
    },
  },
  conversations: {
    providers: [ConversationsExtensionProvider],
    viewportLockedPaths: ['/messages'],
    reportTargets: [
      {
        type: 'message',
        label: '站内信消息',
        badgeVariant: 'destructive',
        preview: ConversationReportPreview,
        detail: ConversationReportDetail,
      },
      {
        type: 'conversation',
        label: '站内信会话',
        badgeVariant: 'destructive',
        preview: ConversationReportPreview,
        detail: ConversationReportDetail,
      },
    ],
    settingsTabs: [
      {
        id: 'conversations',
        group: '扩展配置',
        label: '站内信',
        description: '站内信发送开关、消息限制、防骚扰配额与同步敏感词拦截',
        icon: Mail,
        order: 10,
        component: ConversationsSettingsPanel,
      },
    ],
    slots: {
      'header.userMenu.top': [
        { key: 'conversations-menu-item', order: 10, component: HeaderConversationsMenuItem },
      ],
      'header.userAvatar.indicator': [
        { key: 'conversations-avatar-dot', order: 10, component: HeaderConversationsAvatarDot },
      ],
      'user.profile.actions': [
        { key: 'send-message', order: 10, component: ProfileSendMessageSlot },
      ],
      'profile.privacy.sections': [
        { key: 'conversation-privacy', order: 10, component: PrivacyConversationSection },
      ],
    },
  },
  membership: {
    providers: [MembershipExtensionProvider],
    slots: {
      'header.userMenu.subtitle': [
        { key: 'membership-subtitle', order: 10, component: HeaderMembershipSubtitle },
      ],
      'header.userMenu.items': [
        { key: 'membership-center', order: 20, component: HeaderMembershipMenuItem },
      ],
    },
  },
  payment: {
    providers: [PaymentExtensionProvider],
    service: {
      api: paymentApi,
      usePayment,
      CheckoutDialog: PaymentCheckoutDialog,
      pickDefaultScene,
      formatFen,
      PAYMENT_ORDER_STATUS_META,
      PAYMENT_PROVIDER_LABELS,
    },
  },
};

const clientExtensions = extensionRegistry.list.map((ext) => ({
  ...ext,
  ...(CLIENT_BINDINGS[ext.id] || {}),
}));

const clientExtensionMap = new Map(clientExtensions.map((ext) => [ext.id, ext]));

export const clientExtensionRegistry = {
  list: clientExtensions,
  has: (id) => extensionRegistry.has(id),
  getService: (id) => (extensionRegistry.has(id) ? clientExtensionMap.get(id)?.service || null : null),
  getSlotItems(slotName) {
    const items = [];
    for (const ext of clientExtensions) {
      const list = ext.slots?.[slotName];
      if (!Array.isArray(list)) continue;
      for (let i = 0; i < list.length; i += 1) {
        const entry = list[i];
        if (!entry?.component) continue;
        items.push({
          key: `${ext.id}:${slotName}:${entry.key || i}`,
          order: entry.order ?? 100,
          component: entry.component,
        });
      }
    }
    items.sort((a, b) => a.order - b.order);
    return items;
  },
  getSettingsTabs() {
    const tabs = [];
    for (const ext of clientExtensions) {
      const list = ext.settingsTabs;
      if (!Array.isArray(list)) continue;
      for (const tab of list) {
        if (!tab?.id || !tab?.component) continue;
        tabs.push({
          group: '扩展配置',
          order: 100,
          ...tab,
          extensionId: ext.id,
        });
      }
    }
    tabs.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
    return tabs;
  },
  getReportTargets() {
    const targets = [];
    for (const ext of clientExtensions) {
      if (!Array.isArray(ext.reportTargets)) continue;
      for (const target of ext.reportTargets) {
        if (target?.type) targets.push(target);
      }
    }
    return targets;
  },
  getReportTarget(type) {
    if (!type) return null;
    for (const ext of clientExtensions) {
      if (!Array.isArray(ext.reportTargets)) continue;
      const found = ext.reportTargets.find((t) => t?.type === type);
      if (found) return found;
    }
    return null;
  },
  isViewportLockedPath(pathname) {
    if (!pathname) return false;
    for (const ext of clientExtensions) {
      if (!Array.isArray(ext.viewportLockedPaths)) continue;
      for (const prefix of ext.viewportLockedPaths) {
        if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
          return true;
        }
      }
    }
    return false;
  },
};

/**
 * 组合根提供的客户端扩展运行时导航能力（供个人中心侧边栏等通用布局消费，避免布局反向 import 具体扩展）
 */
export function useExtensionCapabilities(user) {
  const { hasPurchasablePlans } = useMembership();

  return useMemo(
    () => ({
      membership: hasPurchasablePlans || Boolean(user?.membership),
    }),
    [hasPurchasablePlans, user?.membership],
  );
}

/**
 * 组合根提供的可选扩展安全 Hooks（对应扩展未启用时自动返回安全降级默认值，供跨扩展解耦消费）
 */
export function useOptionalPayment() {
  return usePayment();
}

export function useOptionalLedger() {
  return useLedger();
}

export function useOptionalDefaultCurrencyName(fallback = '积分') {
  const { defaultCurrency } = useLedger();
  return defaultCurrency?.name || fallback;
}
