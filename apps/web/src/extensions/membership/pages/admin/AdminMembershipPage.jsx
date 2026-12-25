'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { Crown, Plus, Users, ReceiptText, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/common/PageHeader';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { clientExtensionRegistry, useOptionalPayment } from '@/extensions/client';
import { membershipApi } from '@/extensions/membership/api';
import { useMembership } from '@/extensions/membership/contexts/MembershipContext';
import { MembershipPlansTab } from '@/extensions/membership/components/admin/MembershipPlansTab';
import { MembershipMembersTab } from '@/extensions/membership/components/admin/MembershipMembersTab';
import { MembershipPlanDialog } from '@/extensions/membership/components/admin/MembershipPlanDialog';
import { MembershipSkuDialog } from '@/extensions/membership/components/admin/MembershipSkuDialog';
import { MembershipGrantDialog } from '@/extensions/membership/components/admin/MembershipGrantDialog';
import { MembershipOrdersTable } from '@/extensions/membership/components/shared/MembershipOrdersTable';

/**
 * 管理后台：会员等级管理页（模块化拆分后的轻量装配容器）
 */
export default function AdminMembershipPage() {
  const router = useRouter();
  const pathname = usePathname();
  const ledgerService = clientExtensionRegistry.getService('ledger');
  const paymentService = clientExtensionRegistry.getService('payment');
  const { hasPaymentProviders: ssrHasPaymentProviders } = useOptionalPayment();
  const { refreshMembershipPlans } = useMembership();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get('tab');
  const keywordParam = searchParams.get('keyword') || '';
  const paymentChannelParam = searchParams.get('paymentChannel') || 'all';

  const [activeTab, setActiveTab] = useState(() =>
    ['plans', 'members', 'orders'].includes(tabParam) ? tabParam : 'plans'
  );

  useEffect(() => {
    if (['plans', 'members', 'orders'].includes(tabParam)) {
      setActiveTab(tabParam);
    }
  }, [tabParam]);

  const handleTabChange = (nextTab) => {
    setActiveTab(nextTab);
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', nextTab);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  const [plans, setPlans] = useState([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [roles, setRoles] = useState([]);
  const [currencies, setCurrencies] = useState([]);
  const [hasPaymentProviders, setHasPaymentProviders] = useState(ssrHasPaymentProviders);

  const [planDialogOpen, setPlanDialogOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState(null);

  const [skuDialogOpen, setSkuDialogOpen] = useState(false);
  const [skuTargetPlan, setSkuTargetPlan] = useState(null);
  const [editingSku, setEditingSku] = useState(null);

  const [grantDialogOpen, setGrantDialogOpen] = useState(false);
  const [membersRefreshKey, setMembersRefreshKey] = useState(0);
  const [ordersRefreshKey, setOrdersRefreshKey] = useState(0);
  const [togglingPlanIds, setTogglingPlanIds] = useState(() => new Set());
  const [togglingSkuIds, setTogglingSkuIds] = useState(() => new Set());

  const fetchPlans = useCallback(async () => {
    setPlansLoading(true);
    try {
      const res = await membershipApi.admin.getPlans();
      setPlans(res?.items || []);
    } catch (error) {
      toast.error(error.message || '加载会员等级失败');
    } finally {
      setPlansLoading(false);
    }
  }, []);

  const fetchMeta = useCallback(async () => {
    try {
      const roleRes = await membershipApi.admin.getRoles();
      setRoles(roleRes?.items || roleRes || []);
    } catch {
      // 忽略网络错误
    }
    if (ledgerService?.api?.getCurrencies) {
      try {
        const currRes = await ledgerService.api.getCurrencies();
        const list = Array.isArray(currRes) ? currRes : currRes?.items || [];
        setCurrencies(list);
      } catch {
        // 忽略
      }
    }
    if (paymentService?.api?.getProviders) {
      try {
        const list = await paymentService.api.getProviders();
        setHasPaymentProviders(Array.isArray(list) && list.length > 0);
      } catch {
        // 忽略
      }
    }
  }, [ledgerService, paymentService]);

  useEffect(() => {
    fetchPlans();
    fetchMeta();
  }, [fetchPlans, fetchMeta]);

  const handleDeletePlan = async (plan) => {
    try {
      await membershipApi.admin.deletePlan(plan.id);
      toast.success('会员等级已删除');
      fetchPlans();
      refreshMembershipPlans();
    } catch (error) {
      toast.error(error.message || '删除失败');
    }
  };

  const handleDeleteSku = async (sku) => {
    try {
      await membershipApi.admin.deleteSku(sku.id);
      toast.success('周期套餐已删除');
      fetchPlans();
      refreshMembershipPlans();
    } catch (error) {
      toast.error(error.message || '删除失败');
    }
  };

  const handleTogglePlanActive = async (plan) => {
    const nextActive = !plan.isActive;
    setTogglingPlanIds((prev) => {
      const next = new Set(prev);
      next.add(plan.id);
      return next;
    });
    try {
      await membershipApi.admin.updatePlan(plan.id, { isActive: nextActive });
      setPlans((prev) =>
        prev.map((p) => (p.id === plan.id ? { ...p, isActive: nextActive } : p)),
      );
      toast.success(nextActive ? `「${plan.name}」已启用` : `「${plan.name}」已停用`);
      refreshMembershipPlans();
    } catch (error) {
      toast.error(error.message || '状态更新失败');
    } finally {
      setTogglingPlanIds((prev) => {
        const next = new Set(prev);
        next.delete(plan.id);
        return next;
      });
    }
  };

  const handleToggleSkuActive = async (plan, sku) => {
    const nextActive = !sku.isActive;
    setTogglingSkuIds((prev) => {
      const next = new Set(prev);
      next.add(sku.id);
      return next;
    });
    try {
      await membershipApi.admin.updateSku(sku.id, { isActive: nextActive });
      setPlans((prev) =>
        prev.map((p) =>
          p.id === plan.id
            ? {
                ...p,
                skus: (p.skus || []).map((s) =>
                  s.id === sku.id ? { ...s, isActive: nextActive } : s,
                ),
              }
            : p,
        ),
      );
      toast.success(
        nextActive
          ? `「${plan.name} · ${sku.name}」已上架`
          : `「${plan.name} · ${sku.name}」已停售`,
      );
      refreshMembershipPlans();
    } catch (error) {
      toast.error(error.message || '状态更新失败');
    } finally {
      setTogglingSkuIds((prev) => {
        const next = new Set(prev);
        next.delete(sku.id);
        return next;
      });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="会员管理"
        description="配置会员等级、绑定专属 RBAC 角色与周期定价，管理用户会员有效期与订单。"
      />

      <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="plans" className="gap-1.5">
              <Crown className="h-4 w-4" />
              等级与定价
            </TabsTrigger>
            <TabsTrigger value="members" className="gap-1.5">
              <Users className="h-4 w-4" />
              会员列表
            </TabsTrigger>
            <TabsTrigger value="orders" className="gap-1.5">
              <ReceiptText className="h-4 w-4" />
              会员订单
            </TabsTrigger>
          </TabsList>

          <div className="flex items-center gap-2">
            {activeTab === 'plans' && (
              <Button
                size="sm"
                onClick={() => {
                  setEditingPlan(null);
                  setPlanDialogOpen(true);
                }}
              >
                <Plus className="h-4 w-4 mr-1" />
                新建等级
              </Button>
            )}
            {activeTab === 'members' && (
              <Button
                size="sm"
                disabled={plans.length === 0}
                onClick={() => setGrantDialogOpen(true)}
              >
                <UserPlus className="h-4 w-4 mr-1" />
                手动授予
              </Button>
            )}
          </div>
        </div>

        <TabsContent value="plans">
          <MembershipPlansTab
            plans={plans}
            loading={plansLoading}
            togglingPlanIds={togglingPlanIds}
            togglingSkuIds={togglingSkuIds}
            onCreatePlan={() => {
              setEditingPlan(null);
              setPlanDialogOpen(true);
            }}
            onEditPlan={(plan) => {
              setEditingPlan(plan);
              setPlanDialogOpen(true);
            }}
            onDeletePlan={handleDeletePlan}
            onTogglePlanActive={handleTogglePlanActive}
            onCreateSku={(plan) => {
              setSkuTargetPlan(plan);
              setEditingSku(null);
              setSkuDialogOpen(true);
            }}
            onEditSku={(plan, sku) => {
              setSkuTargetPlan(plan);
              setEditingSku(sku);
              setSkuDialogOpen(true);
            }}
            onDeleteSku={handleDeleteSku}
            onToggleSkuActive={handleToggleSkuActive}
          />
        </TabsContent>

        <TabsContent value="members">
          <MembershipMembersTab
            plans={plans}
            refreshKey={membersRefreshKey}
            onChanged={() => setOrdersRefreshKey((k) => k + 1)}
          />
        </TabsContent>

        <TabsContent value="orders">
          <MembershipOrdersTable
            isAdmin
            initialKeyword={keywordParam}
            initialPaymentChannel={paymentChannelParam}
            refreshKey={ordersRefreshKey}
            onOrderChanged={() => setMembersRefreshKey((k) => k + 1)}
          />
        </TabsContent>
      </Tabs>

      <MembershipPlanDialog
        open={planDialogOpen}
        onOpenChange={setPlanDialogOpen}
        editingPlan={editingPlan}
        roles={roles}
        onSaved={() => {
          fetchPlans();
          fetchMeta();
          refreshMembershipPlans();
        }}
      />

      <MembershipSkuDialog
        open={skuDialogOpen}
        onOpenChange={setSkuDialogOpen}
        plan={skuTargetPlan}
        editingSku={editingSku}
        currencies={currencies}
        hasPaymentProviders={hasPaymentProviders}
        onSaved={() => {
          fetchPlans();
          refreshMembershipPlans();
        }}
      />

      <MembershipGrantDialog
        open={grantDialogOpen}
        onOpenChange={setGrantDialogOpen}
        plans={plans}
        onGranted={() => {
          setMembersRefreshKey((k) => k + 1);
          setOrdersRefreshKey((k) => k + 1);
        }}
      />
    </div>
  );
}
