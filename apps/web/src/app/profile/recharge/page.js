import { ExtensionGate } from '@/extensions/ExtensionGate';
import UserRechargePage from '@/extensions/ledger/pages/user/UserRechargePage';

export default function ProfileRechargePage() {
  return (
    <ExtensionGate id="ledger">
      <ExtensionGate id="payment">
        <UserRechargePage />
      </ExtensionGate>
    </ExtensionGate>
  );
}
