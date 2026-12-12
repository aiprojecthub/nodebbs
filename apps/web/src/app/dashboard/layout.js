import DashboardShell from '@/components/layout/DashboardShell';
import RequireAdmin from '@/components/auth/RequireAdmin';
import { getApiInfo } from '@/lib/server/layout';

export const metadata = {
  title: '管理后台',
  robots: {
    index: false,
    follow: false,
  },
};

export default async function AdminLayout({ children }) {
  const apiInfo = await getApiInfo().catch(() => null);

  return (
    <RequireAdmin>
      <DashboardShell version={apiInfo?.version}>{children}</DashboardShell>
    </RequireAdmin>
  );
}
