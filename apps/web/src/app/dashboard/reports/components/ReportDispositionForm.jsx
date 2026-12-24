'use client';

import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ShieldAlert } from 'lucide-react';
import { ActionOptionCard } from '@/components/common/ActionOptionCard';
import { cn } from '@/lib/utils';

/**
 * 待处理举报案件的治理处置表单（结论切换 + 内容级动作 + 叠加用户处罚 + 内部审计备注）
 */
export function ReportDispositionForm({
  draft,
  onDraftChange,
  availableActions,
  submitting,
}) {
  const { verdict, targetAction, userAction, banDuration, note } = draft;
  const targetActions = availableActions?.targetActions || [];
  const userActions = availableActions?.userActions || [];
  const banActionMeta = userActions.find((a) => a.key === 'ban_user');
  const banDurationOptions = banActionMeta?.durationOptions || [];

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-sm font-semibold flex items-center gap-1.5">
          <ShieldAlert className="h-4 w-4 text-primary" />
          治理处置
        </Label>
        <div className="inline-flex rounded-lg border border-border p-0.5 bg-muted/40">
          <button
            type="button"
            onClick={() => onDraftChange({ verdict: 'resolve' })}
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
            onClick={() => onDraftChange({ verdict: 'dismiss' })}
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

      {verdict === 'resolve' && (targetActions.length > 0 || userActions.length > 0) && (
        <div className="space-y-4 rounded-lg border border-border bg-muted/20 p-4">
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
                  onClick={() => onDraftChange({ targetAction: 'none' })}
                />
                {targetActions.map((act) => (
                  <ActionOptionCard
                    key={act.key}
                    label={act.label}
                    description={act.description}
                    selected={targetAction === act.key}
                    destructive={act.variant === 'destructive'}
                    disabled={submitting}
                    onClick={() => onDraftChange({ targetAction: act.key })}
                  />
                ))}
              </div>
            </div>
          )}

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
                  onClick={() => onDraftChange({ userAction: 'none' })}
                />
                {userActions.map((act) => (
                  <ActionOptionCard
                    key={act.key}
                    label={act.label}
                    description={act.description}
                    selected={userAction === act.key}
                    destructive={act.variant === 'destructive'}
                    disabled={submitting}
                    onClick={() => onDraftChange({ userAction: act.key })}
                  />
                ))}
              </div>

              {userAction === 'ban_user' && banDurationOptions.length > 0 && (
                <div className="pt-1 flex items-center gap-3">
                  <Label className="text-xs shrink-0">封禁时长</Label>
                  <Select
                    value={banDuration}
                    onValueChange={(val) => onDraftChange({ banDuration: val })}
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
          onChange={(e) => onDraftChange({ note: e.target.value })}
          disabled={submitting}
          maxLength={500}
          className="min-h-20 text-sm resize-none"
        />
      </div>
    </section>
  );
}
