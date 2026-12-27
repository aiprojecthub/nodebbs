'use client';

import { useState, useEffect } from 'react';
import { Loader2, Crown, AlertTriangle, Info } from 'lucide-react';
import { FormDialog } from '@/components/common/FormDialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { DialogFooter } from '@/components/ui/dialog';
import Time from '@/components/common/Time';
import { clientExtensionRegistry, useOptionalLedger } from '@/extensions/client';
import { isSkuLedgerPayable } from '@/extensions/membership/utils/formatters';
import {
  formatFen,
  fallbackFormatCurrencyAmount,
  resolveDefaultPayMethod,
} from '@/lib/commerce';

/**
 * 会员开通确认与支付方式选择弹窗
 */
export function MembershipCheckoutDialog({
  open,
  onOpenChange,
  plan,
  sku,
  activeMemberships = [],
  accounts = [],
  paymentProviders = [],
  submitting,
  onConfirm,
}) {
  const ledgerService = clientExtensionRegistry.getService('ledger');
  const { currencies: activeCurrencies } = useOptionalLedger();
  const formatAmount = ledgerService?.formatCurrencyAmount || fallbackFormatCurrencyAmount;
  const [payMethod, setPayMethod] = useState('ledger');
  const [ackHigherTier, setAckHigherTier] = useState(false);

  const canLedgerPay = isSkuLedgerPayable(sku, activeCurrencies);
  const canFiatPay = Boolean(sku?.fiatPriceFen > 0 && paymentProviders.length > 0);

  useEffect(() => {
    if (!open || !sku) return;
    setAckHigherTier(false);
    setPayMethod(
      resolveDefaultPayMethod({
        canLedgerPay,
        canFiatPay,
        paymentProviders,
      })
    );
  }, [open, sku, canLedgerPay, canFiatPay, paymentProviders]);

  if (!plan || !sku) return null;

  const ownedRecord = activeMemberships.find((m) => (m.plan?.id ?? m.planId) === plan.id) || null;
  const higherTierMemberships = activeMemberships.filter(
    (m) => Number(m.plan?.tierLevel ?? 0) > Number(plan.tierLevel ?? 0)
  );
  const lowerTierMemberships = activeMemberships.filter(
    (m) => Number(m.plan?.tierLevel ?? 0) < Number(plan.tierLevel ?? 0)
  );
  const hasHigherTier = higherTierMemberships.length > 0;
  const isRenewing = Boolean(ownedRecord && ownedRecord.expiresAt);
  const isUpgradingToLifetime = Boolean(isRenewing && !sku.durationDays);
  const showLowerTierInfo = !hasHigherTier && !isRenewing && lowerTierMemberships.length > 0;

  let projectedExpiry = null;
  if (sku.durationDays) {
    const baseMs =
      isRenewing && new Date(ownedRecord.expiresAt).getTime() > Date.now()
        ? new Date(ownedRecord.expiresAt).getTime()
        : Date.now();
    projectedExpiry = new Date(baseMs + Number(sku.durationDays) * 86400 * 1000);
  }

  const account = accounts.find((a) => a.currency?.code === sku.currencyCode) || null;
  const balance = Number(account?.balance || 0);
  const precision = sku.currencyPrecision ?? account?.currency?.precision ?? 0;
  const currencyLabel = sku.currencyName || account?.currency?.name || sku.currencyCode;
  const isExternalPay = canFiatPay && (payMethod !== 'ledger' || !canLedgerPay);
  const canAffordLedger = canLedgerPay && balance >= Number(sku.price || 0);

  const dialogTitle = isUpgradingToLifetime
    ? `升级「${plan.name}」为终身会员`
    : isRenewing
      ? `续费「${plan.name}」`
      : `开通「${plan.name}」`;
  const confirmButtonText = isExternalPay
    ? '前往支付'
    : isUpgradingToLifetime
      ? '确认升级'
      : isRenewing
        ? '确认续费'
        : '确认开通';

  const disabled =
    submitting ||
    (!canLedgerPay && !canFiatPay) ||
    (!isExternalPay && !canAffordLedger) ||
    (hasHigherTier && !ackHigherTier);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      maxWidth="sm:max-w-md"
      title={dialogTitle}
      description={`${sku.name}${sku.durationDays ? ` · 有效期 ${sku.durationDays} 天` : ' · 终身有效'}`}
      footer={
        <DialogFooter className="shrink-0 p-6 pt-4">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            取消
          </Button>
          <Button
            disabled={disabled}
            onClick={() =>
              onConfirm({
                paymentProvider: isExternalPay
                  ? payMethod !== 'ledger'
                    ? payMethod
                    : paymentProviders[0]?.provider
                  : null,
              })
            }
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                处理中...
              </>
            ) : (
              confirmButtonText
            )}
          </Button>
        </DialogFooter>
      }
    >
      <div className="space-y-4 py-1">
        {hasHigherTier && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 space-y-2.5 text-xs">
            <div className="flex items-start gap-2 text-amber-800 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <div className="space-y-0.5 leading-relaxed">
                <div className="font-medium">您当前已持有更高档位方案</div>
                <p>
                  您当前已开通「{higherTierMemberships.map((m) => m.plan?.name).filter(Boolean).join('、')}」。
                  各方案有效期各自独立计算，不会折算或合并到高档位方案时长，请确认您确实需要
                  {isRenewing ? '续费' : '额外开通'}本方案。
                </p>
              </div>
            </div>
            <label className="flex items-center gap-2 cursor-pointer text-foreground font-medium">
              <Checkbox
                checked={ackHigherTier}
                onCheckedChange={(v) => setAckHigherTier(Boolean(v))}
              />
              <span>
                我已知晓并确认继续{isRenewing ? '续费' : '开通'}「{plan.name}」
              </span>
            </label>
          </div>
        )}
        {showLowerTierInfo && (
          <div className="rounded-lg border border-primary/25 bg-primary/5 p-3 text-xs">
            <div className="flex items-start gap-2 text-foreground/85">
              <Info className="h-4 w-4 shrink-0 mt-0.5 text-primary" />
              <p className="leading-relaxed">
                您当前已开通「{lowerTierMemberships.map((m) => m.plan?.name).filter(Boolean).join('、')}」。
                开通本方案后，原方案将继续保留并与新方案各自独立计算有效期（不折算差价），两项权益同时生效。
              </p>
            </div>
          </div>
        )}
        <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/50 p-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Crown className="h-5 w-5 shrink-0" style={{ color: plan.color || '#f59e0b' }} />
            <div className="min-w-0">
              <div className="font-medium text-sm truncate">{plan.name}</div>
              <div className="text-xs text-muted-foreground">
                {sku.name} · {sku.durationDays ? `${sku.durationDays} 天` : '终身有效'}
              </div>
            </div>
          </div>
          <div className="text-right font-bold text-primary tabular-nums text-sm shrink-0">
            {isExternalPay
              ? `¥${formatFen(sku.fiatPriceFen)}`
              : `${formatAmount(sku.price, precision)} ${currencyLabel}`}
          </div>
        </div>

        {(canLedgerPay || canFiatPay) && (
          <div className="space-y-2">
            <Label className="text-xs text-muted-foreground">选择支付方式</Label>
            <div className="flex flex-wrap gap-2">
              {canLedgerPay && (
                <Button
                  type="button"
                  size="sm"
                  variant={payMethod === 'ledger' ? 'default' : 'outline'}
                  onClick={() => setPayMethod('ledger')}
                >
                  站内余额（余 {formatAmount(balance, precision)} {currencyLabel}）
                </Button>
              )}
              {canFiatPay &&
                paymentProviders.map((p) => (
                  <Button
                    key={p.provider}
                    type="button"
                    size="sm"
                    variant={payMethod === p.provider ? 'default' : 'outline'}
                    onClick={() => setPayMethod(p.provider)}
                  >
                    {p.displayName} (¥{formatFen(sku.fiatPriceFen)})
                  </Button>
                ))}
            </div>
          </div>
        )}

        <div className="rounded-lg border border-border bg-card p-3 space-y-2 text-sm">
          {isRenewing && projectedExpiry && (
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>续费后预计到期</span>
              <span className="font-medium text-foreground">
                <Time date={projectedExpiry} format="YYYY-MM-DD HH:mm" />
              </span>
            </div>
          )}
          {isUpgradingToLifetime && (
            <div className="text-xs text-muted-foreground">
              升级为终身有效后将直接覆盖当前有限期，剩余天数不折算退差。
            </div>
          )}
          <div className="flex justify-between font-medium">
            <span>应付金额</span>
            <span className="font-bold text-primary tabular-nums">
              {isExternalPay
                ? `¥${formatFen(sku.fiatPriceFen)}`
                : `${formatAmount(sku.price, precision)} ${currencyLabel}`}
            </span>
          </div>
          {!isExternalPay && canLedgerPay && !canAffordLedger && (
            <>
              <Separator />
              <div className="text-xs text-destructive text-right">
                站内余额不足{canFiatPay ? '，可切换上方在线支付' : ''}
              </div>
            </>
          )}
        </div>
      </div>
    </FormDialog>
  );
}
