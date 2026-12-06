import { ExtensionGate } from '@/extensions/ExtensionGate';

export default function UserFollowingLayout({ children }) {
  return <ExtensionGate id="social">{children}</ExtensionGate>;
}
