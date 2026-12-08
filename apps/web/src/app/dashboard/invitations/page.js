'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/common/PageHeader';
import { InvitationList } from './components/InvitationList';

export default function AdminInvitationsPage() {
  const [showGenerateDialog, setShowGenerateDialog] = useState(false);

  return (
    <div className="space-y-6">
      <PageHeader
        title="邀请码管理"
        description="由管理员统一生成和管理平台邀请码"
        actions={
          <Button onClick={() => setShowGenerateDialog(true)}>
            <Plus className="h-4 w-4" />
            生成邀请码
          </Button>
        }
      />

      <InvitationList
        generateDialogOpen={showGenerateDialog}
        onGenerateDialogOpenChange={setShowGenerateDialog}
      />
    </div>
  );
}
