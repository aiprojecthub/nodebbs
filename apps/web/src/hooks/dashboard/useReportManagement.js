'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useAdminList } from './useAdminList';
import { moderationApi } from '@/lib/api';
import { toast } from 'sonner';

export const REPORTS_UPDATED_EVENT = 'dashboard:reports-updated';

const EMPTY_REPORT_STAT = Object.freeze({
  pendingTotal: 0,
  byType: {},
  byStatus: { pending: 0, resolved: 0, dismissed: 0 },
  types: [],
  reasonCategories: [],
});

// 短窗口去重：合并 DashboardSidebar 与举报管理页并发挂载、StrictMode 重挂载及移动端抽屉挂载
const REPORT_STAT_DEDUPE_MS = 3000;
let statReqSeq = 0;
let cachedReportStat = null; // { userId, data, fetchedAt }
let inflightReportStat = null; // { userId, promise }

function normalizeReportCaseStat(data) {
  return {
    pendingTotal: Number(data?.pendingTotal) || 0,
    byType: data?.byType || {},
    byStatus: data?.byStatus || { pending: 0, resolved: 0, dismissed: 0 },
    types: Array.isArray(data?.types) ? data.types : [],
    reasonCategories: Array.isArray(data?.reasonCategories)
      ? data.reasonCategories
      : [],
  };
}

function emitReportsUpdated(stat = null) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(REPORTS_UPDATED_EVENT, { detail: stat })
    );
  }
}

/**
 * 拉取举报案件统计与元数据（在途去重 + 短窗口缓存 + 自动同步侧边栏角标）
 * @param {{ userId?: number|null, force?: boolean }} [options]
 */
export function fetchReportCaseStat({ userId = null, force = false } = {}) {
  const normalizedUserId = userId ?? null;

  if (cachedReportStat && cachedReportStat.userId !== normalizedUserId) {
    cachedReportStat = null;
  }

  if (!force) {
    if (
      inflightReportStat &&
      inflightReportStat.userId === normalizedUserId
    ) {
      return inflightReportStat.promise;
    }
    if (
      cachedReportStat &&
      Date.now() - cachedReportStat.fetchedAt < REPORT_STAT_DEDUPE_MS
    ) {
      return Promise.resolve(cachedReportStat.data);
    }
  }

  const seq = ++statReqSeq;
  const promise = moderationApi
    .getReportCaseStat()
    .then((raw) => {
      const normalized = normalizeReportCaseStat(raw);
      if (seq === statReqSeq) {
        cachedReportStat = {
          userId: normalizedUserId,
          data: normalized,
          fetchedAt: Date.now(),
        };
        emitReportsUpdated(normalized);
      }
      return normalized;
    })
    .finally(() => {
      if (inflightReportStat?.promise === promise) {
        inflightReportStat = null;
      }
    });

  inflightReportStat = { userId: normalizedUserId, promise };
  return promise;
}

/**
 * 举报案件治理工作台 Hook
 * - 组合 useAdminList（支持类型/状态/原因分类/被举报人/排序/搜索）
 * - 拉取后端动态元数据与待处理统计（零硬编码）
 * - 驱动一站式案件详情、组合处置与重开闭环
 */
export function useReportManagement() {
  const { user } = useAuth();
  const currentUserId = user?.id ?? null;

  const [stat, setStat] = useState(() =>
    cachedReportStat && cachedReportStat.userId === currentUserId
      ? cachedReportStat.data
      : EMPTY_REPORT_STAT
  );
  const [statLoading, setStatLoading] = useState(true);
  const [targetUserFilterLabel, setTargetUserFilterLabel] = useState('');

  const loadStat = useCallback(
    async ({ force = false } = {}) => {
      setStatLoading(true);
      try {
        const data = await fetchReportCaseStat({
          userId: currentUserId,
          force,
        });
        setStat(data);
      } catch (err) {
        console.error('加载举报统计失败:', err);
      } finally {
        setStatLoading(false);
      }
    },
    [currentUserId]
  );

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
        loadStat({ force: true });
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
        loadStat({ force: true });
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
