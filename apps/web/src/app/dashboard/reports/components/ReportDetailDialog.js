'use client';

import { useState, useEffect } from 'react';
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
import { Textarea } from '@/components/ui/textarea';
import { Separator } from '@/components/ui/separator';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  CheckCircle2,
  XCircle,
  RotateCcw,
  ExternalLink,
  Users,
  ShieldAlert,
  Loader2,
  AlertTriangle,
  History,
  UserX,
} from 'lucide-react';
import Link from '@/components/common/Link';
import Time from '@/components/common/Time';
import { clientExtensionRegistry } from '@/extensions/client';
import { cn } from '@/lib/utils';
import {
  ReportTypeBadge,
  ReportStatusBadge,
  ReportSeverityBadge,
  TargetLiveStatusBadge,
  getReportCaseHref,
} from '@/app/dashboard/reports/components/ReportBadges';

/**
 * 复用的处置动作选项卡片（供内容级动作与用户级处罚共用）
 */
function ActionOptionCard({ label, description, selected, destructive, disabled, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'text-left rounded-md border p-2.5 transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-50',
        selected
          ? destructive
            ? 'border-destructive bg-destructive/10'
            : 'border-primary bg-primary/5'
          : 'border-border bg-background hover:bg-accent/50'
      )}
    >
      <div className={cn('text-xs font-medium', destructive && 'text-destructive')}>
        {label}
      </div>
      {description && (
        <div className="text-[11px] text-muted-foreground mt-0.5">{description}</div>
      )}
    </button>
  );
}

/**
 * 底座通用目标快照详情渲染器（覆盖 user / topic / post 及未来绝大多数新业务，零硬编码）
 */
