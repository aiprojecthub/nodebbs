'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  Crown,
  Check,
  Clock,
  Sparkles,
  Loader2,
  ReceiptText,
  ArrowUpCircle,
  Info,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { FormDialog } from '@/components/common/FormDialog';
import { DataTable } from '@/components/common/DataTable';
import Time from '@/components/common/Time';
import { membershipApi } from '@/extensions/membership/api';
import { clientExtensionRegistry } from '@/extensions/client';

function fallbackFormatCurrencyAmount(amount, precision = 0) {
  const num = Number(amount || 0);
  if (!precision || precision <= 0) return String(Math.round(num));
  return (num / 10 ** precision).toFixed(precision);
}

const ACTION_LABELS = {
  purchase: '开通',
  renew: '续费',
  upgrade: '升级',
  queue: '顺延',
  admin_grant: '系统授予',
};

const ORDER_STATUS_META = {
  pending: { label: '待支付', variant: 'outline' },
  fulfilled: { label: '已完成', variant: 'default' },
  cancelled: { label: '已取消', variant: 'secondary' },
  refunded: { label: '已退款', variant: 'secondary' },
};

function formatRemainingDays(seconds) {
  if (seconds === null || seconds === undefined) return '终身';
  const days = Math.max(1, Math.ceil(Number(seconds) / 86400));
  return `${days} 天`;
}

