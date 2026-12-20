'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Crown,
  Check,
  Clock,
  Sparkles,
  Loader2,
  ReceiptText,
  ArrowUpCircle,
  ArrowRight,
  Info,
  AlertCircle,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import Link from '@/components/common/Link';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { FormDialog } from '@/components/common/FormDialog';
import { DataTable } from '@/components/common/DataTable';
import Time from '@/components/common/Time';
import { membershipApi } from '@/extensions/membership/api';
import { formatMembershipExpiry } from '@/extensions/membership/utils/formatters';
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

function formatFenPriceDisplay(fen) {
  const num = Number(fen || 0);
  if (!Number.isFinite(num) || num <= 0) return '0';
  if (num % 100 === 0) return String(num / 100);
  return (num / 100).toFixed(2).replace(/0$/, '');
}

function getSkuCadenceSuffix(sku) {
  if (!sku) return '';
  if (sku.durationDays === null || sku.billingCycle === 'lifetime') return '/ 终身';
  if (sku.billingCycle === 'monthly' && sku.durationDays === 30) return '/ 月';
  if (sku.billingCycle === 'quarterly' && sku.durationDays === 90) return '/ 季';
  if (sku.billingCycle === 'yearly' && (sku.durationDays === 365 || sku.durationDays === 366)) {
    return '/ 年';
  }
  return `/ ${sku.durationDays} 天`;
}

function getPlansGridClass(count, isPricing) {
  if (count <= 1) {
    return isPricing ? 'grid grid-cols-1 max-w-md mx-auto' : 'grid grid-cols-1 max-w-md';
  }
  if (count === 2) {
    return isPricing
      ? 'grid grid-cols-1 md:grid-cols-2 gap-6 max-w-4xl mx-auto'
      : 'grid grid-cols-1 md:grid-cols-2 gap-5';
  }
  return isPricing
    ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6'
    : 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5';
}