function GenericSnapshotDetail({ reportCase }) {
  const snapshot = reportCase?.targetSnapshot;
  if (!snapshot) {
    return (
      <p className="text-sm text-muted-foreground">
        目标 #{reportCase?.targetId}（无可用取证快照）
      </p>
    );
  }

  return (
    <div className="space-y-2.5">
      {snapshot.title && (
        <p className="font-medium text-sm text-foreground break-words">
          {snapshot.title}
        </p>
      )}

      {Array.isArray(snapshot.meta) && snapshot.meta.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {snapshot.meta.map((item, idx) => (
            <span
              key={`${item.label}-${idx}`}
              className="inline-flex items-center gap-1 rounded border border-border/60 bg-background px-2 py-0.5 text-xs text-muted-foreground"
            >
              <span>{item.label}:</span>
              <span className="text-foreground font-medium">{item.value}</span>
            </span>
          ))}
        </div>
      )}

      {(snapshot.content || snapshot.excerpt) && (
        <div className="max-h-56 overflow-y-auto rounded border border-border/60 bg-background p-2.5 text-sm whitespace-pre-wrap break-words text-foreground/90">
          {snapshot.content || snapshot.excerpt}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        {snapshot.author?.username && (
          <span>
            作者: {snapshot.author.name || snapshot.author.username} (@{snapshot.author.username})
          </span>
        )}
        {snapshot.capturedAt && (
          <span>
            快照时间: <Time date={snapshot.capturedAt} />
          </span>
        )}
      </div>
    </div>
  );
}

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
  const [verdict, setVerdict] = useState('resolve');
  const [targetAction, setTargetAction] = useState('none');
  const [userAction, setUserAction] = useState('none');
  const [banDuration, setBanDuration] = useState('10080'); // 默认 7 天
  const [note, setNote] = useState('');
  const [reopenMode, setReopenMode] = useState(false);
  const [reopenNote, setReopenNote] = useState('');

  // 每次切换案件或重新打开时重置表单
  useEffect(() => {
    setVerdict('resolve');
    setTargetAction('none');
    setUserAction('none');
    setBanDuration('10080');
    setNote('');
    setReopenMode(false);
    setReopenNote('');
  }, [detail?.id, open]);

  const extRenderer = detail
    ? clientExtensionRegistry.getReportTarget(detail.reportType)
    : null;
  const ExtDetail = extRenderer?.detail || null;
  const targetHref = getReportCaseHref(detail);
  const primaryEvidenceSnapshot =
    detail?.reports?.find((r) => r.evidenceSnapshot)?.evidenceSnapshot || null;

  const targetActions = detail?.availableActions?.targetActions || [];
  const userActions = detail?.availableActions?.userActions || [];
  const banActionMeta = userActions.find((a) => a.key === 'ban_user');
  const banDurationOptions = banActionMeta?.durationOptions || [];

  const handleSubmitResolve = async () => {
    const payload = {
      verdict,
      note: note.trim(),
    };
    if (verdict === 'resolve') {
      payload.targetAction = targetAction !== 'none' ? targetAction : null;
      payload.userAction = userAction !== 'none' ? userAction : null;
      if (payload.userAction === 'ban_user') {
        payload.banDuration = banDuration === 'permanent' ? null : Number(banDuration);
      }
    }
    await onResolve(payload);
  };

  const handleSubmitReopen = async () => {
    const ok = await onReopen(reopenNote.trim());
    if (ok) {
      setReopenMode(false);
      setReopenNote('');
    }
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
              {/* 1. 被举报目标取证快照区 */}
              <section className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Label className="text-sm font-semibold">目标取证快照</Label>
                    <TargetLiveStatusBadge liveStatus={detail.liveStatus} />
                  </div>
                  {targetHref && (
                    <Link
                      href={targetHref}
                      target="_blank"
                      className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                    >
                      查看原内容
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  )}
                </div>

                <div className="rounded-lg border border-border bg-muted/40 p-3.5">
                  {ExtDetail ? (
                    <ExtDetail
                      reportCase={detail}
                      evidenceSnapshot={primaryEvidenceSnapshot}
                    />
                  ) : (
                    <GenericSnapshotDetail reportCase={detail} />
                  )}
                </div>
              </section>

              {/* 2. 被举报主体与累犯画像 */}
              {detail.targetUser && (
                <section className="rounded-lg border border-border bg-card p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="text-muted-foreground">被举报主体：</span>
                      <Link
                        href={`/users/${detail.targetUser.username}`}
                        target="_blank"
                        className="font-medium text-primary hover:underline"
                      >
                        {detail.targetUser.name || detail.targetUser.username} (@{detail.targetUser.username})
                      </Link>
                      {detail.targetUser.isBanned && (
                        <Badge variant="destructive" className="text-[11px] px-1.5 py-0">
                          <UserX className="h-3 w-3 mr-1" />
                          封禁中
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      历史共涉及 <span className="font-medium text-foreground">{detail.targetUser.totalCases}</span> 起案件
                      （已核实违规 <span className="font-medium text-destructive">{detail.targetUser.resolvedCases}</span> 起 · 待处理 {detail.targetUser.pendingCases} 起 · 驳回 {detail.targetUser.dismissedCases} 起）
                    </p>
                  </div>
                  {onFilterByTargetUser && detail.targetUser.totalCases > 1 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => onFilterByTargetUser(detail.targetUser)}
                    >
                      <History className="h-3.5 w-3.5 mr-1.5" />
                      查看该用户全部案件
                    </Button>
                  )}
                </section>
              )}

              {/* 3. 聚合的举报明细列表 */}
              <section className="space-y-2">
                <Label className="text-sm font-semibold">
                  举报明细（共 {detail.reports?.length || 0} 条）
                </Label>
                <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                  {(detail.reports || []).map((item) => (
                    <div
                      key={item.id}
                      className="rounded-lg border border-border/80 bg-background p-3 space-y-2 text-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-foreground">
                            {item.reporterName || item.reporterUsername}
                          </span>
                          <span className="text-muted-foreground">@{item.reporterUsername}</span>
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
                      {/* 当同一案件有多条举报且各举报人视角取证不同时，按条展示独立证据快照 */}
                      {item.evidenceSnapshot &&
                        ExtDetail &&
                        (detail.reports?.length || 0) > 1 && (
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

              {/* 4. 处置工作区 / 结案记录 */}
              {detail.status === 'pending' ? (
                <section className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-sm font-semibold flex items-center gap-1.5">
                      <ShieldAlert className="h-4 w-4 text-primary" />
                      治理处置
                    </Label>
                    <div className="inline-flex rounded-lg border border-border p-0.5 bg-muted/40">
                      <button
                        type="button"
                        onClick={() => setVerdict('resolve')}
                        disabled={submitting}
                        className={cn(
                          'px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer',
                          verdict === 'resolve'
                            ? 'bg-background text-emerald-700 dark:text-emerald-400 shadow-xs'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                      >
                        确认违规并处理
                      </button>
                      <button
                        type="button"
                        onClick={() => setVerdict('dismiss')}
                        disabled={submitting}
                        className={cn(
                          'px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer',
                          verdict === 'dismiss'
                            ? 'bg-background text-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                      >
                        驳回举报（无违规）
                      </button>
                    </div>
                  </div>

                  {verdict === 'resolve' && (
                    <div className="space-y-4 rounded-lg border border-border bg-muted/20 p-4">
                      {/* 4.1 内容级处置动作 */}
                      {targetActions.length > 0 && (
                        <div className="space-y-2">
                          <Label className="text-xs font-medium text-muted-foreground">
                            目标内容处置
                          </Label>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <ActionOptionCard
                              label="仅标记已处理"
                              description="不修改原内容，仅核实结案"
                              selected={targetAction === 'none'}
                              disabled={submitting}
                              onClick={() => setTargetAction('none')}
                            />
                            {targetActions.map((act) => (
                              <ActionOptionCard
                                key={act.key}
                                label={act.label}
                                description={act.description}
                                selected={targetAction === act.key}
                                destructive={act.variant === 'destructive'}
                                disabled={submitting}
                                onClick={() => setTargetAction(act.key)}
                              />
                            ))}
                          </div>
                        </div>
                      )}

                      {/* 4.2 叠加用户级处罚 */}
                      {userActions.length > 0 && (
                        <div className="space-y-2">
                          <Label className="text-xs font-medium text-muted-foreground">
                            叠加用户处罚（可选）
                          </Label>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <ActionOptionCard
                              label="不处罚用户"
                              description="仅做内容处置或记录"
                              selected={userAction === 'none'}
                              disabled={submitting}
                              onClick={() => setUserAction('none')}
                            />
                            {userActions.map((act) => (
                              <ActionOptionCard
                                key={act.key}
                                label={act.label}
                                description={act.description}
                                selected={userAction === act.key}
                                destructive={act.variant === 'destructive'}
                                disabled={submitting}
                                onClick={() => setUserAction(act.key)}
                              />
                            ))}
                          </div>

                          {userAction === 'ban_user' && banDurationOptions.length > 0 && (
                            <div className="pt-1 flex items-center gap-3">
                              <Label className="text-xs shrink-0">封禁时长</Label>
                              <Select
                                value={banDuration}
                                onValueChange={setBanDuration}
                                disabled={submitting}
                              >
                                <SelectTrigger className="w-44 h-8 text-xs">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {banDurationOptions.map((opt) => (
                                    <SelectItem
                                      key={opt.value === null ? 'permanent' : String(opt.value)}
                                      value={opt.value === null ? 'permanent' : String(opt.value)}
                                    >
                                      {opt.label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 4.3 内部审计备注 */}
                  <div className="space-y-1.5">
                    <Label htmlFor="case-resolve-note" className="text-xs font-medium">
                      内部审计备注（可选，仅管理员可见，不会直接发送给用户）
                    </Label>
                    <Textarea
                      id="case-resolve-note"
                      placeholder={
                        verdict === 'resolve'
                          ? '记录核实依据与处置理由...'
                          : '记录驳回原因，便于后续审计追溯...'
                      }
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      disabled={submitting}
                      maxLength={500}
                      className="min-h-20 text-sm resize-none"
                    />
                  </div>
                </section>
              ) : (
                <section className="space-y-3 rounded-lg border border-border bg-muted/30 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-medium">结案审计记录</div>
                    <div className="text-xs text-muted-foreground">
                      处理人：{detail.resolverName || detail.resolverUsername || `#${detail.resolvedBy}`} ·{' '}
                      <Time date={detail.resolvedAt} />
                    </div>
                  </div>

                  {Array.isArray(detail.resolutionActions) &&
                    detail.resolutionActions.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {detail.resolutionActions.map((act, idx) => (
                          <Badge key={`${act.key}-${idx}`} variant="secondary" className="text-xs">
                            {act.summary || act.label || act.key}
                          </Badge>
                        ))}
                      </div>
                    )}

                  {detail.resolverNote && (
                    <div className="rounded border border-border/60 bg-background p-2.5 text-xs whitespace-pre-wrap text-foreground/90">
                      {detail.resolverNote}
                    </div>
                  )}

                  {reopenMode ? (
                    <div className="space-y-2 pt-2 border-t border-border/60">
                      <Label htmlFor="reopen-note" className="text-xs">
                        重开说明（可选）
                      </Label>
                      <Textarea
                        id="reopen-note"
                        placeholder="说明重新打开该案件的原因..."
                        value={reopenNote}
                        onChange={(e) => setReopenNote(e.target.value)}
                        disabled={submitting}
                        maxLength={500}
                        className="min-h-16 text-xs resize-none"
                      />
                      <div className="flex items-center gap-2 justify-end">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setReopenMode(false)}
                          disabled={submitting}
                        >
                          取消
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          onClick={handleSubmitReopen}
                          disabled={submitting}
                        >
                          {submitting && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
                          确认重开案件
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="pt-1 flex justify-end">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setReopenMode(true)}
                      >
                        <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                        重新打开案件
                      </Button>
                    </div>
                  )}
                </section>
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
            {detail?.status === 'pending' && (
              <Button
                type="button"
                onClick={handleSubmitResolve}
                disabled={submitting || loading}
                className={
                  verdict === 'resolve'
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : ''
                }
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                ) : verdict === 'resolve' ? (
                  <CheckCircle2 className="h-4 w-4 mr-1.5" />
                ) : (
                  <XCircle className="h-4 w-4 mr-1.5" />
                )}
                {verdict === 'resolve' ? '确认处理并结案' : '确认驳回举报'}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
