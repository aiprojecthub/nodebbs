import { ExtensionGate } from '@/extensions/ExtensionGate';
import UserMembershipPage from '@/extensions/membership/pages/user/UserMembershipPage';

export default function ProfileMembershipPage() {
  return (
    <ExtensionGate id="membership">
      <UserMembershipPage />
    </ExtensionGate>
  );
}
