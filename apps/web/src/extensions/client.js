'use client';

/**
 * 前端扩展客户端运行时绑定（仅限 Client Components 导入）
 *
 * 将各扩展的 Provider / 全局小部件 / UI 插槽绑定到 extensionRegistry 的拓扑序上，
 * 使 RootLayout 无需硬编码嵌套多个扩展 Provider。
 */
import { extensionRegistry } from '@/extensions';
import { LedgerProvider } from '@/extensions/ledger/contexts/LedgerContext';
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
import { AvatarFrameSettingsLink } from '@/extensions/shop/components/user/AvatarFrameSettingsLink';
import {
  HeaderMembershipSubtitle,
  HeaderMembershipMenuItem,
} from '@/extensions/membership/components/HeaderMembershipSlots';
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
    },
  },
  badges: {
    service: {
      api: badgesApi,
    },
  },
  membership: {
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
};
