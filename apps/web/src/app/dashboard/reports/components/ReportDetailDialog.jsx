'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import {
  CheckCircle2,
  XCircle,
  Users,
  Loader2,
  AlertTriangle,
} from 'lucide-react';
import Time from '@/components/common/Time';
import { useAuth } from '@/contexts/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import { clientExtensionRegistry } from '@/extensions/client';
import {
  ReportTypeBadge,
  ReportStatusBadge,
  ReportSeverityBadge,
} from '@/app/dashboard/reports/components/ReportBadges';
import { ReportTargetEvidenceSection } from '@/app/dashboard/reports/components/ReportTargetEvidenceSection';
import { ReportDispositionForm } from '@/app/dashboard/reports/components/ReportDispositionForm';
import { ReportResolutionHistory } from '@/app/dashboard/reports/components/ReportResolutionHistory';

const DEFAULT_DISPOSITION_DRAFT = Object.freeze({
  verdict: 'resolve',
  targetAction: 'none',
  userAction: 'none',
  banDuration: '10080',
  note: '',
});

export function ReportDetailDialog({
  open,
  onOpenChange,
  detail,
  loading,
  submitting,
  onResolve,
  onReopen,
  onFilterByTargetUser,
}) {
  const { user } = useAuth();
  const { isAdmin } = usePermission();
  const [draft, setDraft] = useState(DEFAULT_DISPOSITION_DRAFT);
  const isSelfTargetedCase = Boolean(
    detail?.targetUserId && user?.id && Number(detail.targetUserId) === Number(user.id)
  );
  const selfCaseBlocked = Boolean(isSelfTargetedCase && !isAdmin);

  const patchDraft = useCallback((patch) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  }, []);

  // 每次切换案件或重新打开时重置表单
  useEffect(() => {
    setDraft(DEFAULT_DISPOSITION_DRAFT);
  }, [detail?.id, open]);

  const extRenderer = detail
    ? clientExtensionRegistry.getReportTarget(detail.reportType)
    : null;
  const ExtDetail = extRenderer?.detail || null;
  const reportList = detail?.reports || [];
  const primaryEvidenceSnapshot =
    reportList.find((r) => r.evidenceSnapshot)?.evidenceSnapshot || null;

  const handleSubmitResolve = async () => {
    const payload = {
      verdict: draft.verdict,
      note: draft.note.trim(),
    };
    if (draft.verdict === 'resolve') {
      payload.targetAction =
        draft.targetAction !== 'none' ? draft.targetAction : null;
      payload.userAction = draft.userAction !== 'none' ? draft.userAction : null;
      if (payload.userAction === 'ban_user') {
        payload.banDuration =
          draft.banDuration === 'permanent' ? null : Number(draft.banDuration);
      }
    }
    await onResolve(payload);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[88vh] flex flex-col p-0 overflow-hidden">
        <DialogHeader className="px-6 pt-5 pb-3 border-b border-border shrink-0">
          <DialogTitle className="flex flex-wrap items-center gap-2 text-base">
            <span>举报案件 {detail ? `#${detail.id}` : ''}</span>
            {detail && (
              <>
                <ReportTypeBadge
                  type={detail.reportType}
                  label={detail.reportTypeLabel}
                  variant={detail.badgeVariant}
                />
                <ReportStatusBadge status={detail.status} />
                <ReportSeverityBadge severity={detail.maxSeverity} />
                <Badge variant="outline" className="text-xs tabular-nums">
                  <Users className="h-3 w-3 mr-1" />
                  {detail.reportCount} 人举报
                </Badge>
                {detail.reopenedCount > 0 && (
                  <Badge variant="outline" className="text-xs text-blue-600 border-blue-200">
                    已重开 {detail.reopenedCount} 次
                  </Badge>
                )}
              </>
            )}
          </DialogTitle>
          <DialogDescription className="text-xs">
            审阅固化取证快照与全部举报明细，并在同一面板内完成组合处置或驳回
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-5">
          {loading ? (
            <div className="flex items-center justify-center py-16 text-sm text-muted-foreground gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在加载案件详情...
            </div>
          ) : !detail ? (
            <div className="py-12 text-center text-sm text-muted-foreground">
              暂无案件数据
            </div>
          ) : (
            <>
              <ReportTargetEvidenceSection
                detail={detail}
                ExtDetail={ExtDetail}
                primaryEvidenceSnapshot={primaryEvidenceSnapshot}
                onFilterByTargetUser={onFilterByTargetUser}
              />

              <section className="space-y-2">
                <Label className="text-sm font-semibold">
                  举报明细（共 {reportList.length} 条）
                </Label>
                <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                  {reportList.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-lg border border-border/80 bg-background p-3 space-y-2 text-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-foreground">
                            {item.reporterName || item.reporterUsername}
                          </span>
                          <span className="text-muted-foreground">
                            @{item.reporterUsername}
                          </span>
                          <Badge variant="secondary" className="text-[11px]">
                            {item.reasonCategoryLabel || item.reasonCategory}
                          </Badge>
                        </div>
                        <span className="text-muted-foreground">
                          <Time date={item.createdAt} />
                        </span>
                      </div>
                      <p className="text-sm text-foreground/90 whitespace-pre-wrap break-words">
                        {item.reason}
                      </p>
                      {item.evidenceSnapshot && ExtDetail && reportList.length > 1 && (
                        <div className="pt-2 border-t border-border/60">
                          <ExtDetail
                            reportCase={detail}
                            evidenceSnapshot={item.evidenceSnapshot}
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>

              <Separator />

              {detail.status === 'pending' ? (
                selfCaseBlocked ? (
                  <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 flex items-center gap-2 text-xs text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>该举报案件涉及您本人，为保证治理公正性，请交由其他管理员或版主处理。</span>
                  </div>
                ) : (
                  <ReportDispositionForm
                    draft={draft}
                    onDraftChange={patchDraft}
                    availableActions={detail.availableActions}
                    submitting={submitting}
                  />
                )
              ) : (
                <ReportResolutionHistory
                  key={detail.id}
                  detail={detail}
                  onReopen={onReopen}
                  submitting={submitting}
                />
              )}
            </>
          )}
        </div>

        {/* 底部操作栏 */}
        <div className="px-6 py-3.5 border-t border-border bg-muted/20 flex items-center justify-between gap-3 shrink-0">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            {detail?.status === 'pending' ? (
              <>
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  结案后将自动向本案全部 {detail.reportCount} 位举报人发送标准结论通知
                </span>
              </>
            ) : (
              <span>所有治理操作均记录于操作日志</span>
            )}
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              关闭
            </Button>
            {detail?.status === 'pending' && !selfCaseBlocked && (
              <Button
                type="button"
                onClick={handleSubmitResolve}
                disabled={submitting || loading}
                className={
                  draft.verdict === 'resolve'
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : ''
                }
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                ) : draft.verdict === 'resolve' ? (
                  <CheckCircle2 className="h-4 w-4 mr-1.5" />
                ) : (
                  <XCircle className="h-4 w-4 mr-1.5" />
                )}
                {draft.verdict === 'resolve' ? '确认处理并结案' : '确认驳回举报'}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
