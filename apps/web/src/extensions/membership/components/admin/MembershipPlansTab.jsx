'use client';

import { Crown, Plus, Edit, Trash2, Shield, Sparkles } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { confirm } from '@/components/common/ConfirmPopover';
import { clientExtensionRegistry } from '@/extensions/client';
import { BILLING_CYCLE_LABELS } from '@/extensions/membership/constants';
import { formatFen, fallbackFormatCurrencyAmount } from '@/lib/commerce';

/**
 * 会员管理后台：等级与周期定价 Tab
 */
export function MembershipPlansTab({
  plans = [],
  loading,
  onCreatePlan,
  onEditPlan,
  onDeletePlan,
  onCreateSku,
  onEditSku,
  onDeleteSku,
}) {
  const ledgerService = clientExtensionRegistry.getService('ledger');
  const formatAmount = ledgerService?.formatCurrencyAmount || fallbackFormatCurrencyAmount;

  if (loading) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {[1, 2].map((i) => (
          <div key={i} className="h-56 rounded-xl border border-border bg-muted/20 animate-pulse" />
        ))}
      </div>
    );
  }

  if (plans.length === 0) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center py-14 text-center space-y-3">
          <Crown className="h-10 w-10 text-muted-foreground/40" />
          <div className="space-y-1">
            <div className="font-medium">尚未配置任何会员等级</div>
            <p className="text-sm text-muted-foreground">
              点击右上角「新建等级」创建会员计划并绑定 RBAC 角色与周期套餐。
            </p>
          </div>
          <Button size="sm" onClick={onCreatePlan}>
            <Plus className="h-4 w-4 mr-1" />
            新建等级
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {plans.map((plan) => (
        <Card key={plan.id} className="flex flex-col">
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <Crown className="h-4 w-4 shrink-0" style={{ color: plan.color || '#f59e0b' }} />
                  <CardTitle className="text-base">{plan.name}</CardTitle>
                  <Badge variant="outline" className="font-mono text-[11px]">
                    {plan.slug}
                  </Badge>
                  <Badge variant="secondary" className="text-[11px]">
                    权重 {plan.tierLevel}
                  </Badge>
                  {!plan.isActive && <Badge variant="secondary">已停用</Badge>}
                  {plan.badgeText && <Badge variant="default">{plan.badgeText}</Badge>}
                </div>
                {plan.description && (
                  <CardDescription className="text-xs">{plan.description}</CardDescription>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => onEditPlan(plan)}>
                  <Edit className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-destructive hover:text-destructive"
                  onClick={async (e) => {
                    const ok = await confirm(e, {
                      title: '删除会员等级',
                      description: `确认删除等级「${plan.name}」及其所有周期定价吗？已有持有或订单记录将自动拦截。`,
                      confirmText: '确认删除',
                      variant: 'destructive',
                    });
                    if (ok) onDeletePlan(plan);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2 text-xs text-muted-foreground flex-wrap">
              <span className="inline-flex items-center gap-1">
                <Shield className="h-3.5 w-3.5" />
                绑定角色：
                {plan.roleName ? (
                  <span className="font-medium text-foreground">{plan.roleName}</span>
                ) : (
                  <span>未绑定</span>
                )}
              </span>
              {Array.isArray(plan.features) && plan.features.length > 0 && (
                <span className="inline-flex items-center gap-1">
                  <Sparkles className="h-3.5 w-3.5" />
                  {plan.features.length} 项展示权益
                </span>
              )}
            </div>
          </CardHeader>

          <CardContent className="flex-1 flex flex-col justify-between gap-3 pt-0">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">
                  周期定价 ({plan.skus?.length || 0})
                </span>
                <Button variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={() => onCreateSku(plan)}>
                  <Plus className="h-3 w-3" />
                  新增周期
                </Button>
              </div>

              {plan.skus?.length > 0 ? (
                <div className="divide-y divide-border rounded-lg border border-border">
                  {plan.skus.map((sku) => (
                    <div key={sku.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-medium text-foreground">{sku.name}</span>
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                            {BILLING_CYCLE_LABELS[sku.billingCycle] || sku.billingCycle}
                            {sku.durationDays ? ` · ${sku.durationDays}天` : ' · 终身'}
                          </Badge>
                          {!sku.isActive && (
                            <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                              停售
                            </Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-muted-foreground tabular-nums">
                          {sku.allowLedgerPay && (
                            <span>
                              {formatAmount(sku.price, sku.currencyPrecision ?? 0)}{' '}
                              {sku.currencyName || sku.currencyCode}
                            </span>
                          )}
                          {sku.fiatPriceFen > 0 && (
                            <span className="text-emerald-600 font-medium">
                              ¥{formatFen(sku.fiatPriceFen)}
                              {sku.originalFiatPriceFen > sku.fiatPriceFen && (
                                <span className="ml-1 line-through text-muted-foreground font-normal">
                                  ¥{formatFen(sku.originalFiatPriceFen)}
                                </span>
                              )}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          onClick={() => onEditSku(plan, sku)}
                        >
                          <Edit className="h-3 w-3" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-destructive hover:text-destructive"
                          onClick={async (e) => {
                            const ok = await confirm(e, {
                              title: '删除周期套餐',
                              description: `确认删除「${plan.name} - ${sku.name}」吗？`,
                              confirmText: '确认删除',
                              variant: 'destructive',
                            });
                            if (ok) onDeleteSku(sku);
                          }}
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-border py-4 text-center text-xs text-muted-foreground">
                  暂未配置周期定价
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
