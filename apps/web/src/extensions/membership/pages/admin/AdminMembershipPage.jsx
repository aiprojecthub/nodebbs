'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Crown,
  Plus,
  Edit,
  Trash2,
  Users,
  ReceiptText,
  UserPlus,
  RotateCcw,
  RefreshCw,
  Ban,
  Shield,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { PageHeader } from '@/components/common/PageHeader';
import { DataTable } from '@/components/common/DataTable';
import { FormDialog } from '@/components/common/FormDialog';
import { SearchSelect } from '@/components/common/SearchSelect';
import { confirm } from '@/components/common/ConfirmPopover';
import Time from '@/components/common/Time';
import Link from '@/components/common/Link';
import UserAvatar from '@/components/user/UserAvatar';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { membershipApi } from '@/extensions/membership/api';
import { clientExtensionRegistry } from '@/extensions/client';
import { rbacApi, searchApi } from '@/lib/api';

const FALLBACK_CURRENCY_CODE = 'credits';

function fallbackFormatCurrencyAmount(amount, precision = 0) {
  const num = Number(amount || 0);
  if (!precision || precision <= 0) return String(Math.round(num));
  return (num / 10 ** precision).toFixed(precision);
}

function fallbackParseCurrencyInput(input, precision = 0) {
  const num = Number(input);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 10 ** Math.max(0, precision));
}

function fallbackToEditableCurrencyValue(amount, precision = 0) {
  if (amount === null || amount === undefined) return '';
  const num = Number(amount);
  if (!Number.isFinite(num)) return '';
  if (!precision || precision <= 0) return String(Math.round(num));
  return (num / 10 ** precision).toFixed(precision);
}

const BILLING_CYCLE_PRESETS = [
  { value: 'monthly', label: '月卡（30天）', defaultName: '月卡', defaultDays: 30 },
  { value: 'quarterly', label: '季卡（90天）', defaultName: '季卡', defaultDays: 90 },
  { value: 'yearly', label: '年卡（365天）', defaultName: '年卡', defaultDays: 365 },
  { value: 'lifetime', label: '终身会员', defaultName: '终身会员', defaultDays: null },
  { value: 'custom', label: '自定义天数', defaultName: '体验卡', defaultDays: 7 },
];

const PAY_MODES = [
  { value: 'ledger', label: '站内货币' },
  { value: 'fiat', label: '人民币直购' },
  { value: 'both', label: '两者皆可' },
];

const MEMBER_STATUS_META = {
  active: { label: '生效中', variant: 'default' },
  paused: { label: '已挂起(保留)', variant: 'outline' },
  queued: { label: '排队待生效', variant: 'outline' },
  expired: { label: '已到期', variant: 'secondary' },
  revoked: { label: '已撤销', variant: 'secondary' },
};

const ORDER_STATUS_META = {
  pending: { label: '待支付', variant: 'outline' },
  fulfilled: { label: '已完成', variant: 'default' },
  cancelled: { label: '已取消', variant: 'secondary' },
  refunded: { label: '已退款', variant: 'secondary' },
};

