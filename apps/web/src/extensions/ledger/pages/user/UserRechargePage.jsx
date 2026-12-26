'use client';

import { useState, useEffect, useCallback } from 'react';
import { CreditCard, Loader2, Sparkles, Check, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { DataTable } from '@/components/common/DataTable';
import Time from '@/components/common/Time';
import Link from '@/components/common/Link';
import { cn } from '@/lib/utils';
import { clientExtensionRegistry } from '@/extensions/client';
import { ledgerApi } from '@/extensions/ledger/api';
import { LEDGER_RECHARGE_BIZ_TYPE } from '@/extensions/ledger/constants';
import {
  formatCurrencyAmount,
  toEditableCurrencyValue,
} from '@/extensions/ledger/utils/formatters';

export default function UserRechargePage() {
  const paymentService = clientExtensionRegistry.getService('payment');
  const paymentApi = paymentService?.api;
  const PaymentCheckoutDialog = paymentService?.CheckoutDialog;
  const formatFen = paymentService?.formatFen || ((fen) => toEditableCurrencyValue(fen, 2));
  const statusMetaMap = paymentService?.PAYMENT_ORDER_STATUS_META || {};
  const providerLabels = paymentService?.PAYMENT_PROVIDER_LABELS || {};

  const [providers, setProviders] = useState([]);
  const [packages, setPackages] = useState([]);
  const [orders, setOrders] = useState([]);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  const [selectedPackageId, setSelectedPackageId] = useState(null);
  const [selectedProvider, setSelectedProvider] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [activeOrder, setActiveOrder] = useState(null);
  const [activePayment, setActivePayment] = useState(null);

  const fetchOrders = useCallback(async (targetPage = 1) => {
    if (!paymentApi) return;
    try {
      const res = await paymentApi.getMyOrders({
        page: targetPage,
        limit: 10,
        bizType: LEDGER_RECHARGE_BIZ_TYPE,
      });
      setOrders(res.items || []);
      setOrdersTotal(res.total || 0);
    } catch {
      // ignore
    }
  }, [paymentApi]);

  useEffect(() => {
    async function load() {
      if (!paymentApi) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const [provList, pkgList] = await Promise.all([
          paymentApi.getProviders(),
          ledgerApi.getRechargePackages(),
        ]);
        setProviders(provList || []);
        setPackages(pkgList || []);
        if (pkgList?.length > 0) setSelectedPackageId(pkgList[0].id);
        if (provList?.length > 0) setSelectedProvider(provList[0].provider);
      } catch (error) {
        toast.error(error.message || '加载充值信息失败');
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [paymentApi]);

  useEffect(() => {
    fetchOrders(page);
  }, [page, fetchOrders]);

  const handleCreateOrder = async () => {
    if (!selectedPackageId) {
      toast.error('请先选择充值套餐');
      return;
    }
    const provObj = providers.find((p) => p.provider === selectedProvider);
    if (!provObj) {
      toast.error('当前暂无可用支付渠道');
      return;
    }
    const scene = paymentService?.pickDefaultScene
      ? paymentService.pickDefaultScene(provObj)
      : (provObj.supportedScenes?.[0] || '');

    setSubmitting(true);
    try {
      const res = await ledgerApi.createRechargeOrder({
        packageId: selectedPackageId,
        provider: provObj.provider,
        scene,
        returnUrl: typeof window !== 'undefined' ? window.location.href : undefined,
      });
      setActiveOrder(res.order);
      setActivePayment(res.payment);
      setCheckoutOpen(true);
      fetchOrders(1);
    } catch (error) {
      toast.error(error.message || '发起支付失败');
    } finally {
      setSubmitting(false);
    }
  };

  const selectedPkg = packages.find((p) => p.id === selectedPackageId);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="relative overflow-hidden rounded-2xl bg-muted/30 border border-border/50 p-6">
        <div className="relative z-10 flex flex-col md:flex-row items-center md:items-start text-center md:text-left justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-foreground flex items-center justify-center md:justify-start gap-3">
              <span className="p-2 rounded-lg bg-primary/10 text-primary">
                <CreditCard className="h-5 w-5" />
              </span>
              账户充值
            </h1>
            <p className="text-muted-foreground text-sm md:text-base max-w-lg">
              支持支付宝与微信支付，付款后自动实时到账。
            </p>
          </div>
          <div className="shrink-0">
            <Link href="/profile/wallet">
              <Button
                variant="outline"
                className="gap-2 bg-background/50 backdrop-blur-sm hover:bg-background/80 transition-colors border-border/50 shadow-sm"
              >
                <Wallet className="h-4 w-4" />
                返回我的钱包
              </Button>
            </Link>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, idx) => (
            <Skeleton key={idx} className="h-32 w-full rounded-xl" />
          ))}
        </div>
      ) : providers.length === 0 || packages.length === 0 ? (
        <Card className="shadow-none">
          <CardContent className="py-12 text-center text-muted-foreground">
            {providers.length === 0
              ? '管理员暂未启用任何在线支付渠道，请稍后再试。'
              : '暂未上架充值套餐，请联系管理员配置。'}
          </CardContent>
        </Card>
      ) : (
        <Card className="shadow-none">
          <CardHeader>
            <CardTitle className="text-base">选择充值套餐</CardTitle>
            <CardDescription>点击套餐卡片并选择支付方式即可完成充值</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* 套餐网格 */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {packages.map((pkg) => {
                const isSelected = pkg.id === selectedPackageId;
                const precision = pkg.targetCurrencyPrecision ?? 0;
                return (
                  <button
                    key={pkg.id}
                    type="button"
                    onClick={() => setSelectedPackageId(pkg.id)}
                    className={cn(
                      'relative text-left rounded-xl border p-4 transition-all cursor-pointer',
                      isSelected
                        ? 'border-primary bg-primary/5 ring-1 ring-primary'
                        : 'border-border hover:border-primary/40 bg-card'
                    )}
                  >
                    {isSelected && (
                      <span className="absolute top-3 right-3 h-5 w-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center">
                        <Check className="h-3 w-3" />
                      </span>
                    )}
                    <div className="font-semibold text-base">{pkg.name}</div>
                    <div className="mt-2 flex items-baseline gap-1 tabular-nums">
                      <span className="text-2xl font-bold text-primary">¥{formatFen(pkg.priceAmount)}</span>
                    </div>
                    <div className="mt-2 text-sm text-foreground tabular-nums">
                      到账 {formatCurrencyAmount(pkg.creditAmount, precision)} {pkg.targetCurrencyName || pkg.targetCurrencyCode}
                    </div>
                    {Number(pkg.bonusAmount) > 0 && (
                      <div className="mt-1.5 inline-flex items-center gap-1 text-xs text-amber-600 font-medium">
                        <Sparkles className="h-3 w-3" />
                        额外赠送 +{formatCurrencyAmount(pkg.bonusAmount, pkg.bonusCurrencyPrecision ?? precision)}{' '}
                        {pkg.bonusCurrencyCode && pkg.bonusCurrencyCode !== pkg.targetCurrencyCode
                          ? (pkg.bonusCurrencyName || pkg.bonusCurrencyCode)
                          : (pkg.targetCurrencyName || pkg.targetCurrencyCode)}
                      </div>
                    )}
                    {pkg.description && (
                      <p className="mt-1.5 text-xs text-muted-foreground line-clamp-1">{pkg.description}</p>
                    )}
                  </button>
                );
              })}
            </div>

            {/* 支付方式选择 */}
            <div className="space-y-3 pt-2 border-t">
              <div className="text-sm font-medium">选择支付方式</div>
              <div className="flex flex-wrap gap-3">
                {providers.map((p) => {
                  const active = selectedProvider === p.provider;
                  return (
                    <Button
                      key={p.provider}
                      type="button"
                      variant={active ? 'default' : 'outline'}
                      onClick={() => setSelectedProvider(p.provider)}
                      className="min-w-32"
                    >
                      {p.displayName || providerLabels[p.provider] || p.provider}
                      {p.isSandbox && <Badge variant="secondary" className="ml-1.5 text-[10px]">沙箱</Badge>}
                    </Button>
                  );
                })}
              </div>
            </div>

            {/* 提交栏 */}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-4 border-t">
              <div className="text-sm text-muted-foreground">
                {selectedPkg && (
                  <>
                    应付金额：
                    <span className="text-xl font-bold text-foreground tabular-nums ml-1">
                      ¥{formatFen(selectedPkg.priceAmount)}
                    </span>
                  </>
                )}
              </div>
              <Button
                size="lg"
                onClick={handleCreateOrder}
                disabled={submitting || !selectedPackageId || !selectedProvider}
                className="w-full sm:w-auto min-w-40"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin mr-1" />}
                立即支付
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* 充值支付历史 */}
      <Card className="shadow-none">
        <CardHeader>
          <CardTitle className="text-base">我的充值记录</CardTitle>
        </CardHeader>
        <CardContent>
          <DataTable
            columns={[
              {
                key: 'orderNo',
                label: '订单号',
                render: (val) => <span className="font-mono text-xs">{val}</span>,
              },
              { key: 'subject', label: '内容' },
              {
                key: 'provider',
                label: '渠道',
                render: (val) => providerLabels[val] || val,
              },
              {
                key: 'amount',
                label: '金额',
                render: (val) => <span className="font-medium tabular-nums">¥{formatFen(val)}</span>,
              },
              {
                key: 'status',
                label: '状态',
                render: (val) => {
                  const meta = statusMetaMap[val] || { label: val, variant: 'outline' };
                  return <Badge variant={meta.variant}>{meta.label}</Badge>;
                },
              },
              {
                key: 'createdAt',
                label: '创建时间',
                render: (val) => <Time date={val} fromNow />,
              },
            ]}
            data={orders}
            pagination={{ page, limit: 10, total: ordersTotal, onPageChange: setPage }}
            emptyMessage="暂无充值记录"
          />
        </CardContent>
      </Card>

      {PaymentCheckoutDialog && (
        <PaymentCheckoutDialog
          open={checkoutOpen}
          onOpenChange={setCheckoutOpen}
          order={activeOrder}
          payment={activePayment}
          onSuccess={() => {
            fetchOrders(1);
          }}
          onCancelled={() => {
            fetchOrders(1);
          }}
        />
      )}
    </div>
  );
}
