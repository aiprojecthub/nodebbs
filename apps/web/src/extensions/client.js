'use client';

/**
 * 前端扩展客户端运行时绑定（仅限 Client Components 导入）
 *
 * 将各扩展的 Provider / 全局小部件 / UI 插槽绑定到 extensionRegistry 的拓扑序上，
 * 使 RootLayout 无需硬编码嵌套多个扩展 Provider。
 */
import { extensionRegistry } from '@/extensions';
import { LedgerProvider } from '@/extensions/ledger/contexts/LedgerContext';
import { AdsProvider } from '@/extensions/ads/components';
import { EmojiProvider } from '@/components/common/Emoji/EmojiProvider';
import AutoCheckIn from '@/extensions/rewards/components/AutoCheckIn';
import { ChineseNewYear } from '@/components/effects/ChineseNewYear';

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

const CLIENT_BINDINGS = {
  ledger: {
    providers: [LedgerExtensionProvider],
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
  effects: {
    globalWidgets: [ChineseNewYear],
  },
  shop: {},
  badges: {},
};

const clientExtensions = extensionRegistry.list.map((ext) => ({
  ...ext,
  ...(CLIENT_BINDINGS[ext.id] || {}),
}));

export const clientExtensionRegistry = {
  list: clientExtensions,
  has: (id) => extensionRegistry.has(id),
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
