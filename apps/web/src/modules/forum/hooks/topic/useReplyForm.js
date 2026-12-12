import { useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { postApi } from '@/lib/api';
import { toast } from 'sonner';
import { useRouter } from 'next/navigation';
import { useTopicContext } from '@/modules/forum/contexts/TopicContext';
import { useDraftAutosave } from '@/modules/forum/hooks/topic/useDraftAutosave';

/**
 * 回复表单逻辑 Hook (useReplyForm)
 * 管理主楼回复框的状态、提交逻辑以及从 Context 获取的开关贴权限
 *
 * @param {Object} props - Hook 参数
 * @param {Function} props.onReplyAdded - 回复添加成功的回调
 * @returns {Object} 包含表单状态和操作方法的对象
 */
export function useReplyForm({
  onReplyAdded,
}) {
  const router = useRouter();
  const { topic, toggleTopicStatus, refreshTopic } = useTopicContext();
  const { user, isAuthenticated, openLoginDialog, loading, isBanned } = useAuth();
  const [replyContent, setReplyContent] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const { draftStatus, restoredFromDraft, clearDraft } = useDraftAutosave({
    draftKey: `reply:${topic.id}`,
    draftType: 'reply',
    topicId: topic.id,
    enabled: isAuthenticated && !topic.isClosed && !topic.isDeleted,
    data: { content: replyContent },
    onRestore: (draft) => {
      if (draft?.content) {
        setReplyContent((prev) => (prev.trim() ? prev : draft.content));
      }
    },
  });

  /**
   * 提交回复
   * 包含空校验、登录权限校验和 API 调用
   */
  const handleSubmitReply = async () => {
    if (submitting) return;
    if (!replyContent.trim()) {
      toast.error('请输入回复内容');
      return;
    }

    if (!isAuthenticated) {
      openLoginDialog();
      return;
    }

    // 兜底：正常路径下 ReplyForm 已把编辑器换成封禁提示，这里防的是快捷键提交
    if (isBanned) {
      toast.error('账号已被封禁，无法发表回复');
      return;
    }

    setSubmitting(true);

    try {
      const response = await postApi.create({
        topicId: topic.id,
        content: replyContent,
      });

      if (response.requiresApproval) {
        toast.success(
          response.message || '您的回复已提交，等待审核后将公开显示'
        );
      } else {
        toast.success(response.message || '回复成功！');

        // 如果返回了新帖子数据，立即添加到列表
        if (response.post && onReplyAdded) {
          const newPost = {
            id: response.post.id,
            content: replyContent,
            userId: user.id,
            userName: user.name,
            username: user.username,
            userUsername: user.username,
            userAvatar: user.avatar,
            topicId: topic.id,
            postNumber: response.post.postNumber || 0,
            likeCount: 0,
            isLiked: false,
            replyToPostId: null,
            replyToPost: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            editCount: 0,
            ...response.post,
          };
          onReplyAdded(newPost);

          // 回复成功后，如果话题有受保护内容，刷新话题以解锁
          if (topic.hasProtectedContent && !topic.hasReplied) {
            refreshTopic();
          }
        } else {
          // 如果没有返回数据或没有回调，刷新页面
          router.refresh();
        }
      }

      setReplyContent('');
      await clearDraft();
    } catch (err) {
      console.error('发布回复失败:', err);
      toast.error(err.message || '发布回复失败');
    } finally {
      setSubmitting(false);
    }
  };

  /**
   * 切换话题开启/关闭状态
   * 直接调用 Context 中的共享方法
   */
  const handleToggleTopicStatus = async () => {
    await toggleTopicStatus();
  };

  return {
    /** 当前登录用户 */
    user,
    /** 是否已登录 */
    isAuthenticated,
    /** 打开登录弹窗方法 */
    openLoginDialog,
    /** 是否被封禁（封禁期间不可回复；原因/解封时间见顶部 BannedBanner） */
    isBanned,
    /** 加载状态 */
    loading,
    replyContent,
    setReplyContent,
    draftStatus,
    restoredFromDraft,
    clearDraft,
    submitting,
    /** 提交回复方法 */
    handleSubmitReply,
    /** 切换话题状态方法 */
    handleToggleTopicStatus,
    /** 当前话题是否已关闭 (来自 Context) */
    isClosed: topic.isClosed,
    /** 当前话题是否已删除 (来自 Context) */
    isDeleted: topic.isDeleted,
    /** 当前话题慢速模式间隔（秒） */
    slowModeSeconds: topic.slowModeSeconds || 0,
    /** 当前用户是否有权关闭话题 (来自后端) */
    canClose: topic.canClose || false,
  };
}