export default function AdminMembershipPage() {
  const ledgerService = clientExtensionRegistry.getService('ledger');
  const defaultCurrencyCode = ledgerService?.DEFAULT_CURRENCY_CODE || FALLBACK_CURRENCY_CODE;
  const formatAmount = ledgerService?.formatCurrencyAmount || fallbackFormatCurrencyAmount;
  const parseAmountInput = ledgerService?.parseCurrencyInput || fallbackParseCurrencyInput;
  const toEditableAmount = ledgerService?.toEditableCurrencyValue || fallbackToEditableCurrencyValue;

  const [activeTab, setActiveTab] = useState('plans');

  // 数据源
  const [plans, setPlans] = useState([]);
  const [loadingPlans, setLoadingPlans] = useState(true);
  const [roles, setRoles] = useState([]);
  const [currencies, setCurrencies] = useState([]);

  // 用户会员列表
  const [members, setMembers] = useState([]);
  const [totalMembers, setTotalMembers] = useState(0);
  const [memberPage, setMemberPage] = useState(1);
  const [memberStatusFilter, setMemberStatusFilter] = useState('all');
  const [loadingMembers, setLoadingMembers] = useState(false);

  // 订单列表
  const [orders, setOrders] = useState([]);
  const [totalOrders, setTotalOrders] = useState(0);
  const [orderPage, setOrderPage] = useState(1);
  const [loadingOrders, setLoadingOrders] = useState(false);

  // 等级表单弹窗
  const [planDialogOpen, setPlanDialogOpen] = useState(false);
  const [planMode, setPlanMode] = useState('create');
  const [editingPlan, setEditingPlan] = useState(null);
  const [savingPlan, setSavingPlan] = useState(false);
  const [planForm, setPlanForm] = useState({
    slug: '',
    name: '',
    description: '',
    tierLevel: 10,
    roleBindMode: 'auto', // 'auto' | 'existing' | 'none'
    roleId: '',
    color: '#f59e0b',
    badgeText: '',
    featuresText: '',
    displayOrder: 0,
    isActive: true,
  });

  // SKU 定价表单弹窗
  const [skuDialogOpen, setSkuDialogOpen] = useState(false);
  const [skuMode, setSkuMode] = useState('create');
  const [skuTargetPlan, setSkuTargetPlan] = useState(null);
  const [editingSku, setEditingSku] = useState(null);
  const [savingSku, setSavingSku] = useState(false);
  const [skuForm, setSkuForm] = useState({
    name: '月卡',
    billingCycle: 'monthly',
    durationDays: '30',
    payMode: 'fiat',
    price: '0',
    currencyCode: defaultCurrencyCode,
    fiatYuan: '',
    originalFiatYuan: '',
    displayOrder: 0,
    isActive: true,
  });

  // 手动授予弹窗
  const [grantDialogOpen, setGrantDialogOpen] = useState(false);
  const [grantUser, setGrantUser] = useState(null);
  const [grantPlanId, setGrantPlanId] = useState('');
  const [grantDays, setGrantDays] = useState('30');
  const [grantLifetime, setGrantLifetime] = useState(false);
  const [grantReason, setGrantReason] = useState('');
  const [granting, setGranting] = useState(false);

  // 退款弹窗
  const [refundTarget, setRefundTarget] = useState(null);
  const [refundReason, setRefundReason] = useState('');
  const [refunding, setRefunding] = useState(false);

  const fetchPlans = useCallback(async () => {
    setLoadingPlans(true);
    try {
      const res = await membershipApi.admin.getPlans();
      setPlans(res.items || []);
    } catch (error) {
      toast.error(error.message || '加载会员等级失败');
    } finally {
      setLoadingPlans(false);
    }
  }, []);

  const fetchBaseOptions = useCallback(async () => {
    try {
      const [roleRes, currRes] = await Promise.all([
        rbacApi.admin.getRoles().catch(() => []),
        ledgerService?.api ? ledgerService.api.getCurrencies().catch(() => []) : Promise.resolve([]),
      ]);
      const roleList = Array.isArray(roleRes) ? roleRes : (roleRes?.items || roleRes?.roles || []);
      setRoles(roleList);
      setCurrencies(Array.isArray(currRes) ? currRes.filter((c) => c.isActive) : []);
    } catch {
      // ignore
    }
  }, [ledgerService]);

  const fetchMembers = useCallback(async (page = memberPage, status = memberStatusFilter) => {
    setLoadingMembers(true);
    try {
      const res = await membershipApi.admin.getMembers({
        page,
        limit: 20,
        ...(status && status !== 'all' ? { status } : {}),
      });
      setMembers(res.items || []);
      setTotalMembers(res.total || 0);
    } catch (error) {
      toast.error(error.message || '加载用户会员失败');
    } finally {
      setLoadingMembers(false);
    }
  }, [memberPage, memberStatusFilter]);

  const fetchOrders = useCallback(async (page = orderPage) => {
    setLoadingOrders(true);
    try {
      const res = await membershipApi.getOrders({ page, limit: 20, scope: 'all' });
      setOrders(res.items || []);
      setTotalOrders(res.total || 0);
    } catch (error) {
      toast.error(error.message || '加载会员订单失败');
    } finally {
      setLoadingOrders(false);
    }
  }, [orderPage]);

  useEffect(() => {
    fetchPlans();
    fetchBaseOptions();
  }, [fetchPlans, fetchBaseOptions]);

  useEffect(() => {
    if (activeTab === 'members') fetchMembers(memberPage, memberStatusFilter);
    if (activeTab === 'orders') fetchOrders(orderPage);
  }, [activeTab, memberPage, memberStatusFilter, orderPage, fetchMembers, fetchOrders]);

  // ---------- Plan 操作 ----------
  const openCreatePlan = () => {
    setPlanMode('create');
    setEditingPlan(null);
    const nextTier = plans.length > 0 ? Math.max(...plans.map((p) => p.tierLevel || 10)) + 10 : 10;
    setPlanForm({
      slug: plans.length === 0 ? 'pro' : plans.length === 1 ? 'vip' : '',
      name: plans.length === 0 ? '高级会员' : plans.length === 1 ? '尊享会员' : '',
      description: '',
      tierLevel: nextTier,
      roleBindMode: 'auto',
      roleId: '',
      color: plans.length === 0 ? '#3b82f6' : '#f59e0b',
      badgeText: plans.length === 1 ? '推荐' : '',
      featuresText: '专属会员身份标识与昵称颜色\n优先体验社区高级功能',
      displayOrder: plans.length * 10,
      isActive: true,
    });
    setPlanDialogOpen(true);
  };

  const openEditPlan = (plan) => {
    setPlanMode('edit');
    setEditingPlan(plan);
    setPlanForm({
      slug: plan.slug,
      name: plan.name,
      description: plan.description || '',
      tierLevel: plan.tierLevel || 10,
      roleBindMode: plan.roleId ? 'existing' : 'none',
      roleId: plan.roleId ? String(plan.roleId) : '',
      color: plan.color || '#f59e0b',
      badgeText: plan.badgeText || '',
      featuresText: Array.isArray(plan.features) ? plan.features.join('\n') : '',
      displayOrder: plan.displayOrder || 0,
      isActive: plan.isActive !== false,
    });
    setPlanDialogOpen(true);
  };

  const handleSavePlan = async () => {
    if (!planForm.name.trim() || (planMode === 'create' && !planForm.slug.trim())) {
      toast.error('请填写等级名称与英文标识');
      return;
    }
    setSavingPlan(true);
    try {
      const features = planForm.featuresText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);

      const base = {
        name: planForm.name.trim(),
        description: planForm.description.trim(),
        tierLevel: Math.max(1, Number(planForm.tierLevel) || 10),
        color: planForm.color.trim() || '#f59e0b',
        badgeText: planForm.badgeText.trim() || null,
        features,
        displayOrder: Number(planForm.displayOrder) || 0,
        isActive: planForm.isActive,
      };

      if (planMode === 'create') {
        await membershipApi.admin.createPlan({
          ...base,
          slug: planForm.slug.trim().toLowerCase(),
          autoCreateRole: planForm.roleBindMode === 'auto',
          roleId: planForm.roleBindMode === 'existing' && planForm.roleId ? Number(planForm.roleId) : null,
        });
        toast.success('会员等级创建成功');
      } else {
        await membershipApi.admin.updatePlan(editingPlan.id, {
          ...base,
          roleId: planForm.roleBindMode === 'existing' && planForm.roleId ? Number(planForm.roleId) : null,
        });
        toast.success('会员等级已更新');
      }
      setPlanDialogOpen(false);
      await fetchPlans();
      fetchBaseOptions();
    } catch (error) {
      toast.error(error.message || '保存失败');
    } finally {
      setSavingPlan(false);
    }
  };

  const handleDeletePlan = async (e, plan) => {
    const confirmed = await confirm(e, {
      title: '确认删除会员等级',
      description: `确定要删除「${plan.name}」吗？已有持有记录或订单的等级无法删除，建议停用。`,
      confirmText: '删除',
      variant: 'destructive',
    });
    if (!confirmed) return;
    try {
      await membershipApi.admin.deletePlan(plan.id);
      toast.success('删除成功');
      fetchPlans();
    } catch (error) {
      toast.error(error.message || '删除失败');
    }
  };

  // ---------- SKU 操作 ----------
  const selectedSkuCurrencyPrecision = useMemo(() => {
    return currencies.find((c) => c.code === skuForm.currencyCode)?.precision ?? 0;
  }, [currencies, skuForm.currencyCode]);

  const openCreateSku = (plan) => {
    setSkuMode('create');
    setSkuTargetPlan(plan);
    setEditingSku(null);
    setSkuForm({
      name: '月卡',
      billingCycle: 'monthly',
      durationDays: '30',
      payMode: ledgerService ? 'both' : 'fiat',
      price: ledgerService ? '300' : '0',
      currencyCode: currencies[0]?.code || defaultCurrencyCode,
      fiatYuan: '19.90',
      originalFiatYuan: '',
      displayOrder: (plan.skus?.length || 0) * 10,
      isActive: true,
    });
    setSkuDialogOpen(true);
  };

  const openEditSku = (plan, sku) => {
    setSkuMode('edit');
    setSkuTargetPlan(plan);
    setEditingSku(sku);
    const currPrecision = currencies.find((c) => c.code === sku.currencyCode)?.precision ?? 0;
    const allowLedger = sku.allowLedgerPay !== false;
    const hasFiat = Number(sku.fiatPriceFen) > 0;
    const payMode = allowLedger && hasFiat ? 'both' : !allowLedger ? 'fiat' : 'ledger';
    setSkuForm({
      name: sku.name,
      billingCycle: sku.billingCycle || 'monthly',
      durationDays: sku.durationDays === null ? '' : String(sku.durationDays),
      payMode,
      price: toEditableAmount(sku.price, currPrecision),
      currencyCode: sku.currencyCode || defaultCurrencyCode,
      fiatYuan: hasFiat ? toEditableAmount(sku.fiatPriceFen, 2) : '',
      originalFiatYuan:
        Number(sku.originalFiatPriceFen) > 0
          ? toEditableAmount(sku.originalFiatPriceFen, 2)
          : '',
      displayOrder: sku.displayOrder || 0,
      isActive: sku.isActive !== false,
    });
    setSkuDialogOpen(true);
  };

  const handleSaveSku = async () => {
    if (!skuForm.name.trim()) {
      toast.error('请填写周期名称');
      return;
    }
    const allowLedgerPay = skuForm.payMode === 'ledger' || skuForm.payMode === 'both';
    const showFiat = skuForm.payMode === 'fiat' || skuForm.payMode === 'both';
    const fiatPriceFen =
      showFiat && skuForm.fiatYuan !== '' ? parseAmountInput(skuForm.fiatYuan, 2) : null;
    if (showFiat && (!fiatPriceFen || fiatPriceFen <= 0)) {
      toast.error('请填写大于 0 的人民币售价');
      return;
    }
    const originalFiatPriceFen =
      showFiat && skuForm.originalFiatYuan !== ''
        ? parseAmountInput(skuForm.originalFiatYuan, 2)
        : null;

    const payload = {
      name: skuForm.name.trim(),
      billingCycle: skuForm.billingCycle,
      durationDays:
        skuForm.billingCycle === 'lifetime' || skuForm.durationDays === ''
          ? null
          : Math.max(1, Number(skuForm.durationDays) || 30),
      allowLedgerPay,
      price: allowLedgerPay
        ? Math.max(0, parseAmountInput(skuForm.price, selectedSkuCurrencyPrecision))
        : 0,
      currencyCode: skuForm.currencyCode,
      fiatPriceFen: fiatPriceFen && fiatPriceFen > 0 ? fiatPriceFen : null,
      originalFiatPriceFen:
        originalFiatPriceFen && originalFiatPriceFen > 0 ? originalFiatPriceFen : null,
      displayOrder: Number(skuForm.displayOrder) || 0,
      isActive: skuForm.isActive,
    };

    setSavingSku(true);
    try {
      if (skuMode === 'create') {
        await membershipApi.admin.createSku(skuTargetPlan.id, payload);
        toast.success('周期定价添加成功');
      } else {
        await membershipApi.admin.updateSku(editingSku.id, payload);
        toast.success('周期定价已更新');
      }
      setSkuDialogOpen(false);
      fetchPlans();
    } catch (error) {
      toast.error(error.message || '保存失败');
    } finally {
      setSavingSku(false);
    }
  };

  const handleDeleteSku = async (e, sku) => {
    const confirmed = await confirm(e, {
      title: '确认删除周期定价',
      description: `确定要删除「${sku.name}」吗？不影响已开通用户的历史订单。`,
      confirmText: '删除',
      variant: 'destructive',
    });
    if (!confirmed) return;
    try {
      await membershipApi.admin.deleteSku(sku.id);
      toast.success('删除成功');
      fetchPlans();
    } catch (error) {
      toast.error(error.message || '删除失败');
    }
  };

  // ---------- 手动授予与撤销 ----------
  const searchUsers = async (query) => {
    const res = await searchApi.search(query, 'users', 1, 5);
    return res?.items || [];
  };

  const handleGrant = async () => {
    if (!grantUser || !grantPlanId) {
      toast.error('请选择目标用户与会员等级');
      return;
    }
    setGranting(true);
    try {
      await membershipApi.admin.grant({
        userId: grantUser.id,
        planId: Number(grantPlanId),
        durationDays: grantLifetime ? null : Math.max(1, Number(grantDays) || 30),
        reason: grantReason.trim(),
      });
      toast.success('会员授予成功');
      setGrantDialogOpen(false);
      setGrantUser(null);
      setGrantReason('');
      fetchMembers(1, memberStatusFilter);
      setMemberPage(1);
    } catch (error) {
      toast.error(error.message || '授予失败');
    } finally {
      setGranting(false);
    }
  };

  const handleRevoke = async (e, row) => {
    const confirmed = await confirm(e, {
      title: '确认撤销会员',
      description: `撤销后将立即收回「${row.userName || row.username}」的「${row.planName}」权益并同步 RBAC 角色（如队列中有低阶会员将自动恢复）。`,
      confirmText: '确认撤销',
      variant: 'destructive',
    });
    if (!confirmed) return;
    try {
      await membershipApi.admin.revokeMember(row.id, '管理员手动撤销');
      toast.success('已撤销');
      fetchMembers(memberPage, memberStatusFilter);
    } catch (error) {
      toast.error(error.message || '撤销失败');
    }
  };

  const handleRefund = async () => {
    if (!refundTarget) return;
    setRefunding(true);
    try {
      await membershipApi.admin.refundOrder(
        refundTarget.orderNo,
        refundReason.trim() || '管理员会员退款'
      );
      toast.success('退款成功，已扣减对应时长并冲正账本流水');
      setRefundTarget(null);
      setRefundReason('');
      fetchOrders(orderPage);
    } catch (error) {
      toast.error(error.message || '退款失败');
    } finally {
      setRefunding(false);
    }
  };

  const memberColumns = [
    {
      key: 'username',
      label: '用户',
      render: (val, row) => (
        <div className="flex items-center gap-2">
          <UserAvatar url={row.userAvatar} name={row.userName || val} size="xs" />
          <div className="text-xs">
            <div className="font-medium">{row.userName || val || `#${row.userId}`}</div>
            <div className="text-muted-foreground">@{val}</div>
          </div>
        </div>
      ),
    },
    {
      key: 'planName',
      label: '会员等级',
      render: (val, row) => (
        <Badge
          style={{
            backgroundColor: row.planColor || undefined,
            color: row.planColor ? '#fff' : undefined,
          }}
        >
          {val}
        </Badge>
      ),
    },
    {
      key: 'status',
      label: '状态',
      render: (v) => {
        const meta = MEMBER_STATUS_META[v] || { label: v, variant: 'outline' };
        return <Badge variant={meta.variant}>{meta.label}</Badge>;
      },
    },
    {
      key: 'expiresAt',
      label: '有效期 / 剩余',
      render: (val, row) => {
        if (row.status === 'paused' || row.status === 'queued') {
          const days =
            row.remainingSeconds === null
              ? '终身'
              : `剩余 ${Math.max(1, Math.ceil(Number(row.remainingSeconds) / 86400))} 天`;
          return <span className="text-xs text-muted-foreground">{days}</span>;
        }
        if (val === null) return <span className="text-xs font-medium">终身有效</span>;
        return <Time date={val} />;
      },
    },
    {
      key: 'source',
      label: '来源',
      render: (v) => (
        <span className="text-xs text-muted-foreground">
          {v === 'admin_grant' ? '后台授予' : '自主开通'}
        </span>
      ),
    },
    {
      key: 'actions',
      label: '操作',
      align: 'right',
      render: (_, row) =>
        ['active', 'paused', 'queued'].includes(row.status) ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs text-destructive hover:text-destructive gap-1"
            onClick={(e) => handleRevoke(e, row)}
          >
            <Ban className="h-3.5 w-3.5" />
            撤销
          </Button>
        ) : null,
    },
  ];

  const orderColumns = [
    {
      key: 'orderNo',
      label: '订单号',
      render: (v, row) => (
        <div className="space-y-0.5">
          <div className="font-mono text-xs">{v}</div>
          {row.paymentOrderNo && (
            <div className="font-mono text-[11px] text-muted-foreground">
              支付单: {row.paymentOrderNo}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'username',
      label: '用户',
      render: (val, row) => (
        <span className="text-xs">{row.userName || val || `#${row.userId || '-'}`}</span>
      ),
    },
    {
      key: 'planSnapshot',
      label: '会员套餐',
      render: (snap) => (
        <span className="text-sm font-medium">
          {snap?.planName} · {snap?.skuName}
        </span>
      ),
    },
    {
      key: 'settledAmount',
      label: '实付金额',
      render: (val, row) => {
        if (row.paymentChannel === 'admin_grant') {
          return <span className="text-xs text-muted-foreground">后台授予</span>;
        }
        if (row.settledCurrency === 'CNY') {
          return <span className="text-sm font-medium tabular-nums">¥{(Number(val) / 100).toFixed(2)}</span>;
        }
        const curr = currencies.find((c) => c.code === row.settledCurrency);
        return (
          <span className="text-sm font-medium tabular-nums">
            {formatAmount(val, curr?.precision ?? 0)} {curr?.name || row.settledCurrency}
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
        if (row.status !== 'fulfilled' || row.paymentChannel === 'admin_grant') return null;
        if (row.paymentChannel === 'external_payment') {
          return (
            <Link href="/dashboard/payment">
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs">
                去支付退款
              </Button>
            </Link>
          );
        }
        return (
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs gap-1"
            onClick={() => {
              setRefundTarget(row);
              setRefundReason('');
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            退款
          </Button>
        );
      },
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="会员管理"
        description="配置多等级会员计划（如高级会员 / 尊享会员）、周期定价，自动联动 RBAC 临时角色"
        actions={
          activeTab === 'plans' ? (
            <Button onClick={openCreatePlan}>
              <Plus className="h-4 w-4 mr-1" />
              新建会员等级
            </Button>
          ) : activeTab === 'members' ? (
            <Button
              onClick={() => {
                setGrantUser(null);
                setGrantPlanId(plans[0]?.id ? String(plans[0].id) : '');
                setGrantDays('30');
                setGrantLifetime(false);
                setGrantReason('');
                setGrantDialogOpen(true);
              }}
              disabled={plans.length === 0}
            >
              <UserPlus className="h-4 w-4 mr-1" />
              手动授予会员
            </Button>
          ) : null
        }
      />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="plans" className="gap-1.5">
            <Crown className="h-4 w-4" />
            等级与定价
          </TabsTrigger>
          <TabsTrigger value="members" className="gap-1.5">
            <Users className="h-4 w-4" />
            用户会员
          </TabsTrigger>
          <TabsTrigger value="orders" className="gap-1.5">
            <ReceiptText className="h-4 w-4" />
            会员订单
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: 等级与定价 */}
        <TabsContent value="plans" className="mt-4 space-y-4">
          {loadingPlans ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {[1, 2].map((i) => (
                <div key={i} className="h-56 rounded-xl bg-muted/20 animate-pulse border border-border" />
              ))}
            </div>
          ) : plans.length === 0 ? (
            <Card className="shadow-none">
              <CardContent className="text-center py-12 space-y-3">
                <Crown className="h-10 w-10 mx-auto text-muted-foreground/40" />
                <div className="text-sm text-muted-foreground">
                  尚未配置任何会员等级，点击下方按钮快速创建「高级会员 / 尊享会员」
                </div>
                <Button onClick={openCreatePlan}>
                  <Plus className="h-4 w-4 mr-1" />
                  新建会员等级
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {plans.map((plan) => (
                <Card key={plan.id} className="shadow-none border-border/70">
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-1">
                        <CardTitle className="text-base flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: plan.color || '#f59e0b' }}
                          />
                          {plan.name}
                          <span className="font-mono text-xs font-normal text-muted-foreground">
                            ({plan.slug})
                          </span>
                          <Badge variant={plan.isActive ? 'default' : 'secondary'} className="text-[11px]">
                            {plan.isActive ? '启用' : '停用'}
                          </Badge>
                        </CardTitle>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          <span>权重 Lv.{plan.tierLevel}</span>
                          {plan.roleName ? (
                            <span className="inline-flex items-center gap-1 text-foreground">
                              <Shield className="h-3 w-3 text-primary" />
                              绑定角色：{plan.roleName}
                            </span>
                          ) : (
                            <span>未绑定 RBAC 角色</span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => openEditPlan(plan)}>
                          <Edit className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-destructive hover:text-destructive"
                          onClick={(e) => handleDeletePlan(e, plan)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-muted-foreground">
                        周期定价（{plan.skus?.length || 0}）
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => openCreateSku(plan)}
                      >
                        <Plus className="h-3.5 w-3.5 mr-1" />
                        添加周期
                      </Button>
                    </div>

                    {plan.skus?.length > 0 ? (
                      <div className="divide-y divide-border rounded-lg border border-border">
                        {plan.skus.map((sku) => {
                          const curr = currencies.find((c) => c.code === sku.currencyCode);
                          return (
                            <div
                              key={sku.id}
                              className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                            >
                              <div className="space-y-0.5">
                                <div className="font-medium flex items-center gap-1.5">
                                  {sku.name}
                                  <span className="text-muted-foreground font-normal">
                                    ({sku.durationDays === null ? '终身' : `${sku.durationDays}天`})
                                  </span>
                                  {!sku.isActive && (
                                    <Badge variant="secondary" className="text-[10px] py-0">
                                      下架
                                    </Badge>
                                  )}
                                </div>
                                <div className="text-muted-foreground tabular-nums flex items-center gap-2">
                                  {sku.allowLedgerPay && (
                                    <span>
                                      {formatAmount(sku.price, curr?.precision ?? 0)}{' '}
                                      {curr?.name || sku.currencyCode}
                                    </span>
                                  )}
                                  {Number(sku.fiatPriceFen) > 0 && (
                                    <span className="text-emerald-600 font-medium">
                                      ¥{(Number(sku.fiatPriceFen) / 100).toFixed(2)}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-1">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-6 px-1.5"
                                  onClick={() => openEditSku(plan, sku)}
                                >
                                  <Edit className="h-3 w-3" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-6 px-1.5 text-destructive hover:text-destructive"
                                  onClick={(e) => handleDeleteSku(e, sku)}
                                >
                                  <Trash2 className="h-3 w-3" />
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="text-xs text-muted-foreground text-center py-4 rounded-lg border border-dashed border-border">
                        暂无周期定价，请点击「添加周期」配置月卡/年卡/终身价格
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* Tab 2: 用户会员列表 */}
        <TabsContent value="members" className="mt-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <Select
              value={memberStatusFilter}
              onValueChange={(v) => {
                setMemberStatusFilter(v);
                setMemberPage(1);
              }}
            >
              <SelectTrigger className="w-36">
                <SelectValue placeholder="会员状态" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部状态</SelectItem>
                <SelectItem value="active">生效中</SelectItem>
                <SelectItem value="paused">已挂起</SelectItem>
                <SelectItem value="queued">排队中</SelectItem>
                <SelectItem value="expired">已到期</SelectItem>
                <SelectItem value="revoked">已撤销</SelectItem>
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="sm"
              onClick={() => fetchMembers(memberPage, memberStatusFilter)}
            >
              <RefreshCw className="h-3.5 w-3.5 mr-1" />
              刷新
            </Button>
          </div>

          <DataTable
            columns={memberColumns}
            data={members}
            loading={loadingMembers}
            pagination={{
              page: memberPage,
              limit: 20,
              total: totalMembers,
              onPageChange: setMemberPage,
            }}
            emptyMessage="暂无用户会员记录"
          />
        </TabsContent>

        {/* Tab 3: 会员订单 */}
        <TabsContent value="orders" className="mt-4 space-y-4">
          <div className="flex justify-end">
            <Button variant="outline" size="sm" onClick={() => fetchOrders(orderPage)}>
              <RefreshCw className="h-3.5 w-3.5 mr-1" />
              刷新
            </Button>
          </div>
          <DataTable
            columns={orderColumns}
            data={orders}
            loading={loadingOrders}
            pagination={{
              page: orderPage,
              limit: 20,
              total: totalOrders,
              onPageChange: setOrderPage,
            }}
            emptyMessage="暂无会员订单记录"
          />
        </TabsContent>
      </Tabs>

      {/* 弹窗 1：新建/编辑会员等级 */}
      <FormDialog
        open={planDialogOpen}
        onOpenChange={setPlanDialogOpen}
        maxWidth="sm:max-w-lg"
        title={planMode === 'create' ? '新建会员等级' : '编辑会员等级'}
        description="等级权重越高优先级越高（例如：高级会员=10，尊享会员=20）"
        submitText={planMode === 'create' ? '创建等级' : '保存修改'}
        loading={savingPlan}
        onSubmit={handleSavePlan}
      >
        <div className="space-y-4 py-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="planName">等级名称 *</Label>
              <Input
                id="planName"
                value={planForm.name}
                onChange={(e) => setPlanForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="例如：高级会员 / 尊享会员"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="planSlug">英文标识（slug）*</Label>
              <Input
                id="planSlug"
                value={planForm.slug}
                disabled={planMode === 'edit'}
                onChange={(e) => setPlanForm((p) => ({ ...p, slug: e.target.value }))}
                placeholder="例如：pro / vip"
                className="font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="planTier">等级权重</Label>
              <Input
                id="planTier"
                type="number"
                min="1"
                value={planForm.tierLevel}
                onChange={(e) => setPlanForm((p) => ({ ...p, tierLevel: e.target.value }))}
                className="tabular-nums"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="planColor">主题色</Label>
              <Input
                id="planColor"
                type="color"
                value={planForm.color || '#f59e0b'}
                onChange={(e) => setPlanForm((p) => ({ ...p, color: e.target.value }))}
                className="h-10 p-1"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="planBadgeText">推荐角标</Label>
              <Input
                id="planBadgeText"
                value={planForm.badgeText}
                onChange={(e) => setPlanForm((p) => ({ ...p, badgeText: e.target.value }))}
                placeholder="选填，如 推荐"
              />
            </div>
          </div>

          {/* RBAC 角色绑定（支持自动创建同名角色或选择已有角色） */}
          <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
            <Label className="text-xs font-medium">RBAC 角色权限联动</Label>
            <div className="flex flex-wrap gap-1.5">
              {planMode === 'create' && (
                <Button
                  type="button"
                  size="sm"
                  variant={planForm.roleBindMode === 'auto' ? 'default' : 'outline'}
                  className="h-7 text-xs"
                  onClick={() => setPlanForm((p) => ({ ...p, roleBindMode: 'auto' }))}
                >
                  自动创建同名角色
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant={planForm.roleBindMode === 'existing' ? 'default' : 'outline'}
                className="h-7 text-xs"
                onClick={() => setPlanForm((p) => ({ ...p, roleBindMode: 'existing' }))}
              >
                关联已有角色
              </Button>
              <Button
                type="button"
                size="sm"
                variant={planForm.roleBindMode === 'none' ? 'default' : 'outline'}
                className="h-7 text-xs"
                onClick={() => setPlanForm((p) => ({ ...p, roleBindMode: 'none', roleId: '' }))}
              >
                暂不绑定
              </Button>
            </div>

            {planForm.roleBindMode === 'auto' && planMode === 'create' && (
              <p className="text-[11px] text-muted-foreground">
                保存时将自动在 RBAC 中创建同名角色并绑定，后续可前往「角色权限」为其配置免限速或板块权限。
              </p>
            )}

            {planForm.roleBindMode === 'existing' && (
              <Select
                value={planForm.roleId || undefined}
                onValueChange={(v) => setPlanForm((p) => ({ ...p, roleId: v }))}
              >
                <SelectTrigger className="w-full bg-background h-9">
                  <SelectValue placeholder="选择一个 RBAC 角色..." />
                </SelectTrigger>
                <SelectContent>
                  {roles
                    .filter((r) => !r.isSystem && !r.isDefault)
                    .map((r) => (
                      <SelectItem key={r.id} value={String(r.id)}>
                        {r.name} ({r.slug})
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="planDesc">一句话介绍</Label>
            <Input
              id="planDesc"
              value={planForm.description}
              onChange={(e) => setPlanForm((p) => ({ ...p, description: e.target.value }))}
              placeholder="展示在会员卡片标题下方（选填）"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="planFeatures">权益卖点清单（每行一条）</Label>
            <Textarea
              id="planFeatures"
              value={planForm.featuresText}
              onChange={(e) => setPlanForm((p) => ({ ...p, featuresText: e.target.value }))}
              placeholder={'专属会员头衔与昵称颜色\n免除发帖频率限制\n专属高级板块访问权'}
              rows={4}
              className="resize-none text-sm"
            />
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2">
            <Label htmlFor="planActive" className="text-sm font-medium cursor-pointer">
              启用并在会员中心展示
            </Label>
            <Switch
              id="planActive"
              checked={planForm.isActive}
              onCheckedChange={(checked) => setPlanForm((p) => ({ ...p, isActive: checked }))}
            />
          </div>
        </div>
      </FormDialog>

      {/* 弹窗 2：新建/编辑周期定价 SKU */}
      <FormDialog
        open={skuDialogOpen}
        onOpenChange={setSkuDialogOpen}
        maxWidth="sm:max-w-lg"
        title={`${skuMode === 'create' ? '添加周期定价' : '编辑周期定价'} · ${skuTargetPlan?.name || ''}`}
        submitText={skuMode === 'create' ? '添加周期' : '保存修改'}
        loading={savingSku}
        onSubmit={handleSaveSku}
      >
        <div className="space-y-4 py-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>周期预设</Label>
              <Select
                value={skuForm.billingCycle}
                onValueChange={(val) => {
                  const preset = BILLING_CYCLE_PRESETS.find((b) => b.value === val);
                  setSkuForm((p) => ({
                    ...p,
                    billingCycle: val,
                    ...(skuMode === 'create' && preset ? { name: preset.defaultName } : {}),
                    durationDays:
                      preset?.defaultDays === null ? '' : String(preset?.defaultDays || p.durationDays || 30),
                  }));
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {BILLING_CYCLE_PRESETS.map((b) => (
                    <SelectItem key={b.value} value={b.value}>
                      {b.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>展示名称 *</Label>
              <Input
                value={skuForm.name}
                onChange={(e) => setSkuForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="例如：月卡 / 连续年卡"
              />
            </div>
          </div>

          {skuForm.billingCycle !== 'lifetime' && (
            <div className="space-y-1.5">
              <Label>有效天数</Label>
              <Input
                type="number"
                min="1"
                value={skuForm.durationDays}
                onChange={(e) => setSkuForm((p) => ({ ...p, durationDays: e.target.value }))}
                className="tabular-nums"
              />
            </div>
          )}

          {/* 支付方式三选一 */}
          <div className="space-y-3 rounded-lg border border-border p-3">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-xs font-medium">定价方式</Label>
              <div className="inline-flex rounded-md border border-border bg-muted/40 p-0.5">
                {PAY_MODES.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    onClick={() => setSkuForm((p) => ({ ...p, payMode: m.value }))}
                    className={cn(
                      'px-2.5 py-1 text-xs font-medium rounded-sm transition-colors cursor-pointer',
                      skuForm.payMode === m.value
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {(skuForm.payMode === 'ledger' || skuForm.payMode === 'both') && (
                <>
                  <div className="space-y-1">
                    <Label className="text-xs">站内价格</Label>
                    <Input
                      type="number"
                      min="0"
                      value={skuForm.price}
                      onChange={(e) => setSkuForm((p) => ({ ...p, price: e.target.value }))}
                      className="tabular-nums"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">货币</Label>
                    <Select
                      value={skuForm.currencyCode}
                      onValueChange={(v) => setSkuForm((p) => ({ ...p, currencyCode: v }))}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {currencies.map((c) => (
                          <SelectItem key={c.code} value={c.code}>
                            {c.symbol} {c.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </>
              )}

              {(skuForm.payMode === 'fiat' || skuForm.payMode === 'both') && (
                <>
                  <div className="space-y-1">
                    <Label className="text-xs">人民币售价（元）*</Label>
                    <Input
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={skuForm.fiatYuan}
                      onChange={(e) => setSkuForm((p) => ({ ...p, fiatYuan: e.target.value }))}
                      placeholder="例如 19.90"
                      className="tabular-nums"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">划线原价（元，选填）</Label>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={skuForm.originalFiatYuan}
                      onChange={(e) => setSkuForm((p) => ({ ...p, originalFiatYuan: e.target.value }))}
                      placeholder="选填"
                      className="tabular-nums"
                    />
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2">
            <Label htmlFor="skuActive" className="text-sm font-medium cursor-pointer">
              上架此周期
            </Label>
            <Switch
              id="skuActive"
              checked={skuForm.isActive}
              onCheckedChange={(checked) => setSkuForm((p) => ({ ...p, isActive: checked }))}
            />
          </div>
        </div>
      </FormDialog>

      {/* 弹窗 3：手动授予会员 */}
      <FormDialog
        open={grantDialogOpen}
        onOpenChange={setGrantDialogOpen}
        title="手动授予用户会员"
        description="支持按天数或终身授予，遵循高阶优先与低阶顺延队列规则"
        submitText="确认授予"
        loading={granting}
        disabled={!grantUser || !grantPlanId}
        onSubmit={handleGrant}
      >
        <div className="space-y-4 py-1">
          <SearchSelect
            value={grantUser}
            onChange={setGrantUser}
            searchFn={searchUsers}
            transformData={(u) => ({
              id: u.id,
              label: u.name || u.username,
              description: u.username,
              avatar: u.avatar,
            })}
            renderItem={(u, t, onSelect, highlighted) => (
              <div
                key={t.id}
                className={cn(
                  'flex items-center gap-3 p-2.5 cursor-pointer',
                  highlighted ? 'bg-accent' : 'hover:bg-muted'
                )}
                onClick={onSelect}
              >
                <UserAvatar url={t.avatar} name={t.label} size="sm" />
                <div>
                  <div className="text-sm font-medium">{t.label}</div>
                  <div className="text-xs text-muted-foreground">@{t.description}</div>
                </div>
              </div>
            )}
            renderSelected={(u, t, onClear) => (
              <div className="flex items-center justify-between p-2.5 border rounded-lg bg-card">
                <div className="flex items-center gap-2.5">
                  <UserAvatar url={t.avatar} name={t.label} size="sm" />
                  <div className="text-sm font-medium">{t.label}</div>
                </div>
                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onClear}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
            )}
            label="目标用户 *"
            placeholder="输入用户名搜索..."
            autoSearch={true}
            debounceMs={400}
            emptyText="未找到用户"
          />

          <div className="space-y-1.5">
            <Label>会员等级 *</Label>
            <Select value={grantPlanId} onValueChange={setGrantPlanId}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="选择会员等级" />
              </SelectTrigger>
              <SelectContent>
                {plans.map((p) => (
                  <SelectItem key={p.id} value={String(p.id)}>
                    {p.name} (Lv.{p.tierLevel})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2">
            <Label htmlFor="grantLifetime" className="text-xs font-medium cursor-pointer">
              授予终身有效
            </Label>
            <Switch
              id="grantLifetime"
              checked={grantLifetime}
              onCheckedChange={setGrantLifetime}
            />
          </div>

          {!grantLifetime && (
            <div className="space-y-1.5">
              <Label>授予天数</Label>
              <Input
                type="number"
                min="1"
                value={grantDays}
                onChange={(e) => setGrantDays(e.target.value)}
                className="tabular-nums"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <Label>备注原因（选填）</Label>
            <Input
              value={grantReason}
              onChange={(e) => setGrantReason(e.target.value)}
              placeholder="例如：社区活动奖励 / 核心贡献者赠送"
            />
          </div>
        </div>
      </FormDialog>

      {/* 弹窗 4：退款确认 */}
      <FormDialog
        open={!!refundTarget}
        onOpenChange={(open) => !open && setRefundTarget(null)}
        title="会员订单退款"
        description={
          refundTarget
            ? `确认对订单 ${refundTarget.orderNo} 执行退款吗？将扣减该订单授予的时长、同步 RBAC 角色并冲正账本扣款流水。`
            : ''
        }
        submitText="确认退款"
        loading={refunding}
        onSubmit={handleRefund}
      >
        <div className="space-y-2 py-2">
          <Label>退款原因</Label>
          <Input
            value={refundReason}
            onChange={(e) => setRefundReason(e.target.value)}
            placeholder="例如：用户申请退回"
          />
        </div>
      </FormDialog>
    </div>
  );
}
