'use client';

import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { isExtensionEnabled } from '@/extensions';
import { conversationApi } from '@/lib/api';

/**
 * 兼容 v3.0 旧站内信路由 `/profile/messages/[userId]`
 * - 若已登录且双方存在既有 1v1 会话，自动定位到 `/messages/[conversationId]`
 * - 否则平滑回退到 `/messages`
 */
export default function LegacyProfileMessagesUserPage() {
  const params = useParams();
  const router = useRouter();
  const { isAuthenticated, loading } = useAuth();

  useEffect(() => {
    if (!isExtensionEnabled('conversations')) {
      router.replace('/');
      return;
    }
    if (loading) return;
    if (!isAuthenticated) {
      router.replace('/messages');
      return;
    }

    const recipientId = Number(params?.userId);
    if (!Number.isInteger(recipientId) || recipientId <= 0) {
      router.replace('/messages');
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await conversationApi.findDirect(recipientId);
        if (cancelled) return;
        const convId = res?.conversation?.id;
        router.replace(convId ? `/messages/${convId}` : '/messages');
      } catch {
        if (!cancelled) {
          router.replace('/messages');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [params?.userId, isAuthenticated, loading, router]);

  return (
    <div className="flex min-h-[40vh] items-center justify-center text-sm text-muted-foreground gap-2">
      <Loader2 className="h-4 w-4 animate-spin" />
      <span>正在前往站内信...</span>
    </div>
  );
}
