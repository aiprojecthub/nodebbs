import { notFound } from 'next/navigation';

/**
 * 仅做服务端参数校验；实际聊天工作台由父级 layout.js 的 MessagesLayoutShell 常驻渲染。
 */
export default async function MessageConversationPage({ params }) {
  const { conversationId: rawId } = await params;
  const conversationId = Number(rawId);

  if (!Number.isInteger(conversationId) || conversationId <= 0) {
    notFound();
  }

  return null;
}
