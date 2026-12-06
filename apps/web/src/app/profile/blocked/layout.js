import { ExtensionGate } from '@/extensions/ExtensionGate';

export default function ProfileBlockedLayout({ children }) {
  return <ExtensionGate id="social">{children}</ExtensionGate>;
}
