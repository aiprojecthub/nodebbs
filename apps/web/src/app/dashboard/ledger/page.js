import { Suspense } from 'react';
import { ExtensionGate } from '@/extensions/ExtensionGate';
import LedgerAdminPage from '@/extensions/ledger/pages/admin/LedgerAdminPage';

export default function DashboardLedgerPage() {
  return (
    <ExtensionGate id="ledger">
      <Suspense fallback={null}>
        <LedgerAdminPage />
      </Suspense>
    </ExtensionGate>
  );
}
