import { ExtensionGate } from '@/extensions/ExtensionGate';

export default function ProfileMessagesLayout({ children }) {
  return <ExtensionGate id="social">{children}</ExtensionGate>;
}
