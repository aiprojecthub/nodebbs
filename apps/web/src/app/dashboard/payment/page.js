import { ExtensionGate } from '@/extensions/ExtensionGate';
import AdminPaymentPage from '@/extensions/payment/pages/admin/AdminPaymentPage';

export default function DashboardPaymentPage() {
  return (
    <ExtensionGate id="payment">
      <AdminPaymentPage />
    </ExtensionGate>
  );
}
