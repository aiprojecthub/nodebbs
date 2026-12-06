import { ExtensionGate } from '@/extensions/ExtensionGate';
import UserWalletPage from '@/extensions/ledger/pages/user/UserWalletPage';

export default function ProfileWalletPage() {
  return (
    <ExtensionGate id="ledger">
      <UserWalletPage />
    </ExtensionGate>
  );
}
