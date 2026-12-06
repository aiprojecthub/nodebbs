'use client';

import { clientExtensionRegistry } from '@/extensions/client';

/**
 * 统一包裹所有已启用扩展声明的 Provider，并挂载全局小部件（globalWidgets）。
 * 按拓扑顺序从外到内嵌套，确保依赖方 Provider 处于被依赖方内部（如 shop 在 ledger 内部）。
 *
 * @param {object} props
 * @param {Record<string, any>} [props.initialData] - 按扩展 id 归集的 SSR 初始数据
 * @param {React.ReactNode} props.children
 */
export function ExtensionProviders({ initialData = {}, children }) {
  const list = clientExtensionRegistry.list;

  // 收集所有全局挂载小部件
  const widgets = [];
  for (const ext of list) {
    for (let i = 0; i < (ext.globalWidgets || []).length; i += 1) {
      const Widget = ext.globalWidgets[i];
      widgets.push(
        <Widget key={`${ext.id}:widget:${i}`} initialData={initialData[ext.id]} />
      );
    }
  }

  let content = (
    <>
      {children}
      {widgets}
    </>
  );

  // 从后向前包裹，保证拓扑序靠前的扩展（如 ledger）位于最外层
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const ext = list[i];
    const providers = ext.providers || [];
    for (let j = providers.length - 1; j >= 0; j -= 1) {
      const Provider = providers[j];
      content = <Provider initialData={initialData[ext.id]}>{content}</Provider>;
    }
  }

  return content;
}
