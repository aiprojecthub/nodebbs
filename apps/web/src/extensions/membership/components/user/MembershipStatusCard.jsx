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
      <div className="relative overflow-hidden rounded-2xl bg-muted/30 border border-border/50 p-6">
        <div className="relative z-10 flex flex-col md:flex-row items-center md:items-start text-center md:text-left justify-between gap-6">
          <div className="space-y-2 max-w-2xl min-w-0">
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-foreground flex items-center justify-center md:justify-start gap-3 flex-wrap">
              <span
                className="p-2 rounded-lg bg-primary/10 text-primary shrink-0"
                style={
                  active?.plan?.color
                    ? {
                        backgroundColor: `${active.plan.color}1a`,
                        color: active.plan.color,
                      }
                    : undefined
                }
              >
                <Crown className="h-5 w-5" />
              </span>
              <span>{active ? active.plan?.name : '会员中心'}</span>
              {active ? (
                <Badge variant="default" className="text-xs font-medium">
                  {active.expiresAt ? '生效中' : '终身会员'}
                </Badge>
              ) : (
                <Badge variant="outline" className="text-xs font-medium">
                  未开通
                </Badge>
              )}
            </h1>
            <p className="text-muted-foreground text-sm md:text-base max-w-lg">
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

          {active?.expiresAt && (
            <div className="shrink-0 w-full md:w-auto">
              <div className="bg-card/50 backdrop-blur-sm border border-border/50 rounded-xl px-5 py-3 shadow-none min-w-40">
                <div className="flex flex-col md:items-end items-center gap-1">
                  <span className="text-xs font-medium text-muted-foreground">剩余有效期</span>
                  <div className="text-xl font-bold tabular-nums text-foreground">
                    {formatRemainingDays(
                      Math.max(0, Math.ceil((new Date(active.expiresAt).getTime() - Date.now()) / 1000))
                    )}
                  </div>
                </div>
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
