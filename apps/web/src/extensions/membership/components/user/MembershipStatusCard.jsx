'use client';

import { Crown, Sparkles, AlertCircle, XCircle, QrCode, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import Time from '@/components/common/Time';
import { formatFen, formatRemainingDays } from '@/lib/commerce';

/**
 * 个人中心会员页：当前会员状态卡 + 并行持有的其他有效等级 + 待支付订单提示条
 */
export function MembershipStatusCard({
  active,
  activeMemberships = [],
  pendingOrder,
  cancellingPending,
  resumingPending,
  checkingPending,
  onResumePending,
  onCheckPending,
  onCancelPending,
}) {
  const extraMemberships = activeMemberships.filter((m) => m.id !== active?.id);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border/60 bg-muted/30 p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div
              className="p-2.5 rounded-xl shrink-0"
              style={{
                backgroundColor: active?.plan?.color ? `${active.plan.color}1a` : 'hsl(var(--primary) / 0.1)',
                color: active?.plan?.color || 'hsl(var(--primary))',
              }}
            >
              <Crown className="h-6 w-6" />
            </div>
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
                  {active ? active.plan?.name : '会员中心'}
                </h1>
                {active ? (
                  <Badge variant="default" className="text-xs">
                    {active.expiresAt ? '生效中' : '终身会员'}
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-xs">
                    未开通
                  </Badge>
                )}
              </div>
              <p className="text-sm text-muted-foreground">
                {active ? (
                  active.expiresAt ? (
                    <>
                      当前会员将于 <Time date={active.expiresAt} /> 到期，续费可无缝顺延有效期。
                    </>
                  ) : (
                    '您已享有该等级终身有效权益。'
                  )
                ) : (
                  '开通会员即自动解锁对应专属身份与社区特权，支持多等级并行生效。'
                )}
              </p>
            </div>
          </div>

          {active?.expiresAt && (
            <div className="shrink-0 rounded-xl border border-border/60 bg-card/70 px-4 py-2.5 text-right">
              <div className="text-[11px] text-muted-foreground">剩余有效期</div>
              <div className="text-lg font-bold tabular-nums text-foreground">
                {formatRemainingDays(
                  Math.max(0, Math.ceil((new Date(active.expiresAt).getTime() - Date.now()) / 1000))
                )}
              </div>
            </div>
          )}
        </div>

        {/* 并行生效的其他等级 */}
        {extraMemberships.length > 0 && (
          <div className="mt-4 pt-4 border-t border-border/60 space-y-2">
            <div className="text-xs font-medium text-muted-foreground">同时生效的其他会员等级</div>
            <div className="flex flex-wrap gap-2">
              {extraMemberships.map((item) => (
                <div
                  key={item.id}
                  className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-xs"
                >
                  <Sparkles className="h-3.5 w-3.5" style={{ color: item.plan?.color || '#f59e0b' }} />
                  <span className="font-medium">{item.plan?.name}</span>
                  <span className="text-muted-foreground">
                    · {item.expiresAt ? `剩余 ${formatRemainingDays(item.remainingSeconds)}` : '终身有效'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 待支付外部订单提示条 */}
      {pendingOrder && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm">
            <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-medium text-foreground">
                您有一笔待支付的会员订单（{pendingOrder.planSnapshot?.planName} ·{' '}
                {pendingOrder.planSnapshot?.skuName}）
              </div>
              <div className="text-xs text-muted-foreground">
                订单号：{pendingOrder.orderNo} · 金额 ¥{formatFen(pendingOrder.settledAmount)}
                ，如需重新选择套餐请先取消该待支付订单。
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap shrink-0">
            {onResumePending && (
              <Button
                variant="default"
                size="sm"
                className="gap-1"
                disabled={resumingPending || cancellingPending}
                onClick={() => onResumePending(pendingOrder)}
              >
                <QrCode className="h-3.5 w-3.5" />
                {resumingPending ? '加载中...' : '继续支付'}
              </Button>
            )}
            {onCheckPending && (
              <Button
                variant="outline"
                size="sm"
                className="gap-1"
                disabled={checkingPending || cancellingPending}
                onClick={() => onCheckPending(pendingOrder)}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {checkingPending ? '查单中...' : '我已支付'}
              </Button>
            )}
            {onCancelPending && (
              <Button
                variant="outline"
                size="sm"
                className="gap-1"
                disabled={cancellingPending || resumingPending}
                onClick={() => onCancelPending(pendingOrder)}
              >
                <XCircle className="h-3.5 w-3.5" />
                {cancellingPending ? '取消中...' : '取消订单'}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
