import { ExtensionGate } from '@/extensions/ExtensionGate';
import UserBadgesPage from '@/extensions/badges/pages/user/UserBadgesPage';

export default function ProfileBadgesPage() {
  return (
    <ExtensionGate id="badges">
      <UserBadgesPage />
    </ExtensionGate>
  );
}
