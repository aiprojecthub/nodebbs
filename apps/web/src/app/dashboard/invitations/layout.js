import { ExtensionGate } from '@/extensions/ExtensionGate';

export default function DashboardInvitationsLayout({ children }) {
  return <ExtensionGate id="invitations">{children}</ExtensionGate>;
}
