'use client';

import { Crown, Check } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { clientExtensionRegistry } from '@/extensions/client';
import { BILLING_CYCLE_UNIT } from '@/extensions/membership/constants';
import { formatFenCompact, fallbackFormatCurrencyAmount } from '@/lib/commerce';
import { cn } from '@/lib/utils';

/**
 * 会员等级与周期定价选择网格
 */
export function MembershipPlanGrid({
  plans = [],
  loading,
  activeMembership,
  selectedSkuByPlan,
  onSelectSku,
  onPurchaseClick,
  hasPaymentProviders = false,
}) {
  const ledgerService = clientExtensionRegistry.getService('ledger');
  const formatAmount = ledgerService?.formatCurrencyAmount || fallbackFormatCurrencyAmount;

  if (loading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-80 rounded-2xl border border-border bg-muted/20 animate-pulse" />
        ))}
      </div>
    );
  }

  if (plans.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border py-14 text-center text-sm text-muted-foreground">
        暂未开放可购买的会员等级，敬请期待。
      </div>
    );
  }

  const activePlan = activeMembership?.plan || null;
  const activeIsLifetime = Boolean(activeMembership && !activeMembership.expiresAt);

  return (
    <div
      className={cn(
        'grid grid-cols-1 gap-5',
        plans.length === 1
          ? 'max-w-md'
          : plans.length === 2
            ? 'md:grid-cols-2'
            : 'md:grid-cols-2 lg:grid-cols-3'
      )}
    >
      {plans.map((plan) => {
        const skus = plan.skus || [];
        const selectedSkuId = selectedSkuByPlan[plan.id] ?? skus[0]?.id;
        const selectedSku = skus.find((s) => s.id === selectedSkuId) || skus[0] || null;

        const isCurrentPlan = activePlan?.id === plan.id;
        const isLockedByLifetime =
          activeIsLifetime &&
          activePlan &&
          (plan.id === activePlan.id || plan.tierLevel <= activePlan.tierLevel);
        const isUpgrade = Boolean(activePlan && plan.tierLevel > activePlan.tierLevel);
        const isLowerQueue = Boolean(activePlan && !activeIsLifetime && plan.tierLevel < activePlan.tierLevel);

        const canFiat = Boolean(selectedSku?.fiatPriceFen > 0 && hasPaymentProviders);
        const canLedger = Boolean(selectedSku?.allowLedgerPay && ledgerService);
        const canBuy = Boolean(selectedSku && !isLockedByLifetime && (canFiat || canLedger));

        let ctaText = '立即开通';
        if (isLockedByLifetime) ctaText = isCurrentPlan ? '已是终身会员' : '已享更高终身权益';
        else if (isCurrentPlan) ctaText = '续费延长';
        else if (isUpgrade) ctaText = '立即升级';
        else if (isLowerQueue) ctaText = '购买并顺延';

        return (
          <Card
            key={plan.id}
            className={cn(
              'relative flex flex-col justify-between transition-colors',
              isCurrentPlan && 'border-primary/60 ring-1 ring-primary/20'
            )}
          >
            <CardHeader className="pb-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Crown className="h-5 w-5 shrink-0" style={{ color: plan.color || '#f59e0b' }} />
                  <CardTitle className="text-lg truncate">{plan.name}</CardTitle>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {isCurrentPlan && <Badge variant="secondary">当前等级</Badge>}
                  {plan.badgeText && <Badge variant="default">{plan.badgeText}</Badge>}
                </div>
              </div>
              {plan.description && (
                <CardDescription className="text-xs leading-relaxed">
                  {plan.description}
                </CardDescription>
              )}

              {/* 周期切换胶囊 */}
              {skus.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-2">
                  {skus.map((sku) => (
                    <button
                      key={sku.id}
                      type="button"
                      onClick={() => onSelectSku(plan.id, sku.id)}
                      className={cn(
                        'px-2.5 py-1 rounded-md border text-xs font-medium transition-colors cursor-pointer',
                        selectedSku?.id === sku.id
                          ? 'border-primary bg-primary/10 text-primary'
                          : 'border-border bg-background text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {sku.name}
                    </button>
                  ))}
                </div>
              )}

              {/* 价格展示 */}
              {selectedSku ? (
                <div className="pt-2 space-y-1">
                  {selectedSku.fiatPriceFen > 0 ? (
                    <div className="flex items-baseline gap-2">
                      <span className="text-3xl font-bold tracking-tight tabular-nums text-foreground">
                        <span className="text-base font-medium mr-0.5">¥</span>
                        {formatFenCompact(selectedSku.fiatPriceFen)}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {BILLING_CYCLE_UNIT[selectedSku.billingCycle] ||
                          (selectedSku.durationDays ? `/${selectedSku.durationDays}天` : '/终身')}
                      </span>
                      {selectedSku.originalFiatPriceFen > selectedSku.fiatPriceFen && (
                        <span className="text-xs text-muted-foreground line-through tabular-nums">
                          ¥{formatFenCompact(selectedSku.originalFiatPriceFen)}
                        </span>
                      )}
                    </div>
                  ) : null}

                  {selectedSku.allowLedgerPay && (
                    <div
                      className={cn(
                        'tabular-nums',
                        selectedSku.fiatPriceFen > 0
                          ? 'text-xs text-muted-foreground'
                          : 'text-2xl font-bold text-foreground'
                      )}
                    >
                      {selectedSku.fiatPriceFen > 0 ? '或使用 ' : ''}
                      {formatAmount(selectedSku.price, selectedSku.currencyPrecision ?? 0)}{' '}
                      <span className="text-xs font-normal text-muted-foreground">
                        {selectedSku.currencyName || selectedSku.currencyCode}
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="pt-2 text-xs text-muted-foreground">暂未配置售价</div>
              )}
            </CardHeader>

            <CardContent className="flex-1 pt-0">
              {Array.isArray(plan.features) && plan.features.length > 0 && (
                <ul className="space-y-2 border-t border-border/60 pt-4 text-sm">
                  {plan.features.map((feat, idx) => (
                    <li key={idx} className="flex items-start gap-2 text-muted-foreground">
                      <Check
                        className="h-4 w-4 shrink-0 mt-0.5"
                        style={{ color: plan.color || 'hsl(var(--primary))' }}
                      />
                      <span className="text-xs leading-relaxed text-foreground/90">{feat}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>

            <CardFooter className="pt-2">
              <Button
                className="w-full"
                variant={isCurrentPlan ? 'outline' : 'default'}
                disabled={!canBuy}
                onClick={() => selectedSku && onPurchaseClick(plan, selectedSku)}
              >
                {ctaText}
              </Button>
            </CardFooter>
          </Card>
        );
      })}
    </div>
  );
}
