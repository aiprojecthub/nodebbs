import { ExtensionGate } from '@/extensions/ExtensionGate';
import UserWalletPage from '@/extensions/ledger/pages/user/UserWalletPage';

export default function ProfileRewardsPage() {
  return (
    <ExtensionGate id="ledger">
      <UserWalletPage />
    </ExtensionGate>
  );
}
