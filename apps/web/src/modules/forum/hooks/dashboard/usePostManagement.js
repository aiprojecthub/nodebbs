'use client';

import { useState, useCallback, useEffect } from 'react';
import { useAdminList } from '@/hooks/dashboard/useAdminList';
import { postApi } from '@/lib/api';
import { confirm } from '@/components/common/ConfirmPopover';
import { toast } from 'sonner';

/**
 * 回复管理 Hook
 * 组合 useAdminList，提供删除、恢复与批量删除操作
 */
export function usePostManagement() {
  const list = useAdminList({
    fetchFn: async (params) => {
      const apiParams = { ...params, dashboard: true };

      if (params.statusFilter === 'deleted') {
        apiParams.isDeleted = true;
      } else if (params.statusFilter && params.statusFilter !== 'all') {
        apiParams.approvalStatus = params.statusFilter;
      }
      delete apiParams.statusFilter;

      return postApi.getAdminList(apiParams);
    },
    pageSize: 20,
    defaultFilters: { statusFilter: 'all' },
  });

  const { removeItem, updateItem, filters, debouncedSearch, refreshList } = list;

  const [selectedIds, setSelectedIds] = useState(new Set());
  const [batchDeleting, setBatchDeleting] = useState(false);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [debouncedSearch, filters.statusFilter]);

  // ===== 删除操作 =====
  const handleDeleteClick = useCallback(
    async (e, post, type) => {
      const isHard = type === 'hard';
      const confirmed = await confirm(e, {
        title: isHard ? '确认彻底删除？' : '确认删除？',
        description: isHard
          ? '此操作将彻底删除该回复，包括所有点赞和相关数据。此操作不可恢复！'
          : '此操作将逻辑删除该回复。删除后回复将不再显示，但数据仍保留在数据库中。',
        confirmText: '确认删除',
        variant: isHard ? 'destructive' : 'default',
      });

      if (!confirmed) return;

      try {
        await postApi.delete(post.id, isHard);
        toast.success(isHard ? '回复已彻底删除' : '回复已删除');

        if (isHard) {
          removeItem(post.id);
        } else {
          const currentFilter = filters.statusFilter;
          if (currentFilter !== 'all' && currentFilter !== 'deleted') {
            removeItem(post.id);
          } else {
            updateItem(post.id, { isDeleted: true });
          }
        }
      } catch (err) {
        console.error('删除失败:', err);
        toast.error(err.message || '删除失败');
      }
    },
    [removeItem, updateItem, filters]
  );

  // ===== 恢复已软删除的回复 =====
  const handleRestore = useCallback(
    async (post) => {
      try {
        await postApi.restore(post.id);
        toast.success('回复已恢复');
        if (filters.statusFilter === 'deleted') {
          removeItem(post.id);
        } else {
          updateItem(post.id, { isDeleted: false });
        }
      } catch (err) {
        console.error('恢复失败:', err);
        toast.error(err.message || '恢复失败');
      }
    },
    [removeItem, updateItem, filters]
  );

  // ===== 批量删除 =====
  const handleBatchDelete = useCallback(
    async (ids, e) => {
      const count = ids.size;
      const confirmed = await confirm(e, {
        title: `确认批量删除 ${count} 条回复？`,
        description: '删除后回复将不再显示，可在「已删除」筛选中恢复。',
        confirmText: '确认删除',
        variant: 'destructive',
      });
      if (!confirmed) return;

      setBatchDeleting(true);
      try {
        const result = await postApi.batchDelete([...ids]);
        toast.success(`已删除 ${result.count} 条回复`);
        setSelectedIds(new Set());
        refreshList();
      } catch (err) {
        toast.error(err.message || '批量删除失败');
      } finally {
        setBatchDeleting(false);
      }
    },
    [refreshList]
  );

  return {
    ...list,
    selectedIds,
    setSelectedIds,
    batchDeleting,
    handleDeleteClick,
    handleRestore,
    handleBatchDelete,
  };
}