export default function UserMembershipPage() {
  const { isAuthenticated, refreshUser } = useAuth();
  const [plans, setPlans] = useState([]);
  const [myStatus, setMyStatus] = useState({ active: null, queued: [], entitlements: {} });
  const [selectedSkuByPlan, setSelectedSkuByPlan] = useState({});
  const [accounts, setAccounts] = useState([]);
  const [paymentProviders, setPaymentProviders] = useState([]);
  const [loading, setLoading] = useState(true);

  // 订单列表
  const [orders, setOrders] = useState([]);
  const [totalOrders, setTotalOrders] = useState(0);
  const [orderPage, setOrderPage] = useState(1);
  const [loadingOrders, setLoadingOrders] = useState(false);

  // 确认结算弹窗
  const [checkoutTarget, setCheckoutTarget] = useState(null); // { plan, sku }
  const [payMethod, setPayMethod] = useState('ledger');
  const [submitting, setSubmitting] = useState(false);

  // 支付宝/微信收银台
  const [payDialogOpen, setPayDialogOpen] = useState(false);
  const [activePayOrder, setActivePayOrder] = useState(null);
  const [activePayChannel, setActivePayChannel] = useState(null);

  const ledgerService = clientExtensionRegistry.getService('ledger');
  const formatAmount = ledgerService?.formatCurrencyAmount || fallbackFormatCurrencyAmount;
  const paymentService = clientExtensionRegistry.getService('payment');
  const PaymentCheckoutDialog = paymentService?.CheckoutDialog;

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [planRes, meRes, accRes] = await Promise.all([
        membershipApi.getPlans(),
        isAuthenticated ? membershipApi.getMe().catch(() => ({ active: null, queued: [], entitlements: {} })) : Promise.resolve({ active: null, queued: [], entitlements: {} }),
        isAuthenticated && ledgerService?.api
          ? ledgerService.api.getAccounts().catch(() => [])
          : Promise.resolve([]),
      ]);
      const list = planRes?.items || [];
      setPlans(list);
      setMyStatus(meRes || { active: null, queued: [], entitlements: {} });
      setAccounts(Array.isArray(accRes) ? accRes : []);
      setSelectedSkuByPlan((prev) => {
        const next = { ...prev };
        list.forEach((p) => {
          if (!next[p.id] && p.skus?.length > 0) {
            next[p.id] = p.skus[0].id;
          }
        });
        return next;
      });
    } catch (error) {
      toast.error(error.message || '加载会员信息失败');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, ledgerService]);

  const fetchOrders = useCallback(async (page = orderPage) => {
    if (!isAuthenticated) return;
    setLoadingOrders(true);
    try {
      const res = await membershipApi.getOrders({ page, limit: 10, scope: 'mine' });
      setOrders(res.items || []);
      setTotalOrders(res.total || 0);
    } catch {
      // ignore
    } finally {
      setLoadingOrders(false);
    }
  }, [isAuthenticated, orderPage]);

  useEffect(() => {
    fetchAll();
    if (paymentService?.api) {
      paymentService.api
        .getProviders()
        .then((list) => setPaymentProviders(list || []))
        .catch(() => {});
    }
  }, [fetchAll, paymentService]);

  useEffect(() => {
    fetchOrders(orderPage);
  }, [orderPage, fetchOrders]);

  const activeMembership = myStatus?.active || null;
  const activePlan = activeMembership?.plan || null;
  const queuedMemberships = myStatus?.queued || [];

  const openCheckout = (plan, sku) => {
    if (!isAuthenticated) {
      toast.error('请先登录');
      return;
    }
    const allowLedger = Boolean(ledgerService) && sku.allowLedgerPay !== false;
    const hasFiat = Number(sku.fiatPriceFen) > 0 && paymentProviders.length > 0;
    const acc = accounts.find((a) => a.currency?.code === sku.currencyCode);
    const balance = acc ? Number(acc.balance) : 0;

    if (!allowLedger && hasFiat) {
      setPayMethod(paymentProviders[0].provider);
    } else if (allowLedger && balance < Number(sku.price || 0) && hasFiat) {
      setPayMethod(paymentProviders[0].provider);
    } else {
      setPayMethod('ledger');
    }
    setCheckoutTarget({ plan, sku });
  };

  const handleConfirmPurchase = async () => {
    if (!checkoutTarget) return;
    const { sku } = checkoutTarget;
    const allowLedger = Boolean(ledgerService) && sku.allowLedgerPay !== false;
    const hasFiat = Number(sku.fiatPriceFen) > 0 && paymentProviders.length > 0;
    const isExternal = hasFiat && (payMethod !== 'ledger' || !allowLedger);

    setSubmitting(true);
    try {
      if (isExternal && paymentService?.api) {
        const provider = payMethod !== 'ledger' ? payMethod : paymentProviders[0].provider;
        const provObj = paymentProviders.find((p) => p.provider === provider);
        const scene = paymentService.pickDefaultScene
          ? paymentService.pickDefaultScene(provObj)
          : (provObj?.supportedScenes?.[0] || '');

        const res = await membershipApi.createExternalOrder({
          skuId: sku.id,
          provider,
          scene,
          returnUrl: typeof window !== 'undefined' ? window.location.href : undefined,
        });
        setCheckoutTarget(null);
        setActivePayOrder(res.order);
        setActivePayChannel(res.payment);
        setPayDialogOpen(true);
        return;
      }

      const res = await membershipApi.buy(sku.id);
      toast.success(res.message || '会员开通成功！');
      setCheckoutTarget(null);
      await fetchAll();
      await fetchOrders(1);
      setOrderPage(1);
      refreshUser?.();
    } catch (error) {
      toast.error(error.message || '开通失败');
    } finally {
      setSubmitting(false);
    }
  };

  const orderColumns = [
    {
      key: 'orderNo',
      label: '订单号',
      render: (v) => <span className="font-mono text-xs">{v}</span>,
    },
    {
      key: 'planSnapshot',
      label: '会员套餐',
      render: (snap) => (
        <div className="text-sm font-medium">
          {snap?.planName || '会员'}
          {snap?.skuName && (
            <span className="ml-1.5 text-xs font-normal text-muted-foreground">
              {snap.skuName}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'actionType',
      label: '类型',
      render: (v) => <Badge variant="outline">{ACTION_LABELS[v] || v}</Badge>,
    },
    {
      key: 'settledAmount',
      label: '实付金额',
      render: (val, row) => {
        if (row.settledCurrency === 'FREE' || row.paymentChannel === 'admin_grant') {
          return <span className="text-xs text-muted-foreground">系统授予</span>;
        }
        if (row.settledCurrency === 'CNY') {
          return <span className="text-sm font-medium tabular-nums">¥{(Number(val) / 100).toFixed(2)}</span>;
        }
        const acc = accounts.find((a) => a.currency?.code === row.settledCurrency);
        return (
          <span className="text-sm font-medium tabular-nums">
            {formatAmount(val, acc?.currency?.precision ?? 0)}{' '}
            <span className="text-xs text-muted-foreground">
              {acc?.currency?.name || row.settledCurrency}
            </span>
          </span>
        );
      },
    },
    {
      key: 'status',
      label: '状态',
      render: (v) => {
        const meta = ORDER_STATUS_META[v] || { label: v, variant: 'outline' };
        return <Badge variant={meta.variant}>{meta.label}</Badge>;
      },
    },
    {
      key: 'createdAt',
      label: '时间',
      render: (v) => <Time date={v} fromNow />,
    },
  ];

  // 计算结算弹窗中的支付状态
  const checkoutAcc = checkoutTarget
    ? accounts.find((a) => a.currency?.code === checkoutTarget.sku.currencyCode)
    : null;
  const checkoutBalance = checkoutAcc ? Number(checkoutAcc.balance) : 0;
  const checkoutAllowLedger = checkoutTarget
    ? Boolean(ledgerService) && checkoutTarget.sku.allowLedgerPay !== false
    : Boolean(ledgerService);
  const checkoutHasFiat =
    checkoutTarget &&
    Number(checkoutTarget.sku.fiatPriceFen) > 0 &&
    paymentProviders.length > 0;
  const checkoutIsExternal = checkoutHasFiat && (payMethod !== 'ledger' || !checkoutAllowLedger);
  const checkoutCanAfford =
    checkoutTarget && checkoutAllowLedger && checkoutBalance >= Number(checkoutTarget.sku.price || 0);

  return (
    <div className="space-y-6">
      {/* 顶部当前会员状态卡片 */}
      <div className="relative overflow-hidden rounded-2xl bg-muted/30 border border-border/60 p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-2">
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight flex items-center gap-3">
              <span
                className="p-2 rounded-lg"
                style={{
                  backgroundColor: activePlan?.color ? `${activePlan.color}1a` : undefined,
                  color: activePlan?.color || undefined,
                }}
              >
                <Crown className="h-5 w-5" />
              </span>
              会员中心
            </h1>
            {activeMembership && activePlan ? (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span>当前生效：</span>
                <Badge
                  style={{
                    backgroundColor: activePlan.color || undefined,
                    color: activePlan.color ? '#fff' : undefined,
                  }}
                >
                  {activePlan.name}
                </Badge>
                <span className="text-muted-foreground flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5" />
                  {activeMembership.expiresAt ? (
                    <>
                      有效期至 <Time date={activeMembership.expiresAt} />
                    </>
                  ) : (
                    '终身有效'
                  )}
                </span>
              </div>
            ) : (
              <p className="text-muted-foreground text-sm">
                选择适合您的会员计划，即刻解锁专属身份标识与角色特权。
              </p>
            )}
          </div>
        </div>

        {/* 挂起/顺延队列提示 */}
        {queuedMemberships.length > 0 && (
          <div className="mt-4 pt-3 border-t border-border/60 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Info className="h-3.5 w-3.5 text-primary shrink-0" />
            <span>待自动顺延的保留权益：</span>
            {queuedMemberships.map((q) => (
              <Badge key={q.id} variant="outline" className="text-xs font-normal">
                {q.plan?.name}（剩余 {formatRemainingDays(q.remainingSeconds)}）
              </Badge>
            ))}
          </div>
        )}
      </div>

      {/* 会员等级定价卡片 */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2].map((i) => (
            <div key={i} className="h-80 rounded-2xl bg-muted/20 animate-pulse border border-border/50" />
          ))}
        </div>
      ) : plans.length === 0 ? (
        <Card className="shadow-none">
          <CardContent className="text-center py-12 text-muted-foreground">
            <Crown className="h-10 w-10 mx-auto mb-3 opacity-40" />
            <p className="text-sm">暂未开放会员计划，敬请期待</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {plans.map((plan) => {
            const skus = plan.skus || [];
            const selectedSkuId = selectedSkuByPlan[plan.id] || skus[0]?.id;
            const selectedSku = skus.find((s) => s.id === selectedSkuId) || skus[0] || null;
            const isCurrentActive = activePlan?.id === plan.id;
            const isUpgrade = activePlan && plan.tierLevel > activePlan.tierLevel;
            const isLowerOrSame = activePlan && plan.tierLevel <= activePlan.tierLevel;
            const isLower = activePlan && plan.tierLevel < activePlan.tierLevel;
            const blockedByLifetime =
              activeMembership?.expiresAt === null &&
              (isCurrentActive || isLowerOrSame);

            const skuAcc = selectedSku
              ? accounts.find((a) => a.currency?.code === selectedSku.currencyCode)
              : null;

            let ctaText = '立即开通';
            if (blockedByLifetime) {
              ctaText = isCurrentActive ? '已是终身会员' : '已拥有同级/更高终身会员';
            } else if (isCurrentActive) {
              ctaText = '立即续费';
            } else if (isUpgrade) {
              ctaText = '立即升级';
            } else if (isLower) {
              ctaText = '加入顺延队列';
            }

            return (
              <Card
                key={plan.id}
                className={cn(
                  'flex flex-col shadow-sm border-border/60 relative overflow-hidden',
                  isCurrentActive && 'ring-1 ring-primary border-primary/50'
                )}
              >
                {plan.color && (
                  <div className="h-1.5 w-full" style={{ backgroundColor: plan.color }} />
                )}
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <CardTitle className="text-xl flex items-center gap-2">
                        <Crown className="h-5 w-5" style={{ color: plan.color || undefined }} />
                        {plan.name}
                      </CardTitle>
                      {plan.description && (
                        <CardDescription className="text-xs">{plan.description}</CardDescription>
                      )}
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      {plan.badgeText && (
                        <Badge variant="default" className="text-[11px]">
                          {plan.badgeText}
                        </Badge>
                      )}
                      {isCurrentActive && (
                        <Badge variant="secondary" className="text-[11px]">
                          当前等级
                        </Badge>
                      )}
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="flex-1 space-y-5">
                  {/* 周期选择 Pills */}
                  {skus.length > 0 ? (
                    <div className="space-y-3">
                      <div className="flex flex-wrap gap-1.5">
                        {skus.map((sku) => {
                          const isSelected = sku.id === selectedSku?.id;
                          return (
                            <button
                              key={sku.id}
                              type="button"
                              onClick={() =>
                                setSelectedSkuByPlan((prev) => ({ ...prev, [plan.id]: sku.id }))
                              }
                              className={cn(
                                'px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer',
                                isSelected
                                  ? 'border-primary bg-primary/10 text-primary'
                                  : 'border-border bg-background text-muted-foreground hover:text-foreground'
                              )}
                            >
                              {sku.name}
                            </button>
                          );
                        })}
                      </div>

                      {/* 当前选中周期价格展示 */}
                      {selectedSku && (
                        <div className="rounded-xl bg-muted/40 p-3.5 space-y-1">
                          <div className="flex items-baseline gap-2 flex-wrap">
                            {Number(selectedSku.fiatPriceFen) > 0 ? (
                              <>
                                <span className="text-2xl font-bold tabular-nums text-foreground">
                                  ¥{(Number(selectedSku.fiatPriceFen) / 100).toFixed(2)}
                                </span>
                                {Number(selectedSku.originalFiatPriceFen) > Number(selectedSku.fiatPriceFen) && (
                                  <span className="text-xs text-muted-foreground line-through tabular-nums">
                                    ¥{(Number(selectedSku.originalFiatPriceFen) / 100).toFixed(2)}
                                  </span>
                                )}
                              </>
                            ) : null}

                            {ledgerService && selectedSku.allowLedgerPay && (
                              <span
                                className={cn(
                                  'tabular-nums',
                                  Number(selectedSku.fiatPriceFen) > 0
                                    ? 'text-xs text-muted-foreground'
                                    : 'text-2xl font-bold text-foreground'
                                )}
                              >
                                {Number(selectedSku.fiatPriceFen) > 0 ? '或 ' : ''}
                                {formatAmount(selectedSku.price, skuAcc?.currency?.precision ?? 0)}{' '}
                                {skuAcc?.currency?.name || selectedSku.currencyCode}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {selectedSku.durationDays === null
                              ? '一次开通，永久有效'
                              : `有效期 ${selectedSku.durationDays} 天`}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-xs text-muted-foreground py-3">暂未配置售卖周期</div>
                  )}

                  {/* 权益卖点清单 */}
                  {Array.isArray(plan.features) && plan.features.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-medium text-muted-foreground">专享权益</div>
                      <ul className="space-y-1.5">
                        {plan.features.map((feat, idx) => (
                          <li key={idx} className="flex items-start gap-2 text-sm">
                            <Check className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </CardContent>

                <CardFooter className="flex flex-col gap-2 pt-2">
                  <Button
                    className="w-full"
                    disabled={!selectedSku || blockedByLifetime}
                    onClick={() => selectedSku && openCheckout(plan, selectedSku)}
                  >
                    {isUpgrade ? (
                      <ArrowUpCircle className="h-4 w-4 mr-1.5" />
                    ) : (
                      <Sparkles className="h-4 w-4 mr-1.5" />
                    )}
                    {ctaText}
                  </Button>
                  {isUpgrade && (
                    <p className="text-[11px] text-center text-muted-foreground">
                      升级后立即生效，原「{activePlan.name}」剩余时长自动保留顺延
                    </p>
                  )}
                </CardFooter>
              </Card>
            );
          })}
        </div>
      )}

      {/* 我的会员订单记录 */}
      {isAuthenticated && (
        <div className="space-y-3 pt-2">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <ReceiptText className="h-4 w-4 text-muted-foreground" />
            开通与续费记录
          </h2>
          <DataTable
            columns={orderColumns}
            data={orders}
            loading={loadingOrders}
            pagination={{
              page: orderPage,
              limit: 10,
              total: totalOrders,
              onPageChange: setOrderPage,
            }}
            emptyMessage="暂无会员订单记录"
          />
        </div>
      )}

      {/* 开通确认对话框 */}
      <FormDialog
        open={!!checkoutTarget}
        onOpenChange={(open) => !open && setCheckoutTarget(null)}
        title="确认开通会员"
        description={
          checkoutTarget
            ? `${checkoutTarget.plan.name} · ${checkoutTarget.sku.name}`
            : ''
        }
        submitText={checkoutIsExternal ? '前往支付' : '确认开通'}
        loading={submitting}
        disabled={
          !checkoutTarget ||
          (!checkoutAllowLedger && !checkoutHasFiat) ||
          (!checkoutIsExternal && !checkoutCanAfford)
        }
        onSubmit={handleConfirmPurchase}
      >
        {checkoutTarget && (
          <div className="space-y-4 py-1">
            <div className="rounded-lg bg-muted/40 p-3 space-y-1 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">等级与周期</span>
                <span className="font-medium">
                  {checkoutTarget.plan.name}（{checkoutTarget.sku.name}）
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">有效时长</span>
                <span>
                  {checkoutTarget.sku.durationDays === null
                    ? '终身有效'
                    : `${checkoutTarget.sku.durationDays} 天`}
                </span>
              </div>
            </div>

            {activePlan && checkoutTarget.plan.tierLevel > activePlan.tierLevel && (
              <div className="rounded-lg border border-primary/20 bg-primary/5 p-2.5 text-xs text-muted-foreground">
                您当前「{activePlan.name}」的剩余时长将自动暂停保存，待本次高阶会员到期后无缝恢复。
              </div>
            )}

            {/* 支付方式选择 */}
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-muted-foreground">支付方式</div>
              {!checkoutAllowLedger && !checkoutHasFiat ? (
                <p className="text-xs text-destructive">站点暂未开启在线支付渠道，暂时无法购买此套餐</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {checkoutAllowLedger && (
                    <Button
                      type="button"
                      size="sm"
                      variant={payMethod === 'ledger' ? 'default' : 'outline'}
                      onClick={() => setPayMethod('ledger')}
                    >
                      站内余额
                    </Button>
                  )}
                  {checkoutHasFiat &&
                    paymentProviders.map((p) => (
                      <Button
                        key={p.provider}
                        type="button"
                        size="sm"
                        variant={payMethod === p.provider ? 'default' : 'outline'}
                        onClick={() => setPayMethod(p.provider)}
                      >
                        {p.displayName} (¥{(Number(checkoutTarget.sku.fiatPriceFen) / 100).toFixed(2)})
                      </Button>
                    ))}
                </div>
              )}
            </div>

            <div className="rounded-lg border bg-card p-3 space-y-1.5 text-sm">
              <div className="flex justify-between font-medium">
                <span>应付金额</span>
                {checkoutIsExternal ? (
                  <span className="font-bold text-primary tabular-nums">
                    ¥{(Number(checkoutTarget.sku.fiatPriceFen) / 100).toFixed(2)}
                  </span>
                ) : (
                  <span className="font-bold tabular-nums">
                    {formatAmount(checkoutTarget.sku.price, checkoutAcc?.currency?.precision ?? 0)}{' '}
                    {checkoutAcc?.currency?.name || checkoutTarget.sku.currencyCode}
                  </span>
                )}
              </div>
              {!checkoutIsExternal && checkoutAllowLedger && !checkoutCanAfford && (
                <>
                  <Separator />
                  <div className="text-xs text-destructive text-right">
                    站内余额不足{checkoutHasFiat ? '，可切换微信/支付宝直接开通' : ''}
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </FormDialog>

      {/* 支付宝 / 微信收银台 */}
      {PaymentCheckoutDialog && (
        <PaymentCheckoutDialog
          open={payDialogOpen}
          onOpenChange={setPayDialogOpen}
          order={activePayOrder}
          payment={activePayChannel}
          onSuccess={async () => {
            setPayDialogOpen(false);
            toast.success('支付成功，会员权益已生效！');
            await fetchAll();
            await fetchOrders(1);
            setOrderPage(1);
            refreshUser?.();
          }}
        />
      )}
    </div>
  );
}
