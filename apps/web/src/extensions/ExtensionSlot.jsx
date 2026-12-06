'use client';

import { clientExtensionRegistry } from '@/extensions/client';

/**
 * 通用 UI 扩展插槽
 *
 * 在底座或模块布局的固定位置放置 <ExtensionSlot name="user:card-badges" slotProps={{ user }} />。
 * 当无扩展注册该插槽或对应扩展已停用时，自动返回 null，无需业务代码写条件判断。
 *
 * @param {object} props
 * @param {string} props.name - 插槽名称
 * @param {object} [props.slotProps] - 透传给插槽内各组件的 props
 * @param {React.ReactNode} [props.fallback] - 插槽为空时的回退内容
 */
export function ExtensionSlot({ name, slotProps = {}, fallback = null }) {
  const items = clientExtensionRegistry.getSlotItems(name);
  if (items.length === 0) {
    return fallback;
  }

  return (
    <>
      {items.map(({ key, component: Component }) => (
        <Component key={key} {...slotProps} />
      ))}
    </>
  );
}
