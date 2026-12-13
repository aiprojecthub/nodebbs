import { ExtensionGate } from '@/extensions/ExtensionGate';
import UserRechargePage from '@/extensions/payment/pages/user/UserRechargePage';

export default function ProfileRechargePage() {
  return (
    <ExtensionGate id="payment">
      <UserRechargePage />
    </ExtensionGate>
  );
}
