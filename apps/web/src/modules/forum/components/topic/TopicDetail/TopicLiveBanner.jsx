'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTopicContext } from '@/modules/forum/contexts/TopicContext';
import { useAuth } from '@/contexts/AuthContext';
import { topicApi } from '@/modules/forum/api';
import { getApiBaseUrl } from '@/lib/api-url';

/**
 * 话题实时 SSE 订阅 + 自动阅读进度上报组件
 * 1. 监听 /api/topics/:id/stream：有他人发新回复时展示非侵入式「有 N 条新回复，点击加载」条；
 *    收到最佳答案变更时实时刷新话题状态。
 * 2. 登录用户浏览楼层时通过 IntersectionObserver 防抖上报 lastReadPostNumber。
 */
export default function TopicLiveBanner({
  currentPage = 1,
  totalPosts = 0,
  totalPages = 1,
  limit = 20,
}) {
  const router = useRouter();
  const { topic, refreshTopic } = useTopicContext();
  const { user, isAuthenticated } = useAuth();
  const [newRepliesCount, setNewRepliesCount] = useState(0);

  const reportedFloorRef = useRef(topic.lastReadPostNumber || 0);
  const pendingFloorRef = useRef(topic.lastReadPostNumber || 0);

  // 1. SSE 实时事件流订阅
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

  // 2. 自动防抖上报已读最大楼层号
  useEffect(() => {
    if (!isAuthenticated || !topic?.id) return;
    const nodes = Array.from(document.querySelectorAll('[data-post-number]'));
    if (nodes.length === 0) return;

    let timer = null;
    const scheduleReport = () => {
      if (pendingFloorRef.current <= reportedFloorRef.current) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const floor = pendingFloorRef.current;
        if (floor <= reportedFloorRef.current) return;
        reportedFloorRef.current = floor;
        topicApi.markRead(topic.id, floor).catch(() => {});
      }, 1500);
    };

    const observer = new IntersectionObserver(
      (entries) => {
        let updated = false;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const floor = Number(entry.target.getAttribute('data-post-number'));
          if (floor > pendingFloorRef.current) {
            pendingFloorRef.current = floor;
            updated = true;
          }
        }
        if (updated) scheduleReport();
      },
      { threshold: 0.25 }
    );

    nodes.forEach((el) => observer.observe(el));

    // 首帖至少记为 1 楼已读
    if (pendingFloorRef.current < 1) {
      pendingFloorRef.current = 1;
      scheduleReport();
    }

    return () => {
      observer.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, [isAuthenticated, topic?.id, currentPage, topic?.postCount]);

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
