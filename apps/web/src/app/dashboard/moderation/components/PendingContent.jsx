'use client';

import { useState, useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { moderationApi } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import { toast } from 'sonner';
import { CheckCircle2, XCircle, Clock, Loader2, Eye } from 'lucide-react';
import Time from '@/components/common/Time';
import { Loading } from '@/components/common/Loading';
import { Pager } from '@/components/common/Pagination';
import { cn } from '@/lib/utils';
import {
  ModerationStatusBadge,
  ModerationOperationBadge,
  ModerationTriggerBadge,
  ModerationLiveStatusBadge,
  ModerationSnapshotPreview,
  RejectReasonFields,
} from './ModerationBadges';
import { ModerationDetailDialog } from './ModerationDetailDialog';

/**
 * 通用内容审核队列列表（零业务硬编码）。
 * 支持多维筛选、搜索、实时状态展示、单条快捷审批、一站式详情联动弹窗与勾选批量审批。
 */
export function PendingContent({
  type = 'all',
  status = 'pending',
  operation = 'all',
  triggerSource = 'all',
  search = '',
  submittedBy = null,
  rejectReasons = [],
  onFilterBySubmitter,
  onModerationComplete,
}) {
  const { user } = useAuth();
  const { isAdmin } = usePermission();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [busyId, setBusyId] = useState(null);

  // 批量勾选
  const [selectedIds, setSelectedIds] = useState([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchRejectOpen, setBatchRejectOpen] = useState(false);
  const [batchRejectCategory, setBatchRejectCategory] = useState('');
  const [batchRejectReason, setBatchRejectReason] = useState('');

  // 快捷单条驳回弹窗
  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectCategory, setRejectCategory] = useState('');
  const [rejectReason, setRejectReason] = useState('');

  // 一站式详情与联动处置弹窗
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailData, setDetailData] = useState(null);
  const [detailSubmitting, setDetailSubmitting] = useState(false);

  const prevFilterRef = useRef({ type, status, operation, triggerSource, search, submittedBy });
  const reqSeqRef = useRef(0);

  useEffect(() => {
    const prev = prevFilterRef.current;
    const filterChanged =
      prev.type !== type ||
      prev.status !== status ||
      prev.operation !== operation ||
      prev.triggerSource !== triggerSource ||
      prev.search !== search ||
      prev.submittedBy !== submittedBy;

    if (filterChanged) {
      prevFilterRef.current = { type, status, operation, triggerSource, search, submittedBy };
      setSelectedIds([]);
      if (page !== 1) {
        setPage(1);
        return;
      }
    }
    loadQueue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, status, operation, triggerSource, search, submittedBy, page, pageSize]);

  const loadQueue = async () => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    try {
      const data = await moderationApi.getQueue({
        type,
        status,
        operation,
        triggerSource,
        search,
        submittedBy,
        page,
        limit: pageSize,
      });
      if (seq !== reqSeqRef.current) return;
      setItems(data.items || []);
      setTotal(data.total || 0);
      setSelectedIds([]);
    } catch (error) {
      if (seq !== reqSeqRef.current) return;
      console.error('Failed to load moderation queue:', error);
      toast.error(error.message || '加载审核队列失败');
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  };

  const afterAction = () => {
    loadQueue();
    if (onModerationComplete) onModerationComplete();
  };

  const isSelfRestricted = (item) =>
    Boolean(!isAdmin && user?.id && Number(item.submittedBy) === Number(user.id));

  const pendingItemsOnPage = items.filter(
    (i) => i.status === 'pending' && !isSelfRestricted(i)
  );
  const allPendingSelected =
    pendingItemsOnPage.length > 0 &&
    pendingItemsOnPage.every((i) => selectedIds.includes(i.id));

  const toggleSelectAll = (checked) => {
    if (checked) {
      setSelectedIds(pendingItemsOnPage.map((i) => i.id));
    } else {
      setSelectedIds([]);
    }
  };

  const toggleSelectOne = (id, checked) => {
    setSelectedIds((prev) =>
      checked ? [...new Set([...prev, id])] : prev.filter((item) => item !== id)
    );
  };

  const handleApprove = async (item) => {
    if (busyId === item.id) return;
    setBusyId(item.id);
    try {
      await moderationApi.approveItem(item.id);
      toast.success(`${item.typeLabel || '内容'}已批准`);
      afterAction();
    } catch (error) {
      console.error('Failed to approve:', error);
      toast.error(error.message || '批准失败');
    } finally {
      setBusyId(null);
    }
  };

  const openRejectDialog = (item) => {
    setRejectTarget(item);
    setRejectCategory('');
    setRejectReason('');
  };

  const handleConfirmReject = async () => {
    if (!rejectTarget || busyId === rejectTarget.id) return;
    setBusyId(rejectTarget.id);
    try {
      await moderationApi.rejectItem(rejectTarget.id, {
        reasonCategory: rejectCategory || undefined,
        reason: rejectReason.trim() || undefined,
      });
      toast.success(`${rejectTarget.typeLabel || '内容'}已驳回`);
      setRejectTarget(null);
      setRejectCategory('');
      setRejectReason('');
      afterAction();
    } catch (error) {
      console.error('Failed to reject:', error);
      toast.error(error.message || '驳回失败');
    } finally {
      setBusyId(null);
    }
  };

  // 一站式详情弹窗
  const handleOpenDetail = async (item) => {
    setDetailOpen(true);
    setDetailLoading(true);
    setDetailData(null);
    try {
      const data = await moderationApi.getItemDetail(item.id);
      setDetailData(data);
    } catch (error) {
      console.error('Failed to load moderation item detail:', error);
      toast.error(error.message || '加载审核详情失败');
      setDetailOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleDetailApprove = async (item) => {
    setDetailSubmitting(true);
    try {
      await moderationApi.approveItem(item.id);
      toast.success(`${item.typeLabel || '内容'}已批准`);
      setDetailOpen(false);
      afterAction();
    } catch (error) {
      toast.error(error.message || '批准失败');
    } finally {
      setDetailSubmitting(false);
    }
  };

  const handleDetailReject = async (item, payload) => {
    setDetailSubmitting(true);
    try {
      await moderationApi.rejectItem(item.id, payload);
      toast.success(`${item.typeLabel || '内容'}已驳回`);
      setDetailOpen(false);
      afterAction();
    } catch (error) {
      toast.error(error.message || '驳回失败');
    } finally {
      setDetailSubmitting(false);
    }
  };

  // 批量审批
  const handleBatchApprove = async () => {
    if (selectedIds.length === 0 || batchBusy) return;
    setBatchBusy(true);
    try {
      const res = await moderationApi.batchReview({
        itemIds: selectedIds,
        action: 'approve',
      });
      if (res.failedCount > 0) {
        toast.warning(res.message || `已通过 ${res.succeededCount} 项，失败 ${res.failedCount} 项`);
      } else {
        toast.success(res.message || `已批量通过 ${res.succeededCount} 项`);
      }
      afterAction();
    } catch (error) {
      toast.error(error.message || '批量通过失败');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleBatchRejectConfirm = async () => {
    if (selectedIds.length === 0 || batchBusy) return;
    setBatchBusy(true);
    try {
      const res = await moderationApi.batchReview({
        itemIds: selectedIds,
        action: 'reject',
        reasonCategory: batchRejectCategory || undefined,
        reason: batchRejectReason.trim() || undefined,
      });
      if (res.failedCount > 0) {
        toast.warning(res.message || `已驳回 ${res.succeededCount} 项，失败 ${res.failedCount} 项`);
      } else {
        toast.success(res.message || `已批量驳回 ${res.succeededCount} 项`);
      }
      setBatchRejectOpen(false);
      setBatchRejectCategory('');
      setBatchRejectReason('');
      afterAction();
    } catch (error) {
      toast.error(error.message || '批量驳回失败');
    } finally {
      setBatchBusy(false);
    }
  };

  if (loading && items.length === 0) {
    return <Loading text="加载中..." className="py-12" />;
  }

  return (
    <div className="space-y-4">
      {/* 批量操作工具栏（有待审条目时展示全选与批量按钮） */}
      {pendingItemsOnPage.length > 0 && (
        <div className="flex items-center justify-between gap-3 flex-wrap rounded-lg border border-border bg-muted/30 px-4 py-2.5">
          <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
            <Checkbox
              checked={allPendingSelected}
              onCheckedChange={toggleSelectAll}
              disabled={batchBusy}
            />
            <span>
              全选本页待审项（{selectedIds.length}/{pendingItemsOnPage.length}）
            </span>
          </label>

          {selectedIds.length > 0 && (
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                onClick={handleBatchApprove}
                disabled={batchBusy}
                className="h-7 text-xs gap-1"
              >
                {batchBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                批量批准 ({selectedIds.length})
              </Button>
              <Button
                size="sm"
                variant="destructive"
                onClick={() => {
                  setBatchRejectCategory('');
                  setBatchRejectReason('');
                  setBatchRejectOpen(true);
                }}
                disabled={batchBusy}
                className="h-7 text-xs gap-1"
              >
                <XCircle className="h-3.5 w-3.5" />
                批量驳回 ({selectedIds.length})
              </Button>
            </div>
          )}
        </div>
      )}

      {items.length === 0 ? (
        <div className="card-base p-12">
          <div className="text-center text-muted-foreground">
            <Clock className="h-12 w-12 mx-auto mb-4 opacity-50" />
            <p>暂无符合条件的审核内容</p>
          </div>
        </div>
      ) : (
        <>
          <div className="space-y-3">
            {items.map((item) => {
              const isBusy = busyId === item.id;
              const isPending = item.status === 'pending';
              const selfRestricted = isSelfRestricted(item);
              const isSelected = selectedIds.includes(item.id);

              return (
                <div
                  key={item.id}
                  className={cn(
                    'card-base p-5 transition-colors hover:border-muted-foreground/40',
                    isSelected && 'border-primary/60 bg-primary/5'
                  )}
                >
                  <div className="flex items-start gap-3">
                    {isPending && (
                      <div className="pt-0.5 shrink-0">
                        <Checkbox
                          checked={isSelected}
                          onCheckedChange={(checked) => toggleSelectOne(item.id, Boolean(checked))}
                          disabled={batchBusy || isBusy || selfRestricted}
                          title={selfRestricted ? '不能审批自己提交的内容' : undefined}
                        />
                      </div>
                    )}

                    <div className="flex-1 min-w-0 space-y-3">
                      {/* 顶部元信息徽章行 */}
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center flex-wrap gap-1.5">
                          <span className="font-mono text-xs text-muted-foreground">#{item.id}</span>
                          <Badge variant={item.badgeVariant || 'secondary'} className="text-xs">
                            {item.typeLabel || item.targetType}
                          </Badge>
                          <ModerationOperationBadge operation={item.operation} mode={item.mode} />
                          <ModerationTriggerBadge triggerSource={item.triggerSource} />
                          <ModerationLiveStatusBadge liveStatus={item.liveStatus} />
                          {!isPending && <ModerationStatusBadge status={item.status} />}
                        </div>

                        <span className="text-xs text-muted-foreground">
                          由{' '}
                          <span className="text-foreground font-medium">
                            {item.submitterName || item.submitterUsername || '未知'}
                          </span>{' '}
                          提交于 <Time date={item.createdAt} />
                        </span>
                      </div>

                      {/* 声明式内容主体（零硬编码） */}
                      <ModerationSnapshotPreview item={item} />

                      {/* 操作栏或历史结论 */}
                      <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                        {isPending ? (
                          <div className="flex items-center gap-2 flex-wrap">
                            <Button
                              size="sm"
                              onClick={() => handleApprove(item)}
                              disabled={isBusy || batchBusy || selfRestricted}
                              title={selfRestricted ? '不能审批自己提交的内容' : undefined}
                              className="h-8 text-xs gap-1.5"
                            >
                              {isBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <CheckCircle2 className="h-3.5 w-3.5" />
                              )}
                              批准
                            </Button>
                            <Button
                              size="sm"
                              variant="destructive"
                              onClick={() => openRejectDialog(item)}
                              disabled={isBusy || batchBusy || selfRestricted}
                              title={selfRestricted ? '不能审批自己提交的内容' : undefined}
                              className="h-8 text-xs gap-1.5"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              驳回
                            </Button>
                            {selfRestricted && (
                              <span className="text-[11px] text-amber-600 dark:text-amber-400">
                                不可自审，请交由其他审核员处理
                              </span>
                            )}
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleOpenDetail(item)}
                              disabled={isBusy || batchBusy}
                              className="h-8 text-xs gap-1.5"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              详情 / 联动处置
                            </Button>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between w-full gap-2 flex-wrap">
                            <div className="text-xs text-muted-foreground flex items-center flex-wrap gap-x-2 gap-y-1">
                              {item.reviewerUsername && (
                                <span>审核人：{item.reviewerName || item.reviewerUsername}</span>
                              )}
                              {item.reviewedAt && (
                                <span>
                                  · <Time date={item.reviewedAt} />
                                </span>
                              )}
                              {item.reason && <span>· 说明：{item.reason}</span>}
                              {Array.isArray(item.resolutionActions) &&
                                item.resolutionActions.map((act, idx) => (
                                  <Badge key={`${act.key}-${idx}`} variant="outline" className="text-[11px]">
                                    {act.label}
                                  </Badge>
                                ))}
                            </div>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => handleOpenDetail(item)}
                              className="h-7 text-xs gap-1"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              查看详情
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {total > 0 && (
            <Pager
              total={total}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}
              pageSizeOptions={[10, 20, 50]}
            />
          )}
        </>
      )}

      {/* 单条快捷驳回弹窗 */}
      <Dialog open={!!rejectTarget} onOpenChange={(open) => !open && setRejectTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>驳回{rejectTarget?.typeLabel || '内容'}</DialogTitle>
            <DialogDescription>
              可快捷选择原因模板或填写自定义说明，将记录在审核历史中并通知提交者。如需联动删除或封禁，请点「详情 / 联动处置」。
            </DialogDescription>
          </DialogHeader>

          <RejectReasonFields
            presets={rejectReasons}
            category={rejectCategory}
            reason={rejectReason}
            onCategoryChange={setRejectCategory}
            onReasonChange={setRejectReason}
            disabled={busyId === rejectTarget?.id}
            placeholder="例如：内容包含广告推广 / 违反社区规范..."
          />

          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectTarget(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={handleConfirmReject}
              disabled={busyId === rejectTarget?.id}
            >
              {busyId === rejectTarget?.id && <Loader2 className="h-4 w-4 animate-spin" />}
              确认驳回
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 批量驳回弹窗 */}
      <Dialog open={batchRejectOpen} onOpenChange={setBatchRejectOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>批量驳回 {selectedIds.length} 项待审内容</DialogTitle>
            <DialogDescription>
              所选待审项将逐条执行驳回并分别通知各自提交者。
            </DialogDescription>
          </DialogHeader>

          <RejectReasonFields
            presets={rejectReasons}
            category={batchRejectCategory}
            reason={batchRejectReason}
            onCategoryChange={setBatchRejectCategory}
            onReasonChange={setBatchRejectReason}
            disabled={batchBusy}
            placeholder="填写统一驳回原因（选填）..."
          />

          <DialogFooter>
            <Button variant="outline" onClick={() => setBatchRejectOpen(false)} disabled={batchBusy}>
              取消
            </Button>
            <Button variant="destructive" onClick={handleBatchRejectConfirm} disabled={batchBusy}>
              {batchBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              确认批量驳回
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 一站式详情与联动处置弹窗 */}
      <ModerationDetailDialog
        open={detailOpen}
        onOpenChange={setDetailOpen}
        detail={detailData}
        loading={detailLoading}
        submitting={detailSubmitting}
        onApprove={handleDetailApprove}
        onReject={handleDetailReject}
        onFilterBySubmitter={onFilterBySubmitter}
      />
    </div>
  );
}
