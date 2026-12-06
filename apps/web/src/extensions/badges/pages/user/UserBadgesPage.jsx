'use client';

import React, { useState, useEffect } from 'react';
import { Medal } from 'lucide-react';
import { useSearchParams, useRouter } from 'next/navigation';
import BadgesList from '@/extensions/badges/components/BadgesList';
import { useAuth } from '@/contexts/AuthContext';
import { BadgeUnlockDialog } from '@/extensions/shop/components/user/BadgeUnlockDialog';

export default function UserBadgesPage() {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const router = useRouter();

  const [unlockDialogOpen, setUnlockDialogOpen] = useState(false);
  const [unlockBadgeItem, setUnlockBadgeItem] = useState(null);

  useEffect(() => {
    const unlockBadgeId = searchParams.get('unlockBadgeId');
    const unlockBadgeName = searchParams.get('unlockBadgeName');
    const unlockBadgeIcon = searchParams.get('unlockBadgeIcon');

    if (unlockBadgeId && unlockBadgeName && unlockBadgeIcon) {
      setUnlockBadgeItem({
        id: unlockBadgeId,
        name: unlockBadgeName,
        imageUrl: unlockBadgeIcon,
        description: '恭喜你获得这枚新勋章！',
      });
      setUnlockDialogOpen(true);

      // 清除 URL 参数，避免刷新再次触发
      const newUrl = new URL(window.location.href);
      newUrl.searchParams.delete('unlockBadgeId');
      newUrl.searchParams.delete('unlockBadgeName');
      newUrl.searchParams.delete('unlockBadgeIcon');
      router.replace(newUrl.pathname + newUrl.search);
    }
  }, [searchParams, router]);

  return (
    <>
      <div className="flex flex-col space-y-8">
        <div className="relative overflow-hidden rounded-2xl bg-muted/30 border border-border/50 p-6">
          <div className="relative z-10 flex flex-col md:flex-row items-center md:items-start text-center md:text-left justify-between gap-6">
            <div className="space-y-2 max-w-2xl">
              <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-foreground flex items-center justify-center md:justify-start gap-3">
                <span className="p-2 rounded-lg bg-primary/10 text-primary">
                  <Medal className="h-5 w-5" />
                </span>
                我的勋章
              </h1>
              <p className="text-muted-foreground text-sm md:text-base max-w-lg">
                收集独特勋章，展示您的专属成就与社区特权。
              </p>
            </div>
          </div>
        </div>

        <div className="w-full">
          <BadgesList userId={user?.id} />
        </div>
      </div>

      <BadgeUnlockDialog
        open={unlockDialogOpen}
        onOpenChange={setUnlockDialogOpen}
        badgeItem={unlockBadgeItem}
      />
    </>
  );
}
