import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTopicContext } from '@/modules/forum/contexts/TopicContext';
import { useAuth } from '@/contexts/AuthContext';
import { topicApi } from '@/lib/api';
import { toast } from 'sonner';

/**
 * 话题操作逻辑 Hook (useTopicActions)
 * 提取编辑/置顶/关闭/删除等操作的共享逻辑，供不同 UI 组件消费
 *
 * 使用方：
 * - TopicActions（default/twitter 侧边栏样式）
 * - TopicActionMenu（内联样式）
 * - 任何需要话题操作按钮的模板组件
 */
export function useTopicActions() {
  const router = useRouter();
  const {
    topic,
    updateTopic,
    toggleBookmark,
    toggleSubscribe,
    setSubscriptionLevel,
    toggleTopicStatus,
    setPinState,
    togglePinTopic,
    deleteTopic,
    actionLoading,
  } = useTopicContext();

  const { user, isAuthenticated, openLoginDialog, isBanned } = useAuth();

  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [editLoading, setEditLoading] = useState(false);
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const [slowModeLoading, setSlowModeLoading] = useState(false);
  const [mergeLoading, setMergeLoading] = useState(false);

  const canPin = topic.canPin || false;
  const canPinGlobal = topic.canPinGlobal || false;
  const canClose = topic.canClose || false;
  const canEdit = topic.canEdit || false;
  const canDelete = topic.canDelete || false;

  /**
   * 编辑话题
   * 包含 API 调用、乐观更新、审核状态处理
   */
  const handleEditTopic = async (formData) => {
    if (!isAuthenticated) return openLoginDialog();
    if (editLoading) return;

    setEditLoading(true);

    try {
      const response = await topicApi.update(topic.id, formData);
      const nextStatus = response?.topic?.approvalStatus || response?.approvalStatus;

      if (response?.pendingRevision) {
        toast.success(response?.message || '您的修改已提交审核，审核通过前仍展示原内容');
        setIsEditDialogOpen(false);
        updateTopic({
          pendingRevision: {
            title: formData.title,
            content: formData.content,
            createdAt: new Date().toISOString(),
          },
        });
        router.refresh();
        return;
      }

      if (response?.requiresApproval || (topic.approvalStatus === 'rejected' && nextStatus === 'pending')) {
        toast.success(response?.message || '话题已重新提交审核，等待审核后将公开显示');
      } else {
        toast.success(response?.message || '话题更新成功');
      }

      setIsEditDialogOpen(false);

      // 保留已有标签的真实 slug，避免乐观更新后标签链接变成 /tags/undefined
      const existingTagMap = new Map((topic.tags || []).map((t) => [t.name, t]));
      const tagsArray = Array.isArray(formData.tags)
        ? formData.tags.map((tagName, index) => {
            const existing = existingTagMap.get(tagName);
            return existing || {
              id: `temp-${index}`,
              name: tagName,
              slug: encodeURIComponent(tagName.trim().toLowerCase()),
            };
          })
        : [];

      updateTopic({
        title: formData.title,
        content: formData.content,
        categoryId: formData.categoryId,
        tags: tagsArray,
        ...(nextStatus && { approvalStatus: nextStatus }),
        updatedAt: response?.topic?.updatedAt || response?.updatedAt || new Date().toISOString(),
        editCount: (topic.editCount || 0) + 1,
      });

      router.refresh();
    } catch (err) {
      console.error('更新话题失败:', err);
      toast.error(err.message || '更新失败');
      throw err;
    } finally {
      setEditLoading(false);
    }
  };

  /**
   * 设置慢速模式间隔（秒，0 表示关闭）
   */
  const handleSetSlowMode = async (seconds) => {
    if (!isAuthenticated) return openLoginDialog();
    if (slowModeLoading) return;

    const value = Math.max(0, Number(seconds) || 0);
    setSlowModeLoading(true);
    try {
      await topicApi.update(topic.id, { slowModeSeconds: value });
      updateTopic({ slowModeSeconds: value });
      toast.success(
        value > 0
          ? `已开启慢速模式：每人每 ${value >= 60 ? `${Math.round(value / 60)} 分钟` : `${value} 秒`} 限回复 1 次`
          : '已关闭慢速模式'
      );
      router.refresh();
    } catch (err) {
      console.error('设置慢速模式失败:', err);
      toast.error(err.message || '设置慢速模式失败');
      throw err;
    } finally {
      setSlowModeLoading(false);
    }
  };

  /**
   * 合并当前话题到目标话题
   */
  const handleMergeTopic = async (targetTopicId) => {
    if (!isAuthenticated) return openLoginDialog();
    if (mergeLoading) return;

    const targetId = Number(targetTopicId);
    if (!Number.isInteger(targetId) || targetId <= 0 || targetId === Number(topic.id)) {
      toast.error('请输入有效的目标话题 ID（不能与当前话题相同）');
      return false;
    }

    setMergeLoading(true);
    try {
      const res = await topicApi.merge(topic.id, targetId);
      toast.success(res?.message || `已将话题合并到 #${targetId}`);
      router.push(`/topic/${targetId}`);
      router.refresh();
      return true;
    } catch (err) {
      console.error('合并话题失败:', err);
      toast.error(err.message || '合并话题失败');
      return false;
    } finally {
      setMergeLoading(false);
    }
  };

  return {
    // 话题数据
    topic,
    // 用户状态
    user,
    isAuthenticated,
    openLoginDialog,
    // 被封禁时禁用全部写操作入口（后端同样拦截）
    isBanned,
    // 操作 loading 状态
    actionLoading,
    // 编辑对话框
    isEditDialogOpen,
    setIsEditDialogOpen,
    editLoading,
    handleEditTopic,
    // 慢速模式 / 话题合并
    slowModeLoading,
    handleSetSlowMode,
    mergeLoading,
    handleMergeTopic,
    // 举报对话框
    reportDialogOpen,
    setReportDialogOpen,
    // 权限
    canPin,
    canPinGlobal,
    canClose,
    canEdit,
    canDelete,
    // 操作方法
    toggleBookmark,
    toggleSubscribe,
    setSubscriptionLevel,
    toggleTopicStatus,
    setPinState,
    togglePinTopic,
    deleteTopic,
  };
}
