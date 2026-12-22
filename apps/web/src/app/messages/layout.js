import { ExtensionGate } from '@/extensions/ExtensionGate';
import RequireAuth from '@/components/auth/RequireAuth';
import { MessagesLayoutShell } from '@/extensions/conversations/components/workbench/MessagesLayoutShell';

export const metadata = {
  title: '站内信',
  description: '实时收发和管理你的站内信会话',
  robots: {
    index: false,
    follow: false,
  },
};

export default function MessagesLayout({ children }) {
  return (
    <ExtensionGate id="conversations">
      <RequireAuth>
        <MessagesLayoutShell>{children}</MessagesLayoutShell>
      </RequireAuth>
    </ExtensionGate>
  );
}
