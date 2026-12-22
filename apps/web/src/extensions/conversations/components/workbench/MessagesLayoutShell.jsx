'use client';

import { useParams } from 'next/navigation';
import { MessagesWorkbench } from './MessagesWorkbench';

/**
 * 挂载在 /messages/layout.js 内的常驻壳组件：
 * - 在 /messages 与 /messages/[conversationId] 间切换时保持 MessagesWorkbench 永不卸载，
 *   彻底消除左侧会话列表重绘、重载与弹窗关闭时的整页闪动；
 * - 若 URL 参数非合法正整数，则交回 {children} 正常展示 Next.js 404 页面。
 */
export function MessagesLayoutShell({ children }) {
  const params = useParams();
  const rawId = params?.conversationId;

  if (rawId !== undefined) {
    const parsed = Number(rawId);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      return <>{children}</>;
    }
    return <MessagesWorkbench activeConversationId={parsed} />;
  }

  return <MessagesWorkbench activeConversationId={null} />;
}
