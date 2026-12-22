'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { ReceiptText, Crown } from 'lucide-react';
import { toast } from 'sonner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/contexts/AuthContext';
import {
  clientExtensionRegistry,
  useOptionalLedger,
  useOptionalPayment,
} from '@/extensions/client';
import { membershipApi } from '@/extensions/membership/api';
import { isSkuLedgerPayable } from '@/extensions/membership/utils/formatters';
import { MembershipStatusCard } from '@/extensions/membership/components/user/MembershipStatusCard';
import { MembershipPlanGrid } from '@/extensions/membership/components/user/MembershipPlanGrid';
import { MembershipCheckoutDialog } from '@/extensions/membership/components/user/MembershipCheckoutDialog';
import { MembershipOrdersTable } from '@/extensions/membership/components/shared/MembershipOrdersTable';
import { generateIdemKey } from '@/lib/commerce';

/**
 * 个人中心：会员中心页（已移除未使用的 pricing 变体与空壳 entitlements，复用共享 MembershipOrdersTable）
 */
export default function UserMembershipPage() {
  const { isAuthenticated, openLoginDialog, checkAuth } = useAuth();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get('tab');
  const ledgerService = clientExtensionRegistry.getService('ledger');
  const paymentService = clientExtensionRegistry.getService('payment');
  const { currencies: activeCurrencies } = useOptionalLedger();
  const { providers: initialPaymentProviders } = useOptionalPayment();
  const PaymentCheckoutDialog = paymentService?.CheckoutDialog;

  const [activeTab, setActiveTab] = useState(() => (tabParam === 'orders' ? 'orders' : 'plans'));

  useEffect(() => {
    if (tabParam === 'orders' || tabParam === 'plans') {
      setActiveTab(tabParam);
    }
  }, [tabParam]);

  const [plans, setPlans] = useState([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [myStatus, setMyStatus] = useState({ active: null, activeMemberships: [] });
  const [pendingOrder, setPendingOrder] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [paymentProviders, setPaymentProviders] = useState(initialPaymentProviders);
  const [selectedSkuByPlan, setSelectedSkuByPlan] = useState({});
  const [ordersRefreshKey, setOrdersRefreshKey] = useState(0);

  // 确认弹窗状态
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState(null); // { plan, sku }
  const [submitting, setSubmitting] = useState(false);
  const [cancellingPending, setCancellingPending] = useState(false);
  const checkoutIdemKeyRef = useRef(null);

  // 外部支付收银台状态
  const [payDialogOpen, setPayDialogOpen] = useState(false);
  const [activePayOrder, setActivePayOrder] = useState(null);
  const [activePayChannel, setActivePayChannel] = useState(null);

  const loadPlans = useCallback(async () => {
    setPlansLoading(true);
    try {
      const res = await membershipApi.getPlans();
      const list = res?.items || [];
      setPlans(list);
      setSelectedSkuByPlan((prev) => {
        const next = { ...prev };
        for (const p of list) {
          if (!next[p.id] && p.skus?.[0]?.id) next[p.id] = p.skus[0].id;
        }
        return next;
      });
    } catch (error) {
      toast.error(error.message || '加载会员方案失败');
    } finally {
      setPlansLoading(false);
    }
  }, []);

  const loadMyState = useCallback(async () => {
    if (!isAuthenticated) {
      setMyStatus({ active: null, activeMemberships: [] });
      setPendingOrder(null);
      return;
    }
    try {
      const meRes = await membershipApi.getMe();
      setMyStatus({
        active: meRes?.active || null,
        activeMemberships: meRes?.activeMemberships || [],
      });
      setPendingOrder(meRes?.pendingOrder || null);
    } catch {
      // 忽略
    }
  }, [isAuthenticated]);

  const loadPaymentsAndAccounts = useCallback(async () => {
    if (paymentService?.api?.getProviders) {
      paymentService.api
        .getProviders()
        .then((list) => setPaymentProviders(list || []))
        .catch(() => {});
    }
    if (isAuthenticated && ledgerService?.api?.getAccounts) {
      ledgerService.api
        .getAccounts()
        .then((list) => setAccounts(list || []))
        .catch(() => {});
    }
  }, [isAuthenticated, ledgerService, paymentService]);

  useEffect(() => {
    loadPlans();
  }, [loadPlans]);

  useEffect(() => {
    loadMyState();
    loadPaymentsAndAccounts();
  }, [loadMyState, loadPaymentsAndAccounts]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadMyState(), loadPaymentsAndAccounts()]);
    setOrdersRefreshKey((k) => k + 1);
    checkAuth?.();
  }, [loadMyState, loadPaymentsAndAccounts, checkAuth]);

  const handleOpenConfirm = (plan, sku) => {
    if (!isAuthenticated) {
      openLoginDialog?.();
      return;
    }
    const canLedger = isSkuLedgerPayable(sku, activeCurrencies);
    const canFiat = Boolean(sku?.fiatPriceFen > 0 && paymentProviders.length > 0);
    if (!canLedger && !canFiat) {
      toast.error(
        sku?.fiatPriceFen > 0
          ? '暂未配置在线支付渠道，暂时无法购买，请联系管理员'
          : '当前套餐暂未配置可用的支付方式，请联系管理员',
      );
      return;
    }
    checkoutIdemKeyRef.current = generateIdemKey('member');
    setConfirmTarget({ plan, sku });
    setConfirmOpen(true);
  };

  const handleConfirmPurchase = async ({ paymentProvider }) => {
    if (!confirmTarget?.sku) return;
    const idemKey = checkoutIdemKeyRef.current || generateIdemKey('member');
    checkoutIdemKeyRef.current = idemKey;

    setSubmitting(true);
    try {
      if (paymentProvider && paymentService?.api) {
        const provObj = paymentProviders.find((p) => p.provider === paymentProvider);
        const scene = paymentService.pickDefaultScene
          ? paymentService.pickDefaultScene(provObj)
          : provObj?.supportedScenes?.[0] || '';
        if (!scene) {
          toast.error('当前支付方式暂未配置可用支付场景，请更换其他方式');
          return;
        }

        const res = await membershipApi.createExternalOrder({
          skuId: confirmTarget.sku.id,
          provider: paymentProvider,
          scene,
          idempotencyKey: idemKey,
          returnUrl: typeof window !== 'undefined' ? window.location.href : undefined,
        });

        checkoutIdemKeyRef.current = null;
        setConfirmOpen(false);
        setActivePayOrder(res.order);
        setActivePayChannel(res.payment);
        setPayDialogOpen(true);
        setOrdersRefreshKey((k) => k + 1);
        return;
      }

      const res = await membershipApi.buy(confirmTarget.sku.id, idemKey);
      checkoutIdemKeyRef.current = null;
      toast.success(res?.message || '开通成功！');
      setConfirmOpen(false);
      await refreshAll();
    } catch (error) {
      checkoutIdemKeyRef.current = generateIdemKey('member');
      toast.error(error.message || '开通失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelPending = async (order) => {
    if (!order?.paymentOrderNo || !paymentService?.api?.cancelOrder) return;
    setCancellingPending(true);
    try {
      await paymentService.api.cancelOrder(order.paymentOrderNo);
      toast.success('已取消待支付订单');
      await refreshAll();
    } catch (error) {
      toast.error(error.message || '取消失败');
    } finally {
      setCancellingPending(false);
    }
  };

  return (
    <div className="space-y-6">
      <MembershipStatusCard
        active={myStatus.active}
        activeMemberships={myStatus.activeMemberships}
        pendingOrder={pendingOrder}
        cancellingPending={cancellingPending}
        onCancelPending={paymentService?.api?.cancelOrder ? handleCancelPending : null}
      />

      <Tabs
        value={isAuthenticated ? activeTab : 'plans'}
        onValueChange={setActiveTab}
        className="space-y-4"
      >
        <TabsList>
          <TabsTrigger value="plans" className="gap-1.5">
            <Crown className="h-4 w-4" />
            会员方案
          </TabsTrigger>
          {isAuthenticated && (
            <TabsTrigger value="orders" className="gap-1.5">
              <ReceiptText className="h-4 w-4" />
              会员记录
            </TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="plans">
          <MembershipPlanGrid
            plans={plans}
            loading={plansLoading}
            activeMemberships={myStatus.activeMemberships}
            selectedSkuByPlan={selectedSkuByPlan}
            onSelectSku={(planId, skuId) =>
              setSelectedSkuByPlan((prev) => ({ ...prev, [planId]: skuId }))
            }
            onPurchaseClick={handleOpenConfirm}
            hasPaymentProviders={paymentProviders.length > 0}
          />
        </TabsContent>

        {isAuthenticated && (
          <TabsContent value="orders">
            <MembershipOrdersTable
              isAdmin={false}
              refreshKey={ordersRefreshKey}
              onOrderChanged={refreshAll}
            />
          </TabsContent>
        )}
      </Tabs>

      <MembershipCheckoutDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        plan={confirmTarget?.plan}
        sku={confirmTarget?.sku}
        accounts={accounts}
        paymentProviders={paymentProviders}
        submitting={submitting}
        onConfirm={handleConfirmPurchase}
      />

      {PaymentCheckoutDialog && (
        <PaymentCheckoutDialog
          open={payDialogOpen}
          onOpenChange={setPayDialogOpen}
          order={activePayOrder}
          payment={activePayChannel}
          onSuccess={async () => {
            setPayDialogOpen(false);
            toast.success('会员已开通生效！');
            await refreshAll();
          }}
          onCancelled={async () => {
            await refreshAll();
          }}
        />
      )}
    </div>
  );
}
