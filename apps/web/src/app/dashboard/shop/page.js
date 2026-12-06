import { ExtensionGate } from '@/extensions/ExtensionGate';
import AdminShopPage from '@/extensions/shop/pages/admin/AdminShopPage';

export default function DashboardShopPage() {
  return (
    <ExtensionGate id="shop">
      <AdminShopPage />
    </ExtensionGate>
  );
}
