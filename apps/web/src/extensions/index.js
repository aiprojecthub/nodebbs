/**
 * 前端扩展组合根（composition root）
 *
 * 与后端 apps/api/src/extensions/index.js 保持一一对应。
 * Phase 0 先完成清单注册与框架原语；Phase 2 起将各扩展的 Provider / 菜单 / 插槽逐一迁入各自 manifest。
 */
import { createWebExtensionRegistry, defineWebExtension } from '@/extensions/registry';

export const webExtensions = [
  defineWebExtension({
    id: 'ledger',
    name: '账本系统',
  }),
  defineWebExtension({
    id: 'shop',
    name: '积分商城',
    dependencies: ['ledger'],
  }),
  defineWebExtension({
    id: 'badges',
    name: '勋章系统',
    dependencies: ['ledger'],
  }),
  defineWebExtension({
    id: 'rewards',
    name: '激励与打赏',
    dependencies: ['ledger'],
  }),
  defineWebExtension({
    id: 'ads',
    name: '广告系统',
  }),
  defineWebExtension({
    id: 'emojis',
    name: '表情包系统',
  }),
];

export const extensionRegistry = createWebExtensionRegistry(webExtensions);

export function isExtensionEnabled(id) {
  return extensionRegistry.has(id);
}
