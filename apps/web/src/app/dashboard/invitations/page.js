'use client';

import { PageHeader } from '@/components/common/PageHeader';
import { InvitationList } from './components/InvitationList';

export default function AdminInvitationsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="邀请码管理"
        description="由管理员统一生成和管理平台邀请码"
      />

      <InvitationList />
    </div>
  );
}
