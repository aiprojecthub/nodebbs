import { Suspense } from 'react';
import { ExtensionGate } from '@/extensions/ExtensionGate';
import AdminMembershipPage from '@/extensions/membership/pages/admin/AdminMembershipPage';

export default function DashboardMembershipPage() {
  return (
    <ExtensionGate id="membership">
      <Suspense fallback={null}>
        <AdminMembershipPage />
      </Suspense>
    </ExtensionGate>
  );
}
