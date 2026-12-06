import { ExtensionGate } from '@/extensions/ExtensionGate';
import LedgerAdminPage from '@/extensions/ledger/pages/admin/LedgerAdminPage';

export default function DashboardLedgerPage() {
  return (
    <ExtensionGate id="ledger">
      <LedgerAdminPage />
    </ExtensionGate>
  );
}
