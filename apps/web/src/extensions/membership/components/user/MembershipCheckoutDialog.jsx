'use client';

import { useState, useEffect } from 'react';
import { Loader2, Crown } from 'lucide-react';
import { FormDialog } from '@/components/common/FormDialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { DialogFooter } from '@/components/ui/dialog';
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
  accounts = [],
  paymentProviders = [],
  submitting,
  onConfirm,
}) {
  const ledgerService = clientExtensionRegistry.getService('ledger');
  const { currencies: activeCurrencies } = useOptionalLedger();
  const formatAmount = ledgerService?.formatCurrencyAmount || fallbackFormatCurrencyAmount;
  const [payMethod, setPayMethod] = useState('ledger');

  const canLedgerPay = isSkuLedgerPayable(sku, activeCurrencies);
  const canFiatPay = Boolean(sku?.fiatPriceFen > 0 && paymentProviders.length > 0);

  useEffect(() => {
    if (!open || !sku) return;
    setPayMethod(
      resolveDefaultPayMethod({
        canLedgerPay,
        canFiatPay,
        paymentProviders,
      })
    );
  }, [open, sku, canLedgerPay, canFiatPay, paymentProviders]);

  if (!plan || !sku) return null;

  const account = accounts.find((a) => a.currency?.code === sku.currencyCode) || null;
  const balance = Number(account?.balance || 0);
  const precision = sku.currencyPrecision ?? account?.currency?.precision ?? 0;
  const currencyLabel = sku.currencyName || account?.currency?.name || sku.currencyCode;
  const isExternalPay = canFiatPay && (payMethod !== 'ledger' || !canLedgerPay);
  const canAffordLedger = canLedgerPay && balance >= Number(sku.price || 0);

  const disabled =
    submitting ||
    (!canLedgerPay && !canFiatPay) ||
    (!isExternalPay && !canAffordLedger);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      maxWidth="sm:max-w-md"
      title={`开通「${plan.name}」`}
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
            ) : isExternalPay ? (
              '前往支付'
            ) : (
              '确认开通'
            )}
          </Button>
        </DialogFooter>
      }
    >
      <div className="space-y-4 py-1">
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
