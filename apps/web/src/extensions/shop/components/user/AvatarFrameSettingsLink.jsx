'use client';

import { Sparkles } from 'lucide-react';
import Link from '@/components/common/Link';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';

/**
 * 挂载在个人设置头像区域（ExtensionSlot: profile.avatar.actions）的头像框快捷入口
 */
export function AvatarFrameSettingsLink() {
  const { user } = useAuth();
  const activeFrameName = user?.avatarFrame?.itemName || null;

  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <Link href="/profile/items?type=avatar_frame">
        <Button type="button" variant="outline" size="sm" className="h-7 text-xs gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-primary" />
          {activeFrameName ? `更换头像框（当前：${activeFrameName}）` : '佩戴头像框'}
        </Button>
      </Link>
    </div>
  );
}
