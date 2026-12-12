'use client';

import { useState, useCallback, useEffect, useTransition } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

/**
 * 用户活动 Tab Hook
 * 通过 Next.js App Router URL 导航驱动服务端刷新，避免「router.push + 客户端 fetch」双重请求，
 * 并在浏览器前进/后退时与最新服务端 props 保持同步。
 */
export function useUserActivity({
  initialTab = 'topics',
  initialTopics = [],
  initialPosts = [],
  topicsTotal = 0,
  postsTotal = 0,
  currentPage = 1,
  limit = 20,
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  const [activeTab, setActiveTab] = useState(initialTab);
  const [topics, setTopics] = useState(initialTopics);
  const [topicsPageTotal, setTopicsPageTotal] = useState(topicsTotal);
  const [posts, setPosts] = useState(initialPosts);
  const [postsPageTotal, setPostsPageTotal] = useState(postsTotal);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setTopics(initialTopics);
    setTopicsPageTotal(topicsTotal);
  }, [initialTopics, topicsTotal]);

  useEffect(() => {
    setPosts(initialPosts);
    setPostsPageTotal(postsTotal);
  }, [initialPosts, postsTotal]);

  const navigate = useCallback((tab, page = 1) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', tab);
    if (page > 1) {
      params.set('page', page.toString());
    } else {
      params.delete('page');
    }
    startTransition(() => {
      router.push(`?${params.toString()}`, { scroll: false });
    });
  }, [router, searchParams]);

  const handleTabChange = useCallback((value) => {
    setActiveTab(value);
    navigate(value, 1);
  }, [navigate]);

  const handleTopicsPageChange = useCallback((page) => {
    navigate('topics', page);
  }, [navigate]);

  const handlePostsPageChange = useCallback((page) => {
    navigate('posts', page);
  }, [navigate]);

  return {
    activeTab,
    topics,
    posts,
    isLoadingTopics: isPending && activeTab === 'topics',
    isLoadingPosts: isPending && activeTab === 'posts',
    topicsPageTotal,
    postsPageTotal,
    currentPage,
    limit,
    handleTabChange,
    handleTopicsPageChange,
    handlePostsPageChange,
  };
}