export default function UserMembershipPage({
  variant = 'profile',
  title = '会员中心',
  description = '选择适合您的会员计划，即刻解锁专属身份标识与角色特权。',
  showOrders = true,
} = {}) {
  const isPricing = variant === 'pricing';
  const { isAuthenticated, refreshUser, openLoginDialog } = useAuth();
  const [plans, setPlans] = useState([]);
  const [myStatus, setMyStatus] = useState({ active: null, queued: [], entitlements: {} });
  const [selectedSkuByPlan, setSelectedSkuByPlan] = useState({});
  const [accounts, setAccounts] = useState([]);
  const [paymentProviders, setPaymentProviders] = useState([]);
  const [loading, setLoading] = useState(true);

  // 订单列表与在途待支付单
  const [orders, setOrders] = useState([]);
  const [totalOrders, setTotalOrders] = useState(0);
  const [orderPage, setOrderPage] = useState(1);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [pendingOrder, setPendingOrder] = useState(null);
  const [cancellingOrderNo, setCancellingOrderNo] = useState(null);

  // 确认结算弹窗
  const [checkoutTarget, setCheckoutTarget] = useState(null); // { plan, sku }
  const [payMethod, setPayMethod] = useState('ledger');
  const [submitting, setSubmitting] = useState(false);
  const checkoutIdemKeyRef = useRef('');

  // 支付宝/微信收银台
  const [payDialogOpen, setPayDialogOpen] = useState(false);
  const [activePayOrder, setActivePayOrder] = useState(null);
  const [activePayChannel, setActivePayChannel] = useState(null);

  const ledgerService = clientExtensionRegistry.getService('ledger');
  const formatAmount = ledgerService?.formatCurrencyAmount || fallbackFormatCurrencyAmount;
  const paymentService = clientExtensionRegistry.getService('payment');
  const PaymentCheckoutDialog = paymentService?.CheckoutDialog;
  const formatFen =
    paymentService?.formatFen || ((fen) => (Number(fen || 0) / 100).toFixed(2));

  const generateIdemKey = () =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `m_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [planRes, meRes, accRes, provRes, pendingRes] = await Promise.all([
        membershipApi.getPlans(),
        isAuthenticated
          ? membershipApi.getMe().catch(() => ({ active: null, queued: [], entitlements: {} }))
          : Promise.resolve({ active: null, queued: [], entitlements: {} }),
        isAuthenticated && ledgerService?.api
          ? ledgerService.api.getAccounts().catch(() => [])
          : Promise.resolve([]),
        paymentService?.api
          ? paymentService.api.getProviders().catch(() => [])
          : Promise.resolve([]),
        isAuthenticated
          ? membershipApi
              .getOrders({ page: 1, limit: 1, status: 'pending', scope: 'mine' })
              .catch(() => ({ items: [] }))
          : Promise.resolve({ items: [] }),
      ]);
      const list = planRes?.items || [];
      setPlans(list);
      setMyStatus(meRes || { active: null, queued: [], entitlements: {} });
      setAccounts(Array.isArray(accRes) ? accRes : []);
      setPaymentProviders(Array.isArray(provRes) ? provRes : []);
      setPendingOrder(pendingRes?.items?.[0] || null);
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
  }, [isAuthenticated, ledgerService, paymentService]);

  const fetchOrders = useCallback(async (page = orderPage) => {
    if (!isAuthenticated || !showOrders) return;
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
  }, [isAuthenticated, showOrders, orderPage]);

  const reloadFirstPageOrders = useCallback(async () => {
    if (!isAuthenticated || !showOrders) return;
    if (orderPage === 1) {
      await fetchOrders(1);
    } else {
      setOrderPage(1);
    }
  }, [isAuthenticated, showOrders, orderPage, fetchOrders]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  useEffect(() => {
    fetchOrders(orderPage);
  }, [orderPage, fetchOrders]);

  const activeMembership = myStatus?.active || null;
  const activePlan = activeMembership?.plan || null;
  const queuedMemberships = myStatus?.queued || [];

  const handleCancelPendingOrder = async (paymentOrderNo) => {
    if (!paymentOrderNo || !paymentService?.api) return;
    setCancellingOrderNo(paymentOrderNo);
    try {
      const res = await paymentService.api.cancelOrder(paymentOrderNo);
      const nextStatus = res?.order?.status;
      if (nextStatus === 'paid') {
        toast.success('检测到该订单已完成支付，会员权益已生效！');
        refreshUser?.();
      } else {
        toast.info('已取消待支付订单，您现在可以重新下单');
      }
      await fetchAll();
      await reloadFirstPageOrders();
    } catch (error) {
      toast.error(error.message || '取消待支付订单失败');
    } finally {
      setCancellingOrderNo(null);
    }
  };

  const openCheckout = (plan, sku) => {
    if (!isAuthenticated) {
      if (openLoginDialog) {
        openLoginDialog();
      } else {
        toast.error('请先登录');
      }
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
    checkoutIdemKeyRef.current = generateIdemKey();
    setCheckoutTarget({ plan, sku });
  };

  const handleConfirmPurchase = async () => {
    if (!checkoutTarget) return;
    const { sku } = checkoutTarget;
    const allowLedger = Boolean(ledgerService) && sku.allowLedgerPay !== false;
    const hasFiat = Number(sku.fiatPriceFen) > 0 && paymentProviders.length > 0;
    const isExternal = hasFiat && (payMethod !== 'ledger' || !allowLedger);
    const idempotencyKey = checkoutIdemKeyRef.current || generateIdemKey();
    checkoutIdemKeyRef.current = idempotencyKey;

    setSubmitting(true);
    try {
      if (isExternal && paymentService?.api) {
        const provider = payMethod !== 'ledger' ? payMethod : paymentProviders[0].provider;
        const provObj = paymentProviders.find((p) => p.provider === provider);
        const scene = paymentService.pickDefaultScene
          ? paymentService.pickDefaultScene(provObj)
          : (provObj?.supportedScenes?.[0] || '');

        if (!scene) {
          toast.error('当前支付渠道暂未配置网页端可用支付场景，请切换其他支付方式');
          return;
        }

        const res = await membershipApi.createExternalOrder({
          skuId: sku.id,
          provider,
          scene,
          idempotencyKey,
          returnUrl: typeof window !== 'undefined' ? window.location.href : undefined,
        });
        checkoutIdemKeyRef.current = '';
        setCheckoutTarget(null);
        setActivePayOrder(res.order);
        setActivePayChannel(res.payment);
        setPendingOrder(res.membershipOrder || null);
        setPayDialogOpen(true);
        reloadFirstPageOrders();
        return;
      }

      const res = await membershipApi.buy(sku.id, idempotencyKey);
      checkoutIdemKeyRef.current = '';
      toast.success(res.message || '会员开通成功！');
      setCheckoutTarget(null);
      await fetchAll();
      await reloadFirstPageOrders();
      refreshUser?.();
    } catch (error) {
      // 业务参数变化或前置校验失败时重置幂等键，允许用户调整后重新下单
      if (error?.code !== 'ORDER_IN_PROGRESS') {
        checkoutIdemKeyRef.current = generateIdemKey();
      }
      toast.error(error.message || '开通失败');
      if (error?.code === 'PENDING_ORDER_EXISTS') {
        fetchAll();
      }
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
      label: '会员计划',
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
          return <span className="text-sm font-medium tabular-nums">¥{formatFen(val)}</span>;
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
    {
      key: 'actions',
      label: '操作',
      align: 'right',
      render: (_, row) => {
        if (row.status !== 'pending' || !row.paymentOrderNo || !paymentService?.api) return null;
        const isCancelling = cancellingOrderNo === row.paymentOrderNo;
        return (
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs"
            disabled={isCancelling}
            onClick={() => handleCancelPendingOrder(row.paymentOrderNo)}
          >
            {isCancelling && <Loader2 className="h-3 w-3 animate-spin mr-1" />}
            取消订单
          </Button>
        );
      },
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

  const activeExpiryMeta = activeMembership
    ? formatMembershipExpiry({
        expiresAt: activeMembership.expiresAt,
        isLifetime: activeMembership.expiresAt === null,
      })
    : null;

  const gridClass = getPlansGridClass(plans.length, isPricing);

  return (
    <div className={cn(isPricing ? 'space-y-10 sm:space-y-12' : 'space-y-8')}>
      {/* 顶部区域：公开定价页采用居中编辑感 Hero；个人中心采用清爽页头 + 独立状态卡 */}
      {isPricing ? (
        <section className="relative text-center space-y-5 max-w-2xl mx-auto pt-2">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-10 -inset-x-12 h-64 -z-10 opacity-45 dark:opacity-30 [mask-image:radial-gradient(ellipse_75%_75%_at_50%_20%,black,transparent)]"
            style={{
              backgroundImage:
                'radial-gradient(circle at 1px 1px, var(--border) 1px, transparent 0)',
              backgroundSize: '24px 24px',
            }}
          />

          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card/85 backdrop-blur-xs px-3.5 py-1 text-xs font-medium text-muted-foreground shadow-2xs">
            <Crown className="h-3.5 w-3.5 text-amber-500" />
            <span>{title}</span>
          </div>

          <h1 className="text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight leading-[1.15] text-balance">
            按需升级，解锁更多专属能力
          </h1>

          <p className="text-sm sm:text-base text-muted-foreground leading-relaxed text-pretty max-w-xl mx-auto">
            {description}
          </p>

          {activeMembership && activePlan && (
            <div className="pt-1 flex justify-center">
              <Link
                href="/profile/membership"
                className="group inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-border/80 bg-card/90 px-4 py-1.5 text-xs shadow-2xs hover:border-primary/40 transition-colors"
              >
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: activePlan.color || 'var(--primary)' }}
                />
                <span className="font-medium text-foreground">当前已开通 {activePlan.name}</span>
                {activeExpiryMeta && (
                  <span
                    className={cn(
                      'tabular-nums',
                      activeExpiryMeta.expiringSoon
                        ? 'text-amber-600 dark:text-amber-400 font-medium'
                        : 'text-muted-foreground'
                    )}
                  >
                    · {activeExpiryMeta.label}
                  </span>
                )}
                <span className="inline-flex items-center gap-0.5 text-primary font-medium ml-1">
                  管理会员
                  <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
                </span>
              </Link>
            </div>
          )}
        </section>
      ) : (
        <div className="space-y-5">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight text-balance">{title}</h1>
            <p className="text-sm text-muted-foreground text-pretty">{description}</p>
          </div>

          {/* 当前会员状态卡片（仅在用户有生效或排队会员时展示，避免无会员时占大块灰底） */}
          {(activeMembership && activePlan) || queuedMemberships.length > 0 ? (
            <div
              className="relative overflow-hidden rounded-2xl border border-border/80 bg-card p-5 sm:p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_8px_24px_-16px_rgba(0,0,0,0.08)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.25),0_12px_28px_-16px_rgba(0,0,0,0.4)]"
              style={
                activePlan?.color
                  ? {
                      backgroundImage: `radial-gradient(ellipse 65% 110% at 0% 0%, ${activePlan.color}14, transparent 65%)`,
                    }
                  : undefined
              }
            >
              {activeMembership && activePlan && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div
                      className="h-11 w-11 rounded-xl flex items-center justify-center shrink-0 border border-border/50"
                      style={{
                        backgroundColor: activePlan.color
                          ? `${activePlan.color}18`
                          : 'var(--muted)',
                        color: activePlan.color || 'var(--primary)',
                      }}
                    >
                      <Crown className="h-5 w-5" />
                    </div>
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-semibold tracking-tight text-foreground">
                          {activePlan.name}
                        </span>
                        <span
                          className="inline-flex items-center gap-1 rounded-full bg-primary/10 text-primary px-2 py-0.5 text-[11px] font-medium"
                          style={
                            activePlan.color
                              ? {
                                  backgroundColor: `${activePlan.color}1a`,
                                  color: activePlan.color,
                                }
                              : undefined
                          }
                        >
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: activePlan.color || 'var(--primary)' }}
                          />
                          生效中
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
                        <span className="inline-flex items-center gap-1.5">
                          <Clock className="h-3.5 w-3.5 shrink-0" />
                          {activeMembership.expiresAt ? (
                            <>
                              有效期至 <Time date={activeMembership.expiresAt} />
                            </>
                          ) : (
                            '终身有效'
                          )}
                        </span>
                        {activeExpiryMeta && activeMembership.expiresAt && (
                          <span
                            className={cn(
                              activeExpiryMeta.expiringSoon
                                ? 'text-amber-600 dark:text-amber-400 font-medium'
                                : 'text-muted-foreground'
                            )}
                          >
                            （{activeExpiryMeta.label}）
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {queuedMemberships.length > 0 && (
                <div
                  className={cn(
                    'flex flex-wrap items-center gap-2 text-xs text-muted-foreground',
                    activeMembership && activePlan && 'mt-4 pt-4 border-t border-border/60'
                  )}
                >
                  <Info className="h-3.5 w-3.5 text-primary shrink-0" />
                  <span>待自动顺延的保留权益：</span>
                  {queuedMemberships.map((q) => (
                    <span
                      key={q.id}
                      className="inline-flex items-center gap-1 rounded-lg border border-border/80 bg-muted/40 px-2.5 py-0.5 text-xs font-medium text-foreground/85 tabular-nums"
                    >
                      {q.plan?.name}
                      <span className="text-muted-foreground font-normal">
                        剩余 {formatRemainingDays(q.remainingSeconds)}
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}

      {/* 待支付订单提示横幅（即使隐藏订单列表的定价页也可恢复收银台或取消订单，彻底避免关窗锁单死胡同） */}
      {isAuthenticated && pendingOrder && pendingOrder.status === 'pending' && (
        <div
          className={cn(
            'rounded-2xl border border-amber-500/35 bg-amber-500/[0.07] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3',
            isPricing && 'max-w-4xl mx-auto'
          )}
        >
          <div className="flex items-start gap-2.5 text-sm">
            <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-medium">
                您有一笔待支付的会员订单：{pendingOrder.planSnapshot?.planName || '会员'}
                {pendingOrder.planSnapshot?.skuName ? `（${pendingOrder.planSnapshot.skuName}）` : ''}
                {pendingOrder.settledCurrency === 'CNY' && (
                  <span className="ml-1.5 tabular-nums">¥{formatFen(pendingOrder.settledAmount)}</span>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                订单号 {pendingOrder.orderNo} · 如需更换会员计划或支付方式，请先取消当前待支付订单。
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {activePayOrder &&
              activePayOrder.orderNo === pendingOrder.paymentOrderNo &&
              activePayChannel && (
                <Button size="sm" className="rounded-lg" onClick={() => setPayDialogOpen(true)}>
                  继续支付
                </Button>
              )}
            {pendingOrder.paymentOrderNo && paymentService?.api && (
              <Button
                variant="outline"
                size="sm"
                className="rounded-lg"
                disabled={cancellingOrderNo === pendingOrder.paymentOrderNo}
                onClick={() => handleCancelPendingOrder(pendingOrder.paymentOrderNo)}
              >
                {cancellingOrderNo === pendingOrder.paymentOrderNo && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
                )}
                取消待支付订单
              </Button>
            )}
          </div>
        </div>
      )}

      {/* 会员计划卡片区 */}
      <section className="space-y-4">
        {!isPricing && activeMembership && activePlan && plans.length > 0 && (
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-muted-foreground tracking-wide">
              可选会员计划
            </h2>
          </div>
        )}

        {loading ? (
          <div className={getPlansGridClass(2, isPricing)}>
            {[1, 2].map((i) => (
              <div
                key={i}
                className="h-[420px] rounded-2xl bg-card border border-border/60 p-6 sm:p-7 space-y-5 animate-pulse"
              >
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 rounded-xl bg-muted" />
                  <div className="h-5 w-28 rounded-md bg-muted" />
                </div>
                <div className="h-4 w-3/4 rounded bg-muted/80" />
                <div className="h-9 w-48 rounded-xl bg-muted/70" />
                <div className="h-10 w-36 rounded-lg bg-muted" />
                <div className="h-10 w-full rounded-xl bg-muted" />
                <div className="pt-4 border-t border-border/50 space-y-2.5">
                  <div className="h-4 w-5/6 rounded bg-muted/70" />
                  <div className="h-4 w-4/6 rounded bg-muted/70" />
                  <div className="h-4 w-3/4 rounded bg-muted/70" />
                </div>
              </div>
            ))}
          </div>
        ) : plans.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-card/50 text-center py-14 px-6 text-muted-foreground">
            <Crown className="h-10 w-10 mx-auto mb-3 opacity-35" />
            <p className="text-sm">暂未开放会员计划，敬请期待</p>
          </div>
        ) : (
          <div className={gridClass}>
            {plans.map((plan) => {
              const skus = plan.skus || [];
              const selectedSkuId = selectedSkuByPlan[plan.id] || skus[0]?.id;
              const selectedSku = skus.find((s) => s.id === selectedSkuId) || skus[0] || null;
              const isCurrentActive = activePlan?.id === plan.id;
              const isUpgrade = activePlan && plan.tierLevel > activePlan.tierLevel;
              const isLowerOrSame = activePlan && plan.tierLevel <= activePlan.tierLevel;
              const isQueue = activePlan && !isCurrentActive && plan.tierLevel <= activePlan.tierLevel;
              const hasLifetimeOfPlanOrHigher = [activeMembership, ...queuedMemberships].some((m) => {
                if (!m) return false;
                const isLife =
                  m.status === 'active' ? m.expiresAt === null : m.remainingSeconds === null;
                return isLife && (m.planId === plan.id || (m.plan?.tierLevel || 0) >= plan.tierLevel);
              });
              const blockedByLifetime =
                hasLifetimeOfPlanOrHigher ||
                (activeMembership?.expiresAt === null && (isCurrentActive || isLowerOrSame));

              const skuAcc = selectedSku
                ? accounts.find((a) => a.currency?.code === selectedSku.currencyCode)
                : null;

              const skuCanBuy = Boolean(
                selectedSku &&
                ((Boolean(ledgerService) && selectedSku.allowLedgerPay !== false) ||
                  (Number(selectedSku.fiatPriceFen) > 0 && paymentProviders.length > 0))
              );

              const isFeatured = Boolean(plan.badgeText) || isCurrentActive;
              const accentColor = plan.color || null;
              const fiatFen = Number(selectedSku?.fiatPriceFen || 0);
              const originalFiatFen = Number(selectedSku?.originalFiatPriceFen || 0);
              const savedFen = originalFiatFen > fiatFen && fiatFen > 0 ? originalFiatFen - fiatFen : 0;

              let ctaText = '立即开通';
              if (blockedByLifetime) {
                ctaText = isCurrentActive ? '已是终身会员' : '已拥有同级/更高终身会员';
              } else if (selectedSku && !skuCanBuy) {
                ctaText = '暂未开放自助购买';
              } else if (isCurrentActive) {
                ctaText = '立即续费';
              } else if (isUpgrade) {
                ctaText = '立即升级';
              } else if (isQueue) {
                ctaText = '加入顺延队列';
              }

              const usePrimaryButton = isFeatured || plans.length === 1 || isUpgrade;

              return (
                <article
                  key={plan.id}
                  className={cn(
                    'relative flex flex-col rounded-2xl bg-card p-6 sm:p-7 overflow-hidden transition-[border-color,box-shadow] duration-200',
                    isFeatured
                      ? 'border border-primary/45 shadow-[0_2px_6px_rgba(0,0,0,0.04),0_16px_40px_-18px_rgba(0,0,0,0.14)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35),0_20px_44px_-18px_rgba(0,0,0,0.55)]'
                      : 'border border-border/80 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_8px_24px_-16px_rgba(0,0,0,0.08)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.25),0_12px_28px_-16px_rgba(0,0,0,0.4)] hover:border-border'
                  )}
                  style={
                    isFeatured
                      ? {
                          backgroundImage: accentColor
                            ? `radial-gradient(ellipse 90% 45% at 50% -10%, ${accentColor}16, transparent 70%)`
                            : 'radial-gradient(ellipse 90% 45% at 50% -10%, color-mix(in oklab, var(--primary) 12%, transparent), transparent 70%)',
                        }
                      : undefined
                  }
                >
                  {/* 卡片头部：图标 + 等级名 + 推荐/当前角标 */}
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className="h-9 w-9 rounded-xl flex items-center justify-center shrink-0 border border-border/50"
                          style={{
                            backgroundColor: accentColor ? `${accentColor}16` : 'var(--muted)',
                            color: accentColor || 'var(--primary)',
                          }}
                        >
                          <Crown className="h-4.5 w-4.5" strokeWidth={2} />
                        </div>
                        <h3 className="text-lg font-semibold tracking-tight text-foreground truncate">
                          {plan.name}
                        </h3>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {plan.badgeText && (
                          <span
                            className="inline-flex items-center rounded-full bg-primary/10 text-primary px-2.5 py-0.5 text-[11px] font-medium"
                            style={
                              accentColor
                                ? {
                                    backgroundColor: `${accentColor}1a`,
                                    color: accentColor,
                                  }
                                : undefined
                            }
                          >
                            {plan.badgeText}
                          </span>
                        )}
                        {isCurrentActive && (
                          <span className="inline-flex items-center rounded-full bg-primary/10 text-primary px-2.5 py-0.5 text-[11px] font-medium">
                            当前生效
                          </span>
                        )}
                      </div>
                    </div>

                    {plan.description && (
                      <p className="text-sm text-muted-foreground leading-relaxed text-pretty">
                        {plan.description}
                      </p>
                    )}
                  </div>

                  {/* 价格与周期区：排版优先，去灰框套娃 */}
                  <div className="mt-6 space-y-4">
                    {skus.length > 1 && (
                      <div
                        role="tablist"
                        aria-label={`${plan.name} 计费周期`}
                        className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-muted/65 p-1 border border-border/50"
                      >
                        {skus.map((sku) => {
                          const isSelected = sku.id === selectedSku?.id;
                          return (
                            <button
                              key={sku.id}
                              type="button"
                              role="tab"
                              aria-selected={isSelected}
                              onClick={() =>
                                setSelectedSkuByPlan((prev) => ({ ...prev, [plan.id]: sku.id }))
                              }
                              className={cn(
                                'px-3 py-1.5 rounded-lg text-xs font-medium transition-[background-color,color,box-shadow] duration-150 cursor-pointer',
                                isSelected
                                  ? 'bg-background text-foreground shadow-xs'
                                  : 'text-muted-foreground hover:text-foreground'
                              )}
                            >
                              {sku.name}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {selectedSku ? (
                      <div className="space-y-1.5">
                        <div className="flex items-baseline gap-2 flex-wrap">
                          {fiatFen > 0 ? (
                            <div className="inline-flex items-baseline">
                              <span className="text-lg font-semibold text-muted-foreground mr-0.5">
                                ¥
                              </span>
                              <span className="text-4xl font-bold tracking-tight tabular-nums leading-none text-foreground">
                                {formatFenPriceDisplay(fiatFen)}
                              </span>
                              <span className="text-sm text-muted-foreground ml-1.5">
                                {getSkuCadenceSuffix(selectedSku)}
                              </span>
                            </div>
                          ) : null}

                          {savedFen > 0 && (
                            <div className="inline-flex items-center gap-1.5">
                              <span className="text-xs text-muted-foreground line-through tabular-nums">
                                ¥{formatFenPriceDisplay(originalFiatFen)}
                              </span>
                              <span className="inline-flex items-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 px-2 py-0.5 text-[11px] font-medium tabular-nums">
                                立省 ¥{formatFenPriceDisplay(savedFen)}
                              </span>
                            </div>
                          )}

                          {ledgerService && selectedSku.allowLedgerPay && (
                            <span
                              className={cn(
                                'tabular-nums',
                                fiatFen > 0
                                  ? 'text-xs text-muted-foreground w-full pt-0.5'
                                  : 'text-3xl font-bold tracking-tight text-foreground'
                              )}
                            >
                              {fiatFen > 0 ? '或使用 ' : ''}
                              {formatAmount(selectedSku.price, skuAcc?.currency?.precision ?? 0)}{' '}
                              {skuAcc?.currency?.name || selectedSku.currencyCode}
                            </span>
                          )}
                        </div>

                        <p className="text-xs text-muted-foreground">
                          {skus.length === 1 && selectedSku.name ? `${selectedSku.name} · ` : ''}
                          {selectedSku.durationDays === null
                            ? '一次开通，永久有效'
                            : `有效期 ${selectedSku.durationDays} 天`}
                        </p>
                      </div>
                    ) : (
                      <div className="text-xs text-muted-foreground py-3">暂未配置售卖周期</div>
                    )}

                    {/* 主操作按钮紧跟价格下方，跨卡片水平对齐 */}
                    <div className="space-y-2 pt-1">
                      <Button
                        size="lg"
                        variant={usePrimaryButton ? 'default' : 'outline'}
                        className="w-full h-10 rounded-xl font-medium active:scale-[0.96] transition-[transform,background-color,border-color,color] duration-150"
                        disabled={!selectedSku || blockedByLifetime || !skuCanBuy}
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
                        <p className="text-[11px] text-center text-muted-foreground leading-snug">
                          升级即刻生效，原「{activePlan.name}」剩余时长自动保留顺延
                        </p>
                      )}
                    </div>
                  </div>

                  {/* 专享权益清单 */}
                  {Array.isArray(plan.features) && plan.features.length > 0 && (
                    <div className="mt-6 pt-5 border-t border-border/60 flex-1 space-y-3">
                      <div className="text-xs font-medium text-muted-foreground">包含权益</div>
                      <ul className="space-y-2.5">
                        {plan.features.map((feat, idx) => (
                          <li key={idx} className="flex items-start gap-2.5 text-sm leading-snug">
                            <span
                              className="h-4.5 w-4.5 rounded-full flex items-center justify-center shrink-0 mt-0.5"
                              style={{
                                backgroundColor: accentColor
                                  ? `${accentColor}18`
                                  : 'color-mix(in oklab, var(--primary) 12%, transparent)',
                                color: accentColor || 'var(--primary)',
                              }}
                            >
                              <Check className="h-3 w-3" strokeWidth={2.5} />
                            </span>
                            <span className="text-foreground/90 text-pretty">{feat}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}

        {/* 公开定价页底部信任背书条 */}
        {isPricing && !loading && plans.length > 0 && (
          <div className="pt-4 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-primary shrink-0" />
              支付完成即刻生效
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-primary shrink-0" />
              升级自动保存原等级剩余时长
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Crown className="h-3.5 w-3.5 text-primary shrink-0" />
              随时可在个人中心查看有效期与订单
            </span>
          </div>
        )}
      </section>

      {/* 我的会员订单记录 */}
      {isAuthenticated && showOrders && (
        <section className="space-y-3 pt-2">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold flex items-center gap-2 tracking-tight">
              <ReceiptText className="h-4 w-4 text-muted-foreground" />
              开通与续费记录
              {totalOrders > 0 && (
                <span className="text-xs font-normal text-muted-foreground tabular-nums">
                  ({totalOrders})
                </span>
              )}
            </h2>
          </div>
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
        </section>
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
                <p className="text-xs text-destructive">站点暂未开启在线支付渠道，暂时无法购买此会员计划</p>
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
                        onClick={() => {
                          setPayMethod(p.provider);
                          checkoutIdemKeyRef.current = generateIdemKey();
                        }}
                      >
                        {p.displayName} (¥{formatFen(checkoutTarget.sku.fiatPriceFen)})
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
                    ¥{formatFen(checkoutTarget.sku.fiatPriceFen)}
                  </span>
                ) : checkoutAllowLedger ? (
                  <span className="font-bold tabular-nums">
                    {formatAmount(checkoutTarget.sku.price, checkoutAcc?.currency?.precision ?? 0)}{' '}
                    {checkoutAcc?.currency?.name || checkoutTarget.sku.currencyCode}
                  </span>
                ) : (
                  <span className="text-muted-foreground">暂不可用</span>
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
          silentSuccess
          onSuccess={async () => {
            setPayDialogOpen(false);
            setActivePayOrder(null);
            setActivePayChannel(null);
            setPendingOrder(null);
            toast.success('支付成功，会员权益已生效！');
            await fetchAll();
            await reloadFirstPageOrders();
            refreshUser?.();
          }}
          onCancelled={async () => {
            setActivePayOrder(null);
            setActivePayChannel(null);
            setPendingOrder(null);
            await fetchAll();
            await reloadFirstPageOrders();
          }}
        />
      )}
    </div>
  );
}
