'use client';

import { useState, useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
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
  Loader2,
  UserX,
  AlertTriangle,
  History,
  Filter,
} from 'lucide-react';
import Link from '@/components/common/Link';
import Time from '@/components/common/Time';
import { cn } from '@/lib/utils';
import {
  ModerationStatusBadge,
  ModerationOperationBadge,
  ModerationTriggerBadge,
  ModerationLiveStatusBadge,
  ModerationSnapshotPreview,
  RejectReasonFields,
} from './ModerationBadges';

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
 * 审核项一站式详情与处置弹窗（零业务硬编码，支持通过/驳回原因预设/内容联动删帖/提交者封禁）
 */
export function ModerationDetailDialog({
  open,
  onOpenChange,
  detail,
  loading,
  submitting,
  onApprove,
  onReject,
  onFilterBySubmitter,
}) {
  const [decision, setDecision] = useState('approve');
  const [reasonCategory, setReasonCategory] = useState('');
  const [reason, setReason] = useState('');
  const [targetAction, setTargetAction] = useState('none');
  const [userAction, setUserAction] = useState('none');
  const [banDuration, setBanDuration] = useState('10080'); // 默认 7 天

  useEffect(() => {
    setDecision('approve');
    setReasonCategory('');
    setReason('');
    setTargetAction('none');
    setUserAction('none');
    setBanDuration('10080');
  }, [detail?.id, open]);

  const capabilities = detail?.capabilities || {};
  const rejectActions = capabilities.rejectActions || [];
  const rejectReasons = detail?.rejectReasons || [];
  const banDurationOptions = detail?.banDurationOptions || [];

  const handleSubmit = async () => {
    if (!detail) return;
    if (decision === 'approve') {
      await onApprove(detail);
      return;
    }

    const payload = {
      reasonCategory: reasonCategory || undefined,
      reason: reason.trim() || undefined,
      targetAction: targetAction !== 'none' ? targetAction : undefined,
      userAction: userAction === 'ban' ? 'ban' : 'none',
    };
    if (payload.userAction === 'ban') {
      payload.banDuration = banDuration === 'permanent' ? null : Number(banDuration);
    }
    await onReject(detail, payload);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[88vh] flex flex-col p-0 overflow-hidden">
        <DialogHeader className="px-6 pt-5 pb-3 border-b border-border shrink-0">
          <DialogTitle className="flex flex-wrap items-center gap-2 text-base">
            <span>审核项 {detail ? `#${detail.id}` : ''}</span>
            {detail && (
              <>
                <Badge variant={detail.badgeVariant || 'secondary'} className="text-xs">
                  {detail.typeLabel || detail.targetType}
                </Badge>
                <ModerationStatusBadge status={detail.status} />
                <ModerationOperationBadge operation={detail.operation} mode={detail.mode} />
                <ModerationTriggerBadge triggerSource={detail.triggerSource} />
                <ModerationLiveStatusBadge liveStatus={detail.liveStatus} />
              </>
            )}
          </DialogTitle>
          <DialogDescription className="text-xs">
            查看完整内容快照与变更对比，并执行通过、驳回或联动处置。
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-5">
          {loading || !detail ? (
            <div className="py-12 flex items-center justify-center text-muted-foreground gap-2 text-sm">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>加载审核详情...</span>
            </div>
          ) : (
            <>
              {/* 提交者信息栏 */}
              <div className="rounded-lg border border-border bg-muted/20 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-muted-foreground">提交者：</span>
                    {detail.submitter ? (
                      <>
                        <Link
                          href={`/users/${detail.submitter.username}`}
                          target="_blank"
                          className="font-medium text-foreground hover:text-primary hover:underline"
                        >
                          {detail.submitter.name || detail.submitter.username} (@{detail.submitter.username})
                        </Link>
                        {detail.submitter.isBanned && (
                          <Badge variant="destructive" className="text-[11px] px-1.5 py-0">
                            封禁中
                          </Badge>
                        )}
                        {detail.submitter.isDeleted && (
                          <Badge variant="outline" className="text-[11px] px-1.5 py-0 text-muted-foreground">
                            已注销
                          </Badge>
                        )}
                      </>
                    ) : (
                      <span className="text-muted-foreground">未知用户</span>
                    )}
                  </div>
                  <div className="text-muted-foreground">
                    提交时间：<Time date={detail.createdAt} />
                    {detail.scopeKey && <span className="ml-3 font-mono">范围：{detail.scopeKey}</span>}
                  </div>
                </div>

                {detail.submitter && onFilterBySubmitter && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs gap-1"
                    onClick={() => {
                      onFilterBySubmitter(detail.submitter);
                      onOpenChange(false);
                    }}
                  >
                    <Filter className="h-3 w-3" />
                    查看此人提交
                  </Button>
                )}
              </div>

              {/* 完整声明式快照区 */}
              <div className="space-y-2">
                <Label className="text-xs text-muted-foreground">待审内容详情</Label>
                <div className="rounded-lg border border-border p-4 bg-card">
                  <ModerationSnapshotPreview item={detail} full />
                </div>
              </div>

              <Separator />

              {/* 处理结果（已终结状态）或 审批操作表单（pending 状态） */}
              {detail.status !== 'pending' ? (
                <div className="rounded-lg border border-border bg-muted/20 p-4 space-y-2 text-xs">
                  <div className="flex items-center gap-1.5 font-medium text-foreground">
                    <History className="h-3.5 w-3.5" />
                    <span>审核处理记录</span>
                  </div>
                  <div className="text-muted-foreground space-y-1">
                    <div>
                      最终状态：<span className="text-foreground font-medium">{detail.status}</span>
                      {detail.reviewer && (
                        <span className="ml-3">
                          审核人：{detail.reviewer.name || detail.reviewer.username}
                        </span>
                      )}
                      {detail.reviewedAt && (
                        <span className="ml-3">
                          时间：<Time date={detail.reviewedAt} />
                        </span>
                      )}
                    </div>
                    {detail.reason && (
                      <div>
                        处理说明：<span className="text-foreground">{detail.reason}</span>
                      </div>
                    )}
                    {Array.isArray(detail.resolutionActions) && detail.resolutionActions.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {detail.resolutionActions.map((act, idx) => (
                          <Badge key={`${act.key}-${idx}`} variant="outline" className="text-[11px]">
                            联动处置：{act.label}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : capabilities.isSelfSubmission ? (
                <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 flex items-center gap-2 text-xs text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>这是你自己提交的内容，普通审核员不能审批自己的提交，请交由其他审核员处理。</span>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* 结论切换 */}
                  <div className="space-y-2">
                    <Label className="text-xs text-muted-foreground">审核结论</Label>
                    <div className="grid grid-cols-2 gap-2.5">
                      <ActionOptionCard
                        label="批准通过"
                        description={
                          detail.mode === 'stage'
                            ? '将暂存的新内容写回线上生效并通知提交者'
                            : '公开展示该内容并触发通知/统计与领域事件'
                        }
                        selected={decision === 'approve'}
                        disabled={submitting}
                        onClick={() => setDecision('approve')}
                      />
                      <ActionOptionCard
                        label="驳回内容"
                        description={
                          detail.mode === 'stage'
                            ? '丢弃本次待审修改，线上继续保持原内容'
                            : '标记为审核未通过（可选联动删除或封禁）'
                        }
                        selected={decision === 'reject'}
                        destructive
                        disabled={submitting}
                        onClick={() => setDecision('reject')}
                      />
                    </div>
                  </div>

                  {/* 驳回细项：原因预设 + 说明 + 联动动作 */}
                  {decision === 'reject' && (
                    <div className="space-y-4 rounded-lg border border-destructive/20 bg-destructive/5 p-4">
                      <RejectReasonFields
                        presets={rejectReasons}
                        category={reasonCategory}
                        reason={reason}
                        onCategoryChange={setReasonCategory}
                        onReasonChange={setReason}
                        disabled={submitting}
                        showLabels
                        placeholder="填写具体驳回原因，帮助用户了解违规点..."
                      />

                      {rejectActions.length > 0 && (
                        <div className="space-y-1.5">
                          <Label className="text-xs">内容联动处置</Label>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <ActionOptionCard
                              label="仅驳回（允许修改重提）"
                              description="保留待审记录供作者修改后重新提交"
                              selected={targetAction === 'none'}
                              disabled={submitting}
                              onClick={() => setTargetAction('none')}
                            />
                            {rejectActions.map((act) => (
                              <ActionOptionCard
                                key={act.key}
                                label={act.label}
                                description={act.description}
                                selected={targetAction === act.key}
                                destructive={act.destructive}
                                disabled={submitting}
                                onClick={() => setTargetAction(act.key)}
                              />
                            ))}
                          </div>
                        </div>
                      )}

                      {capabilities.canBanSubmitter && (
                        <div className="space-y-2">
                          <Label className="text-xs flex items-center gap-1">
                            <UserX className="h-3.5 w-3.5" />
                            提交者联动处罚
                          </Label>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <ActionOptionCard
                              label="不处罚账号"
                              description="仅处理本次提交内容"
                              selected={userAction === 'none'}
                              disabled={submitting}
                              onClick={() => setUserAction('none')}
                            />
                            <ActionOptionCard
                              label="同时封禁提交者"
                              description="在本次审核事务内同步封禁该账号"
                              selected={userAction === 'ban'}
                              destructive
                              disabled={submitting}
                              onClick={() => setUserAction('ban')}
                            />
                          </div>

                          {userAction === 'ban' && banDurationOptions.length > 0 && (
                            <div className="flex items-center gap-2 pt-1">
                              <Label className="text-xs shrink-0">封禁时长：</Label>
                              <Select value={banDuration} onValueChange={setBanDuration} disabled={submitting}>
                                <SelectTrigger className="w-40 h-8 text-xs bg-background">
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

                  <div className="flex justify-end gap-2 pt-1">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => onOpenChange(false)}
                      disabled={submitting}
                    >
                      取消
                    </Button>
                    <Button
                      type="button"
                      variant={decision === 'reject' ? 'destructive' : 'default'}
                      onClick={handleSubmit}
                      disabled={submitting}
                      className="gap-1.5"
                    >
                      {submitting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : decision === 'approve' ? (
                        <CheckCircle2 className="h-4 w-4" />
                      ) : (
                        <XCircle className="h-4 w-4" />
                      )}
                      {decision === 'approve' ? '确认批准' : '确认驳回'}
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
