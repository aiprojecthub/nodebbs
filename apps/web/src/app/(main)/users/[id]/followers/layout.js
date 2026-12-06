import { ExtensionGate } from '@/extensions/ExtensionGate';

export default function UserFollowersLayout({ children }) {
  return <ExtensionGate id="social">{children}</ExtensionGate>;
}
