import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { postApi, topicApi } from '@/lib/api';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { getPostHref, parseTopicPath } from '@/utils/topicHref';

/**
 * 话题详情页核心逻辑 Hook
 * 负责管理 Topic 对象、打赏统计、以及所有针对 Topic 的操作（点赞、订阅、开关贴等）
 *
 * @param {Object} props - Hook 参数
 * @param {Object} props.initialTopic - 初始话题数据
 * @param {Object} props.initialRewardStats - 初始打赏统计数据
 * @param {boolean} props.initialIsRewardEnabled - 是否开启打赏功能
 * @param {number} props.currentPage - 当前页码
 * @param {number|null} props.targetPostNumber - 目标定位楼层号（由 /topic/:id/:postNumber 路由传入）
 * @returns {Object} 包含话题状态和操作方法的对象
 */
export function useTopicDetail({
  initialTopic,
  initialRewardStats = {},
  initialIsRewardEnabled = false,
  currentPage,
  targetPostNumber = null,
}) {
  const router = useRouter();
  const { isAuthenticated, openLoginDialog } = useAuth();
  
  const isRewardEnabled = initialIsRewardEnabled;
  const [topic, setTopic] = useState(initialTopic);
  const [rewardStats, setRewardStats] = useState(initialRewardStats);
  
  // 统一的操作 loading 状态管理
  const [actionLoading, setActionLoading] = useState({
    bookmark: false,
    subscribe: false,
    toggleStatus: false,
    togglePin: false,
    delete: false,
    like: false,
    acceptAnswer: false,
  });
  const actionLoadingRef = useRef(actionLoading);
  actionLoadingRef.current = actionLoading;

  // 同步服务端刷新的 initialTopic，防止 router.refresh() 后客户端状态陈旧
  useEffect(() => {
    setTopic(initialTopic);
  }, [initialTopic]);

  // 监听 initialRewardStats 变化
  useEffect(() => {
    setRewardStats(initialRewardStats);
  }, [initialRewardStats]);

  /**
   * 更新话题数据的通用方法
   * @param {Object} updates - 要更新的字段
   */
  const updateTopic = (updates) => {
    setTopic((prev) => ({ ...prev, ...updates }));
  };
  
  /**
   * 更新指定操作的 loading 状态
   * @param {string} action - 操作名称
   * @param {boolean} loading - loading 状态
   */
  const setLoading = (action, loading) => {
    actionLoadingRef.current = { ...actionLoadingRef.current, [action]: loading };
    setActionLoading((prev) => ({ ...prev, [action]: loading }));
  };

  // --- 动作处理 (Actions) ---

  /**
   * 切换收藏状态
   * 包含防连点、乐观更新和错误回滚
   */
  const toggleBookmark = async () => {
    if (!isAuthenticated) return openLoginDialog();
    if (actionLoadingRef.current.bookmark) return;

    const previousState = topic.isBookmarked;
    updateTopic({ isBookmarked: !previousState });
    setLoading('bookmark', true);

    try {
      if (previousState) {
        await topicApi.unbookmark(topic.id);
        toast.success('已取消收藏');
      } else {
        await topicApi.bookmark(topic.id);
        toast.success('收藏成功');
      }
    } catch (err) {
      updateTopic({ isBookmarked: previousState });
      console.error('收藏操作失败:', err);
      toast.error(err.message || '操作失败');
    } finally {
      setLoading('bookmark', false);
    }
  };

  /**
   * 切换订阅状态
   * 包含防连点、乐观更新和错误回滚
   */
  const toggleSubscribe = async () => {
    if (!isAuthenticated) return openLoginDialog();
    if (actionLoadingRef.current.subscribe) return;

    const previousState = topic.isSubscribed;
    updateTopic({ isSubscribed: !previousState });
    setLoading('subscribe', true);

    try {
      if (previousState) {
        await topicApi.unsubscribe(topic.id);
        toast.success('已取消订阅');
      } else {
        await topicApi.subscribe(topic.id);
        toast.success('订阅成功，有新回复时会收到通知');
      }
    } catch (err) {
      updateTopic({ isSubscribed: previousState });
      console.error('订阅操作失败:', err);
      toast.error(err.message || '操作失败');
    } finally {
      setLoading('subscribe', false);
    }
  };

  /**
   * 设置 3 级关注状态（watching | normal | muted）
   */
  const setSubscriptionLevel = async (level) => {
    if (!isAuthenticated) return openLoginDialog();
    if (actionLoadingRef.current.subscribe) return;

    const rawPrevLevel = topic.subscriptionLevel || (topic.isSubscribed ? 'watching' : 'normal');
    const prevLevel = rawPrevLevel === 'tracking' ? 'normal' : rawPrevLevel;
    const prevSubscribed = topic.isSubscribed;
    const nextSubscribed = level === 'watching';

    updateTopic({ subscriptionLevel: level, isSubscribed: nextSubscribed });
    setLoading('subscribe', true);

    const labels = {
      watching: '已设为「关注」：所有新回复都会通知你',
      normal: '已设为「普通」：仅 @提及 或回复你时通知',
      muted: '已设为「免打扰」：静音本话题的全部通知',
    };

    try {
      await topicApi.setSubscriptionLevel(topic.id, level);
      toast.success(labels[level] || '关注设置已更新');
    } catch (err) {
      updateTopic({ subscriptionLevel: prevLevel, isSubscribed: prevSubscribed });
      console.error('更新关注级别失败:', err);
      toast.error(err.message || '操作失败');
    } finally {
      setLoading('subscribe', false);
    }
  };

  /**
   * 采纳或取消 Q&A 最佳答案
   */
  const toggleAcceptAnswer = async (post) => {
    if (!isAuthenticated) return openLoginDialog();
    if (actionLoadingRef.current.acceptAnswer) return;

    const isCurrentlyAccepted = topic.acceptedPostId === post.id;
    setLoading('acceptAnswer', true);

    try {
      if (isCurrentlyAccepted) {
        await topicApi.unacceptAnswer(topic.id);
        updateTopic({ acceptedPostId: null, solvedAt: null, acceptedPost: null });
        toast.success('已取消最佳答案标记');
      } else {
        const res = await topicApi.acceptAnswer(topic.id, post.id);
        updateTopic({
          acceptedPostId: post.id,
          solvedAt: res?.solvedAt || new Date().toISOString(),
          acceptedPost: {
            id: post.id,
            postNumber: post.postNumber,
            content: post.content,
            userId: post.userId,
            username: post.username || post.userUsername,
            userName: post.userName,
            userAvatar: post.userAvatar,
          },
        });
        toast.success(`已采纳 #${post.postNumber} 楼为最佳答案`);
      }
    } catch (err) {
      console.error('设置最佳答案失败:', err);
      toast.error(err.message || '操作失败');
    } finally {
      setLoading('acceptAnswer', false);
    }
  };

  /**
   * 切换话题开启/关闭状态
   * 包含防连点、乐观更新和错误回滚
   */
  const toggleTopicStatus = async () => {
    if (!isAuthenticated) return openLoginDialog();
    if (actionLoadingRef.current.toggleStatus) return;

    setLoading('toggleStatus', true);
    const previousState = topic.isClosed;

    try {
      updateTopic({ isClosed: !previousState });

      await topicApi.update(topic.id, {
        isClosed: !previousState,
      });

      toast.success(!previousState ? '话题已关闭' : '话题已重新开启');
      router.refresh();
    } catch (err) {
      updateTopic({ isClosed: previousState });
      console.error('操作失败:', err);
      toast.error(err.message || '操作失败');
    } finally {
      setLoading('toggleStatus', false);
    }
  };

  /**
   * 设置话题置顶状态与范围（'category' 版块置顶 | 'global' 全站置顶）
   * 包含防连点、乐观更新和错误回滚
   */
  const setPinState = async (isPinned, pinScope = topic.pinScope || 'category') => {
    if (!isAuthenticated) return openLoginDialog();
    if (actionLoadingRef.current.togglePin) return;

    setLoading('togglePin', true);
    const prevPinned = topic.isPinned;
    const prevScope = topic.pinScope || 'global';
    const nextScope = isPinned ? pinScope : prevScope;

    try {
      updateTopic({ isPinned, pinScope: nextScope });

      await topicApi.update(topic.id, {
        isPinned,
        ...(isPinned ? { pinScope: nextScope } : {}),
      });

      toast.success(
        isPinned
          ? nextScope === 'global'
            ? '已设为全站置顶'
            : '已设为版块置顶'
          : '已取消置顶'
      );
      router.refresh();
    } catch (err) {
      updateTopic({ isPinned: prevPinned, pinScope: prevScope });
      console.error('置顶操作失败:', err);
      toast.error(err.message || '操作失败');
    } finally {
      setLoading('togglePin', false);
    }
  };

  /**
   * 兼容旧调用：切换话题置顶状态
   */
  const togglePinTopic = () =>
    setPinState(!topic.isPinned, topic.canPinGlobal ? 'global' : 'category');

  /**
   * 删除话题（逻辑删除）
   */
  const deleteTopic = async () => {
    if (!isAuthenticated) return openLoginDialog();
    if (actionLoadingRef.current.delete) return;

    setLoading('delete', true);

    try {
      await topicApi.delete(topic.id);
      toast.success('话题已删除');
      router.push('/');
    } catch (err) {
      console.error('删除话题失败:', err);
      toast.error(err.message || '删除失败');
    } finally {
      setLoading('delete', false);
    }
  };

  /**
   * 切换首帖点赞状态
   * 包含防连点、乐观更新与精确回滚
   */
  const toggleFirstPostLike = async () => {
    if (!isAuthenticated) return openLoginDialog();
    if (actionLoadingRef.current.like) return;

    const postId = topic.firstPostId;
    if (!postId) return;

    setLoading('like', true);
    const wasLiked = topic.isFirstPostLiked;
    const previousCount = topic.firstPostLikeCount || 0;

    // 乐观更新
    updateTopic({
      isFirstPostLiked: !wasLiked,
      firstPostLikeCount: Math.max(0, wasLiked ? previousCount - 1 : previousCount + 1),
    });

    try {
      if (wasLiked) {
        await postApi.unlike(postId);
      } else {
        await postApi.like(postId);
      }
      toast.success(wasLiked ? '已取消点赞' : '点赞成功');
    } catch (err) {
      // 精确回滚到操作前快照，避免漂移
      updateTopic({
        isFirstPostLiked: wasLiked,
        firstPostLikeCount: previousCount,
      });
      console.error('点赞操作失败:', err);
      toast.error(err.message || '操作失败');
    } finally {
      setLoading('like', false);
    }
  };

  /**
   * 处理打赏成功的回调
   * 更新本地打赏统计数据
   * @param {number} postId - 帖子ID
   * @param {number} amount - 打赏金额
   */
  const handleRewardSuccess = (postId, amount) => {
    setRewardStats((prev) => {
      const currentStats = prev[postId] || { totalAmount: 0, totalCount: 0 };
      return {
        ...prev,
        [postId]: {
          totalAmount: currentStats.totalAmount + amount,
          totalCount: currentStats.totalCount + 1,
        },
      };
    });
  };

  const scrollTimerRef = useRef(null);
  const highlightTimerRef = useRef(null);
  const lastHandledTargetRef = useRef(null);

  /**
   * 平滑滚动到指定楼层，并添加高亮效果
   * @param {number} postNumber - 楼层号
   * @param {Function} [onExecuted] - 定时器真正触发并执行滚动后的回调
   */
  const scrollToPost = (postNumber, onExecuted) => {
    if (!postNumber) return;
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      scrollTimerRef.current = null;
      const element = document.querySelector(`[data-post-number="${postNumber}"]`);
      if (element) {
        element.scrollIntoView({ behavior: 'smooth', block: 'start' });
        element.classList.remove('highlight-post');
        // 强制重排以重新触发高亮动画
        void element.offsetWidth;
        element.classList.add('highlight-post');
        if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = setTimeout(() => element.classList.remove('highlight-post'), 4000);
        onExecuted?.();
      }
    }, 200);
  };

  /**
   * 跳转到指定楼层：当前页已有 DOM 则原地平滑滚动，跨页走楼层路由 SSR 定位
   * - 在第 2+ 页跳回 1 楼主楼时仅原地滚动，不改写地址栏以免与当前页码错位
   * - 原地改写地址栏时记录 lastHandledTargetRef，避免后续 router.refresh() 重复触发滚动
   * @param {number} postNumber - 楼层号
   */
  const jumpToPost = (postNumber) => {
    if (!postNumber) return;
    const element = document.querySelector(`[data-post-number="${postNumber}"]`);
    const nextUrl = getPostHref(topic.id, postNumber);
    if (element) {
      const shouldSyncUrl = postNumber > 1 || currentPage === 1;
      if (shouldSyncUrl && nextUrl && typeof window !== 'undefined' && window.location.pathname !== nextUrl) {
        lastHandledTargetRef.current = `${topic.id}:${currentPage}:${postNumber}`;
        window.history.replaceState(null, '', nextUrl);
      }
      scrollToPost(postNumber);
      return;
    }
    if (nextUrl) {
      router.push(nextUrl, { scroll: false });
    }
  };

  /**
   * 重新获取话题数据（用于回复后解锁隐藏内容等场景）
   */
  const refreshTopic = async () => {
    try {
      const freshTopic = await topicApi.getById(topic.id);
      if (freshTopic) {
        setTopic(freshTopic);
      }
    } catch (err) {
      console.error('刷新话题数据失败:', err);
    }
  };

  // 组件卸载时统一清理所有滚动与高亮定时器
  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) {
        clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = null;
      }
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
    };
  }, []);

  // 路由直达楼层定位（/topic/:id/:postNumber）
  // 1. 仅在定时器真正完成滚动后写入 lastHandledTargetRef，避免 React Strict Mode 模拟卸载清空定时器后永久跳过定位；
  // 2. 仅清理本轮 effect 自身调度的定时器，避免 router.refresh() 误取消 jumpToPost 正在进行的定位；
  // 3. 若楼层链接因目标不存在/已删/无权查看而降级为 targetPostNumber=null，兜底回顶避免停留在原列表滚动位置。
  useEffect(() => {
    let cancelled = false;
    let scheduledByThisEffect = false;

    if (targetPostNumber && targetPostNumber > 1) {
      const targetKey = `${topic.id}:${currentPage}:${targetPostNumber}`;
      if (lastHandledTargetRef.current !== targetKey) {
        scheduledByThisEffect = true;
        scrollToPost(targetPostNumber, () => {
          if (!cancelled) {
            lastHandledTargetRef.current = targetKey;
          }
        });
      }
    } else if (typeof window !== 'undefined' && !window.location.hash) {
      const parsedPath = parseTopicPath(window.location.pathname);
      if (parsedPath?.postNumber && parsedPath.postNumber > 1) {
        const fallbackKey = `${topic.id}:${currentPage}:${parsedPath.postNumber}`;
        if (
          lastHandledTargetRef.current !== fallbackKey &&
          (window.scrollY > 0 || document.documentElement.scrollTop > 0)
        ) {
          lastHandledTargetRef.current = fallbackKey;
          try {
            window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
          } catch {
            window.scrollTo(0, 0);
          }
        }
      }
    }

    return () => {
      cancelled = true;
      if (scheduledByThisEffect && scrollTimerRef.current) {
        clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = null;
      }
    };
  }, [topic.id, currentPage, targetPostNumber]);

  return {
    /** 当前话题数据 */
    topic,
    /** 更新话题数据的方法 */
    updateTopic,
    /** 打赏统计数据 Map */
    rewardStats,
    /** 是否开启打赏功能 */
    isRewardEnabled,
    /** 处理打赏成功的回调 */
    handleRewardSuccess,
    /** 滚动到指定楼层 */
    scrollToPost,
    /** 跳转到指定楼层（页内平滑滚动 / 跨页 SSR 直达） */
    jumpToPost,
    
    // === 操作状态 ===
    /** 操作 loading 状态对象 { bookmark, subscribe, toggleStatus } */
    actionLoading,
    
    // === Actions ===
    /** 切换收藏方法 */
    toggleBookmark,
    /** 切换订阅方法 */
    toggleSubscribe,
    /** 设置 4 级关注状态 */
    setSubscriptionLevel,
    /** 采纳/取消最佳答案 */
    toggleAcceptAnswer,
    /** 切换话题状态方法 */
    toggleTopicStatus,
    /** 设置话题置顶状态与范围 */
    setPinState,
    /** 切换话题置顶方法 */
    togglePinTopic,
    /** 删除话题方法 */
    deleteTopic,
    /** 切换首帖点赞方法 */
    toggleFirstPostLike,
    /** 重新获取话题数据 */
    refreshTopic,
  };
}
