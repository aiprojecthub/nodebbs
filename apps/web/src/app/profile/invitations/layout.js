import { ExtensionGate } from '@/extensions/ExtensionGate';

export default function ProfileInvitationsLayout({ children }) {
  return <ExtensionGate id="invitations">{children}</ExtensionGate>;
}
