'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTopicContext } from '@/modules/forum/contexts/TopicContext';
import { useAuth } from '@/contexts/AuthContext';
import { getApiBaseUrl } from '@/lib/api-url';

/**
 * 话题实时 SSE 订阅组件
 * 监听 /api/topics/:id/stream：有他人发新回复时展示非侵入式「有 N 条新回复，点击加载」条；
 * 收到最佳答案变更时实时刷新话题状态。
 */
export default function TopicLiveBanner({
  currentPage = 1,
  totalPosts = 0,
  totalPages = 1,
  limit = 20,
}) {
  const router = useRouter();
  const { topic, refreshTopic } = useTopicContext();
  const { user } = useAuth();
  const [newRepliesCount, setNewRepliesCount] = useState(0);

  // SSE 实时事件流订阅
  useEffect(() => {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined' || !topic?.id) {
      return;
    }

    const es = new EventSource(`${getApiBaseUrl()}/topics/${topic.id}/stream`, { withCredentials: true });

    const onNewPost = (event) => {
      try {
        const data = JSON.parse(event.data);
        // 忽略本人刚发的回复（本地已即时插入）
        if (user?.id && data.userId === user.id) return;
        setNewRepliesCount((c) => c + 1);
      } catch {
        setNewRepliesCount((c) => c + 1);
      }
    };

    const onSolutionUpdated = () => {
      refreshTopic();
    };

    es.addEventListener('new_post', onNewPost);
    es.addEventListener('solution_updated', onSolutionUpdated);

    return () => {
      es.removeEventListener('new_post', onNewPost);
      es.removeEventListener('solution_updated', onSolutionUpdated);
      es.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topic?.id, user?.id]);

  if (newRepliesCount <= 0) return null;

  const handleLoadNew = () => {
    const nextTotal = totalPosts + newRepliesCount;
    const nextLastPage = Math.max(1, Math.ceil(nextTotal / Math.max(limit, 1)));
    setNewRepliesCount(0);
    if (nextLastPage > currentPage) {
      router.push(`/topic/${topic.id}?p=${nextLastPage}`);
    } else {
      router.refresh();
    }
  };

  return (
    <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 max-w-[calc(100vw-2rem)]">
      <div className="rounded-full border border-primary/30 bg-card/95 backdrop-blur-md shadow-lg px-4 py-2 flex items-center gap-3 animate-in fade-in slide-in-from-bottom-2 duration-200">
        <div className="flex items-center gap-1.5 text-sm font-medium text-primary whitespace-nowrap">
          <Sparkles className="w-4 h-4 shrink-0" />
          <span className="tabular-nums">有 {newRepliesCount} 条新回复</span>
        </div>
        <Button size="sm" variant="default" className="h-7 px-3 rounded-full text-xs gap-1.5" onClick={handleLoadNew}>
          <RefreshCw className="w-3.5 h-3.5" />
          {Math.ceil((totalPosts + newRepliesCount) / Math.max(limit, 1)) > currentPage
            ? '前往末页查看'
            : '刷新查看'}
        </Button>
      </div>
    </div>
  );
}
