import { ExtensionGate } from '@/extensions/ExtensionGate';
import AdminAdsPage from '@/extensions/ads/pages/admin/AdminAdsPage';

export default function DashboardAdsPage() {
  return (
    <ExtensionGate id="ads">
      <AdminAdsPage />
    </ExtensionGate>
  );
}
