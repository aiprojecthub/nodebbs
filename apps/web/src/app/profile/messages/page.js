import { redirect } from 'next/navigation';

/**
 * 兼容 v3.0 旧站内信入口 `/profile/messages`，永久重定向到 `/messages`
 */
export default function LegacyProfileMessagesPage() {
  redirect('/messages');
}
