'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Flag } from 'lucide-react';
import ReportDialog from '@/components/common/ReportDialog';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from 'sonner';

export default function ReportUserButton({ userId, username, variant = 'outline', size, className }) {
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const { isAuthenticated, user, openLoginDialog, isBanned } = useAuth();

  const handleClick = () => {
    if (!isAuthenticated) {
      openLoginDialog();
      return;
    }

    if (isBanned) {
      toast.error('账号已被封禁，无法举报');
      return;
    }

    // 不能举报自己
    if (user && user.id === userId) {
      toast.error('不能举报自己');
      return;
    }

    setReportDialogOpen(true);
  };

  // 如果是自己，不显示按钮（不能举报自己）
  if (user && user.id === userId) {
    return null;
  }

  return (
    <>
      <Button
        variant={variant}
        size={size}
        className={className}
        onClick={handleClick}
        disabled={isBanned}
        title={isBanned ? '账号已被封禁，无法举报' : undefined}
      >
        <Flag className='h-4 w-4' />
        举报用户
      </Button>

      <ReportDialog
        open={reportDialogOpen}
        onOpenChange={setReportDialogOpen}
        reportType='user'
        targetId={userId}
        targetTitle={username}
      />
    </>
  );
}
