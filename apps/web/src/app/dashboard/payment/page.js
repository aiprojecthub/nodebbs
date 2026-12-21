import { Suspense } from 'react';
import { ExtensionGate } from '@/extensions/ExtensionGate';
import AdminPaymentPage from '@/extensions/payment/pages/admin/AdminPaymentPage';

export default function DashboardPaymentPage() {
  return (
    <ExtensionGate id="payment">
      <Suspense fallback={null}>
        <AdminPaymentPage />
      </Suspense>
    </ExtensionGate>
  );
}
