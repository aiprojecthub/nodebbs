'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useAdminList } from './useAdminList';
import { moderationApi } from '@/lib/api';
import { toast } from 'sonner';

export const REPORTS_UPDATED_EVENT = 'dashboard:reports-updated';

function emitReportsUpdated() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(REPORTS_UPDATED_EVENT));
  }
}

/**
 * 举报案件治理工作台 Hook
 * - 组合 useAdminList（支持类型/状态/原因分类/被举报人/排序/搜索）
 * - 拉取后端动态元数据与待处理统计（零硬编码）
 * - 驱动一站式案件详情、组合处置与重开闭环
 */
export function useReportManagement() {
  const [stat, setStat] = useState({
    pendingTotal: 0,
    byType: {},
    byStatus: { pending: 0, resolved: 0, dismissed: 0 },
    types: [],
    reasonCategories: [],
  });
  const [statLoading, setStatLoading] = useState(true);
  const [targetUserFilterLabel, setTargetUserFilterLabel] = useState('');

  const loadStat = useCallback(async () => {
    setStatLoading(true);
    try {
      const data = await moderationApi.getReportCaseStat();
      setStat({
        pendingTotal: data.pendingTotal || 0,
        byType: data.byType || {},
        byStatus: data.byStatus || { pending: 0, resolved: 0, dismissed: 0 },
        types: data.types || [],
        reasonCategories: data.reasonCategories || [],
      });
    } catch (err) {
      console.error('加载举报统计失败:', err);
    } finally {
      setStatLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStat();
  }, [loadStat]);

  const list = useAdminList({
    fetchFn: async (params) => {
      return moderationApi.getReportCases({
        reportType: params.reportType || 'all',
        status: params.status || 'all',
        reasonCategory: params.reasonCategory || 'all',
        sort: params.sort || 'priority',
        targetUserId: params.targetUserId,
        search: params.search,
        page: params.page,
        limit: params.limit,
      });
    },
    pageSize: 20,
    defaultFilters: {
      reportType: 'all',
      status: 'pending',
      reasonCategory: 'all',
      sort: 'priority',
      targetUserId: 'all',
    },
  });

  const { refreshList, setFilter } = list;

  // 原因分类 key -> label 映射
  const reasonLabelMap = useMemo(() => {
    const map = {};
    for (const item of stat.reasonCategories) {
      map[item.key] = item.label;
    }
    return map;
  }, [stat.reasonCategories]);

  // ===== 一站式案件详情与处置弹窗状态 =====
  const [detailDialogOpen, setDetailDialogOpen] = useState(false);
  const [activeCaseId, setActiveCaseId] = useState(null);
  const [caseDetail, setCaseDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const loadCaseDetail = useCallback(async (caseId) => {
    setDetailLoading(true);
    try {
      const detail = await moderationApi.getReportCaseDetail(caseId);
      setCaseDetail(detail);
    } catch (err) {
      console.error('获取案件详情失败:', err);
      toast.error(err.message || '获取案件详情失败');
      setDetailDialogOpen(false);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const openCaseDetail = useCallback(
    (reportCase) => {
      if (!reportCase?.id) return;
      setActiveCaseId(reportCase.id);
      setCaseDetail(null);
      setDetailDialogOpen(true);
      loadCaseDetail(reportCase.id);
    },
    [loadCaseDetail]
  );

  const handleDetailOpenChange = useCallback((open) => {
    setDetailDialogOpen(open);
    if (!open) {
      setActiveCaseId(null);
      setCaseDetail(null);
    }
  }, []);

  // ===== 结案处理（组合处置 / 驳回）=====
  const handleResolveCase = useCallback(
    async (payload) => {
      if (!activeCaseId) return false;
      setSubmitting(true);
      try {
        const res = await moderationApi.resolveReportCase(activeCaseId, payload);
        const notifiedSuffix =
          res.notifiedReporters > 0 ? `，已通知 ${res.notifiedReporters} 位举报人` : '';
        toast.success(`${res.message || '处理成功'}${notifiedSuffix}`);
        setDetailDialogOpen(false);
        setActiveCaseId(null);
        setCaseDetail(null);
        refreshList();
        loadStat();
        emitReportsUpdated();
        return true;
      } catch (err) {
        console.error('处理举报案件失败:', err);
        toast.error(err.message || '处理失败');
        return false;
      } finally {
        setSubmitting(false);
      }
    },
    [activeCaseId, refreshList, loadStat]
  );

  // ===== 重开已结案件 =====
  const handleReopenCase = useCallback(
    async (note = '') => {
      if (!activeCaseId) return false;
      setSubmitting(true);
      try {
        const res = await moderationApi.reopenReportCase(activeCaseId, note);
        toast.success(res.message || '案件已重新打开');
        await loadCaseDetail(activeCaseId);
        refreshList();
        loadStat();
        emitReportsUpdated();
        return true;
      } catch (err) {
        console.error('重开案件失败:', err);
        toast.error(err.message || '重开失败');
        return false;
      } finally {
        setSubmitting(false);
      }
    },
    [activeCaseId, loadCaseDetail, refreshList, loadStat]
  );

  // ===== 按被举报人一键筛选（累犯查看）=====
  const filterByTargetUser = useCallback(
    (targetUser) => {
      if (!targetUser?.id) return;
      setTargetUserFilterLabel(
        targetUser.name && targetUser.name !== targetUser.username
          ? `${targetUser.name} (@${targetUser.username})`
          : `@${targetUser.username || targetUser.id}`
      );
      setFilter('targetUserId', String(targetUser.id));
      setFilter('status', 'all');
      setDetailDialogOpen(false);
    },
    [setFilter]
  );

  const clearTargetUserFilter = useCallback(() => {
    setTargetUserFilterLabel('');
    setFilter('targetUserId', 'all');
  }, [setFilter]);

  return {
    ...list,
    stat,
    statLoading,
    reasonLabelMap,
    // 累犯筛选
    targetUserFilterLabel,
    filterByTargetUser,
    clearTargetUserFilter,
    // 一站式详情与处置
    detailDialogOpen,
    handleDetailOpenChange,
    caseDetail,
    detailLoading,
    submitting,
    openCaseDetail,
    handleResolveCase,
    handleReopenCase,
  };
}
