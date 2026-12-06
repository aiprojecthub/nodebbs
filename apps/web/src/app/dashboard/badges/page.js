import { ExtensionGate } from '@/extensions/ExtensionGate';
import AdminBadgesPage from '@/extensions/badges/pages/admin/AdminBadgesPage';

export default function DashboardBadgesPage() {
  return (
    <ExtensionGate id="badges">
      <AdminBadgesPage />
    </ExtensionGate>
  );
}
