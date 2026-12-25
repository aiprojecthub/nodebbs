'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import { RefreshCw, RotateCcw, Search, Settings2, ReceiptText } from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/common/PageHeader';
import Link from '@/components/common/Link';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { DataTable } from '@/components/common/DataTable';
import { FormDialog } from '@/components/common/FormDialog';
import Time from '@/components/common/Time';
import { extensionRegistry } from '@/extensions';
import { paymentApi } from '@/extensions/payment/api';
import {
  PAYMENT_ORDER_STATUS_META,
  PAYMENT_PROVIDER_LABELS,
  formatFen,
  parseYuanToFen,
} from '@/extensions/payment/utils/constants';

const SCENE_OPTIONS = {
  alipay: [
    { value: 'alipay_qr', label: '当面付扫码 (PC 推荐)' },
    { value: 'alipay_page', label: '电脑网站支付 (跳转)' },
    { value: 'alipay_wap', label: '手机网站 H5 支付' },
  ],
  wechat: [
    { value: 'wechat_native', label: 'Native 扫码支付 (PC 推荐)' },
    { value: 'wechat_h5', label: 'H5 手机浏览器支付' },
  ],
};

export default function AdminPaymentPage() {
  const searchParams = useSearchParams();
  const tabParam = searchParams.get('tab');
  const bizTypeParam = searchParams.get('bizType') || 'all';
  const keywordParam = searchParams.get('keyword') || '';

  const paymentBizTypes = useMemo(
    () => extensionRegistry.getContributions('payment.bizTypes'),
    []
  );

  const [activeTab, setActiveTab] = useState(() =>
    tabParam === 'orders' || tabParam === 'providers' ? tabParam : 'providers'
  );

  // 渠道配置状态
  const [providers, setProviders] = useState([]);
  const [loadingProviders, setLoadingProviders] = useState(true);
  const [editingProvider, setEditingProvider] = useState(null);
  const [providerForm, setProviderForm] = useState({});
  const [savingProvider, setSavingProvider] = useState(false);

  // 订单与退款状态
  const [orders, setOrders] = useState([]);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [ordersPage, setOrdersPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('all');
  const [bizTypeFilter, setBizTypeFilter] = useState(bizTypeParam);
  const [orderKeywordInput, setOrderKeywordInput] = useState(keywordParam);
  const [orderKeyword, setOrderKeyword] = useState(keywordParam);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [refundOrder, setRefundOrder] = useState(null);
  const [refundAmountYuan, setRefundAmountYuan] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refunding, setRefunding] = useState(false);

  useEffect(() => {
    if (tabParam === 'orders' || tabParam === 'providers') {
      setActiveTab(tabParam);
    }
    setBizTypeFilter(bizTypeParam);
    setOrderKeywordInput(keywordParam);
    setOrderKeyword(keywordParam);
    if (keywordParam || bizTypeParam !== 'all') {
      setStatusFilter('all');
    }
    setOrdersPage(1);
  }, [tabParam, bizTypeParam, keywordParam]);

  const fetchProviders = useCallback(async () => {
    setLoadingProviders(true);
    try {
      const data = await paymentApi.admin.getProviders();
      setProviders(data || []);
    } catch (error) {
      toast.error(error.message || '获取支付渠道失败');
    } finally {
      setLoadingProviders(false);
    }
  }, []);

  const fetchOrders = useCallback(
    async (page = 1, status = statusFilter, bizType = bizTypeFilter, keyword = orderKeyword) => {
      setLoadingOrders(true);
      try {
        const res = await paymentApi.admin.getOrders({
          page,
          limit: 20,
          ...(status && status !== 'all' ? { status } : {}),
          ...(bizType && bizType !== 'all' ? { bizType } : {}),
          ...(keyword ? { keyword } : {}),
        });
        setOrders(res.items || []);
        setOrdersTotal(res.total || 0);
      } catch (error) {
        toast.error(error.message || '获取支付订单失败');
      } finally {
        setLoadingOrders(false);
      }
    },
    [statusFilter, bizTypeFilter, orderKeyword]
  );

  useEffect(() => {
    fetchProviders();
  }, [fetchProviders]);

  useEffect(() => {
    if (activeTab === 'orders') {
      fetchOrders(ordersPage, statusFilter, bizTypeFilter, orderKeyword);
    }
  }, [activeTab, ordersPage, statusFilter, bizTypeFilter, orderKeyword, fetchOrders]);

  // 打开渠道配置弹窗
  const openProviderEdit = (p) => {
    setEditingProvider(p);
    setProviderForm({
      displayName: p.displayName,
      isEnabled: p.isEnabled,
      isSandbox: p.isSandbox,
      supportedScenes: p.supportedScenes || [],
      notifyBaseUrl: p.publicConfig?.notifyBaseUrl || '',
      appId: p.configSummary?.appId || '',
      mchId: p.configSummary?.mchId || '',
      mchSerialNo: p.configSummary?.mchSerialNo || '',
      publicKeyId: p.configSummary?.publicKeyId || '',
      // 敏感字段默认留空，留空则后端保留原密文
      privateKey: '',
      alipayPublicKey: '',
      apiV3Key: '',
      wechatPublicKey: '',
    });
  };

  const handleSaveProvider = async () => {
    if (!editingProvider) return;
    setSavingProvider(true);
    try {
      const config =
        editingProvider.provider === 'alipay'
          ? {
              appId: providerForm.appId,
              privateKey: providerForm.privateKey,
              alipayPublicKey: providerForm.alipayPublicKey,
            }
          : {
              appId: providerForm.appId,
              mchId: providerForm.mchId,
              mchSerialNo: providerForm.mchSerialNo,
              publicKeyId: providerForm.publicKeyId,
              privateKey: providerForm.privateKey,
              apiV3Key: providerForm.apiV3Key,
              wechatPublicKey: providerForm.wechatPublicKey,
            };

      await paymentApi.admin.updateProvider(editingProvider.provider, {
        displayName: providerForm.displayName,
        isEnabled: providerForm.isEnabled,
        isSandbox: providerForm.isSandbox,
        supportedScenes: providerForm.supportedScenes,
        publicConfig: {
          notifyBaseUrl: providerForm.notifyBaseUrl?.trim() || '',
        },
        config,
      });
      toast.success('渠道配置已保存');
      setEditingProvider(null);
      fetchProviders();
    } catch (error) {
      toast.error(error.message || '保存渠道配置失败');
    } finally {
      setSavingProvider(false);
    }
  };

  const toggleScene = (sceneVal, checked) => {
    setProviderForm((prev) => {
      const next = new Set(prev.supportedScenes || []);
      if (checked) next.add(sceneVal);
      else next.delete(sceneVal);
      return { ...prev, supportedScenes: Array.from(next) };
    });
  };

  // 手动同步查单
  const handleSyncOrder = async (orderNo) => {
    try {
      const res = await paymentApi.admin.syncOrder(orderNo);
      toast.success(`同步完成，当前状态：${PAYMENT_ORDER_STATUS_META[res.order?.status]?.label || res.order?.status}`);
      fetchOrders(ordersPage, statusFilter, bizTypeFilter, orderKeyword);
    } catch (error) {
      toast.error(error.message || '同步失败');
    }
  };

  // 同步在途异步退款单状态
  const handleSyncRefund = async (refundNo) => {
    try {
      const res = await paymentApi.admin.syncRefund(refundNo);
      const status = res?.refund?.status;
      if (status === 'succeeded') {
        toast.success('退款已确认到账并完成业务回退');
      } else if (status === 'failed') {
        toast.error('渠道返回该笔退款失败，可重新发起退款');
      } else {
        toast.info('渠道侧仍在处理退款中，请稍后再试');
      }
      fetchOrders(ordersPage, statusFilter, bizTypeFilter, orderKeyword);
    } catch (error) {
      toast.error(error.message || '同步退款状态失败');
    }
  };

  // 发起原路退款
  const openRefundDialog = (order) => {
    const remainingFen = Number(order.amount) - Number(order.refundedAmount || 0);
    setRefundOrder(order);
    setRefundAmountYuan(formatFen(remainingFen));
    setRefundReason('');
  };

  const handleConfirmRefund = async () => {
    if (!refundOrder) return;
    const amountFen = parseYuanToFen(refundAmountYuan);
    if (amountFen === null || amountFen <= 0) {
      toast.error('请输入有效的退款金额（最多保留两位小数）');
      return;
    }
    setRefunding(true);
    try {
      await paymentApi.admin.refundOrder(refundOrder.orderNo, {
        amount: amountFen,
        reason: refundReason.trim() || '管理员后台退款',
      });
      toast.success('退款请求已处理');
      setRefundOrder(null);
      fetchOrders(ordersPage, statusFilter, bizTypeFilter, orderKeyword);
    } catch (error) {
      toast.error(error.message || '退款失败');
    } finally {
      setRefunding(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="支付管理"
        description="配置支付宝与微信支付渠道，统一管理外部收单、同步查单与原路退款"
      />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="providers" className="gap-1.5">
            <Settings2 className="h-4 w-4" />
            支付渠道
          </TabsTrigger>
          <TabsTrigger value="orders" className="gap-1.5">
            <ReceiptText className="h-4 w-4" />
            支付订单
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: 渠道配置 */}
        <TabsContent value="providers" className="mt-4">
          <div className="grid gap-4 md:grid-cols-2">
            {providers.map((p) => (
              <Card key={p.provider} className="shadow-none">
                <CardHeader className="flex flex-row items-start justify-between space-y-0">
                  <div>
                    <CardTitle className="text-base flex items-center gap-2">
                      {p.displayName}
                      <Badge variant={p.isEnabled ? 'default' : 'secondary'}>
                        {p.isEnabled ? '已启用' : '未启用'}
                      </Badge>
                      {p.isSandbox && <Badge variant="outline">沙箱模式</Badge>}
                    </CardTitle>
                    <CardDescription className="mt-1 font-mono text-xs">
                      Webhook: /api/payment/webhooks/{p.provider}
                    </CardDescription>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => openProviderEdit(p)}>
                    配置
                  </Button>
                </CardHeader>
                <CardContent className="text-sm space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">AppID</span>
                    <span className="font-mono">{p.configSummary?.appIdMasked || '未配置'}</span>
                  </div>
                  {p.provider === 'wechat' && (
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">商户号 (MchID)</span>
                      <span className="font-mono">{p.configSummary?.mchId || '未配置'}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">私钥与验签密钥</span>
                    <span>
                      {p.provider === 'alipay'
                        ? p.configSummary?.hasPrivateKey && p.configSummary?.hasAlipayPublicKey
                          ? '已加密存储'
                          : '待完善'
                        : p.configSummary?.hasPrivateKey &&
                            p.configSummary?.hasApiV3Key &&
                            p.configSummary?.hasWechatPublicKey
                          ? '已加密存储'
                          : '待完善'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1 pt-1">
                    {(p.supportedScenes || []).map((s) => (
                      <Badge key={s} variant="outline" className="text-[11px] font-mono">
                        {s}
                      </Badge>
                    ))}
                  </div>
                </CardContent>
              </Card>
            ))}
            {!loadingProviders && providers.length === 0 && (
              <p className="text-sm text-muted-foreground">
                暂无支付渠道记录，请先运行初始化脚本 `pnpm --filter nodebbs-api seed init payment`。
              </p>
            )}
          </div>
        </TabsContent>

        {/* Tab 2: 支付订单 */}
        <TabsContent value="orders" className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {paymentBizTypes.length > 0 && (
                <Select
                  value={bizTypeFilter}
                  onValueChange={(v) => {
                    setBizTypeFilter(v);
                    setOrdersPage(1);
                  }}
                >
                  <SelectTrigger className="w-36">
                    <SelectValue placeholder="业务类型" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部业务</SelectItem>
                    {paymentBizTypes.map((bt) => (
                      <SelectItem key={bt.type} value={bt.type}>
                        {bt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Select
                value={statusFilter}
                onValueChange={(v) => {
                  setStatusFilter(v);
                  setOrdersPage(1);
                }}
              >
                <SelectTrigger className="w-36">
                  <SelectValue placeholder="筛选状态" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部状态</SelectItem>
                  <SelectItem value="pending">待支付</SelectItem>
                  <SelectItem value="paid">已支付</SelectItem>
                  <SelectItem value="closed">已关闭</SelectItem>
                  <SelectItem value="partial_refunded">部分退款</SelectItem>
                  <SelectItem value="refunded">已退款</SelectItem>
                </SelectContent>
              </Select>
              <form
                className="flex items-center gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  setOrdersPage(1);
                  setOrderKeyword(orderKeywordInput.trim());
                }}
              >
                <Input
                  value={orderKeywordInput}
                  onChange={(e) => setOrderKeywordInput(e.target.value)}
                  placeholder="搜索支付单号 / 渠道单号 / 业务单号"
                  className="w-64"
                />
                <Button type="submit" variant="outline" size="sm" className="gap-1">
                  <Search className="h-3.5 w-3.5" />
                  搜索
                </Button>
                {orderKeyword && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setOrderKeywordInput('');
                      setOrderKeyword('');
                      setOrdersPage(1);
                    }}
                  >
                    清空
                  </Button>
                )}
              </form>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => fetchOrders(ordersPage, statusFilter, bizTypeFilter, orderKeyword)}
            >
              <RefreshCw className="h-3.5 w-3.5 mr-1" />
              刷新
            </Button>
          </div>

          <DataTable
            loading={loadingOrders}
            data={orders}
            pagination={{
              page: ordersPage,
              limit: 20,
              total: ordersTotal,
              onPageChange: setOrdersPage,
            }}
            emptyMessage="暂无支付订单"
            columns={[
              {
                key: 'orderNo',
                label: '支付单号',
                render: (val, row) => (
                  <div className="space-y-0.5">
                    <div className="font-mono text-xs">{val}</div>
                    {row.providerTradeNo && (
                      <div className="font-mono text-[11px] text-muted-foreground">
                        渠道: {row.providerTradeNo}
                      </div>
                    )}
                  </div>
                ),
              },
              {
                key: 'user',
                label: '用户',
                render: (_, row) => {
                  if (!row.user && !row.userId) {
                    return <span className="text-xs text-muted-foreground">-</span>;
                  }
                  return (
                    <div className="text-xs space-y-0.5">
                      <div className="font-medium text-foreground">
                        {row.user?.name || row.user?.username || `#${row.userId}`}
                      </div>
                      {row.user?.username && (
                        <div className="text-muted-foreground">@{row.user.username}</div>
                      )}
                    </div>
                  );
                },
              },
              {
                key: 'subject',
                label: '业务与关联单',
                render: (val, row) => {
                  const bizMeta = extensionRegistry.findContribution(
                    'payment.bizTypes',
                    (item) => item.type === row.bizType
                  );
                  const bizHref = bizMeta?.getAdminOrderHref?.(row) || null;
                  const bizLinkText =
                    bizMeta?.getAdminOrderLabel?.(row) ||
                    (row.bizOrderNo ? `业务单: ${row.bizOrderNo}` : null);
                  return (
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <Badge variant="outline" className="text-[11px] font-normal px-1.5 py-0">
                          {bizMeta?.label || row.bizType}
                        </Badge>
                        <span className="text-sm truncate max-w-56" title={val}>
                          {val}
                        </span>
                      </div>
                      {bizLinkText && (
                        <div>
                          {bizHref ? (
                            <Link
                              href={bizHref}
                              className="font-mono text-[11px] text-primary hover:underline"
                            >
                              {bizLinkText}
                            </Link>
                          ) : (
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {bizLinkText}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                },
              },
              {
                key: 'provider',
                label: '渠道',
                render: (val, row) => (
                  <span className="text-xs">
                    {PAYMENT_PROVIDER_LABELS[val] || val} ({row.scene})
                  </span>
                ),
              },
              {
                key: 'amount',
                label: '金额',
                render: (val, row) => (
                  <div className="tabular-nums text-sm">
                    <div className="font-medium">¥{formatFen(val)}</div>
                    {Number(row.refundedAmount) > 0 && (
                      <div className="text-xs text-muted-foreground">
                        已退 ¥{formatFen(row.refundedAmount)}
                      </div>
                    )}
                  </div>
                ),
              },
              {
                key: 'status',
                label: '状态',
                render: (val, row) => {
                  const meta = PAYMENT_ORDER_STATUS_META[val] || { label: val, variant: 'outline' };
                  return (
                    <div className="flex flex-col items-start gap-1">
                      <Badge variant={meta.variant}>{meta.label}</Badge>
                      {row.latePaid && val === 'closed' && (
                        <Badge variant="destructive" className="text-[10px] px-1.5 py-0">
                          关单后晚到账·需核退
                        </Badge>
                      )}
                      {row.pendingRefundNo && (
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-amber-500/40 text-amber-600">
                          退款处理中
                        </Badge>
                      )}
                    </div>
                  );
                },
              },
              {
                key: 'createdAt',
                label: '时间',
                render: (val) => <Time date={val} fromNow />,
              },
              {
                key: 'actions',
                label: '操作',
                align: 'right',
                render: (_, row) => {
                  const canRefund =
                    row.status === 'paid' ||
                    row.status === 'partial_refunded' ||
                    (row.status === 'closed' && Boolean(row.latePaid));
                  return (
                    <div className="flex justify-end gap-1 flex-wrap">
                      {row.status === 'pending' && (
                        <Button variant="outline" size="sm" onClick={() => handleSyncOrder(row.orderNo)}>
                          同步查单
                        </Button>
                      )}
                      {row.pendingRefundNo && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleSyncRefund(row.pendingRefundNo)}
                        >
                          同步退款
                        </Button>
                      )}
                      {canRefund && !row.pendingRefundNo && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openRefundDialog(row)}
                          className="gap-1"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          退款
                        </Button>
                      )}
                    </div>
                  );
                },
              },
            ]}
          />
        </TabsContent>
      </Tabs>

      {/* 渠道配置弹窗 */}
      <FormDialog
        open={!!editingProvider}
        onOpenChange={(open) => !open && setEditingProvider(null)}
        title={`配置 ${editingProvider?.displayName || ''}`}
        description="敏感密钥将通过 AES-256-GCM 加密落库；编辑时密钥留空将保持原有值不变。"
        maxWidth="sm:max-w-2xl"
        loading={savingProvider}
        onSubmit={handleSaveProvider}
      >
        {editingProvider && (
          <div className="space-y-4 py-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>渠道名称</Label>
                <Input
                  value={providerForm.displayName || ''}
                  onChange={(e) => setProviderForm((p) => ({ ...p, displayName: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label>回调域名（可选，留空自动推断）</Label>
                <Input
                  value={providerForm.notifyBaseUrl || ''}
                  onChange={(e) => setProviderForm((p) => ({ ...p, notifyBaseUrl: e.target.value }))}
                  placeholder="例如 https://api.example.com"
                />
              </div>
            </div>

            <div className="flex items-center gap-6">
              <div className="flex items-center gap-2">
                <Switch
                  checked={!!providerForm.isEnabled}
                  onCheckedChange={(v) => setProviderForm((p) => ({ ...p, isEnabled: v }))}
                />
                <Label>启用该渠道</Label>
              </div>
              {editingProvider.provider === 'alipay' && (
                <div className="flex items-center gap-2">
                  <Switch
                    checked={!!providerForm.isSandbox}
                    onCheckedChange={(v) => setProviderForm((p) => ({ ...p, isSandbox: v }))}
                  />
                  <Label>支付宝沙箱模式</Label>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label>启用的支付场景</Label>
              <div className="flex flex-wrap gap-4">
                {(SCENE_OPTIONS[editingProvider.provider] || []).map((opt) => (
                  <label key={opt.value} className="flex items-center gap-2 text-sm cursor-pointer">
                    <Checkbox
                      checked={(providerForm.supportedScenes || []).includes(opt.value)}
                      onCheckedChange={(checked) => toggleScene(opt.value, !!checked)}
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {editingProvider.provider === 'alipay' ? (
              <div className="space-y-3 border-t pt-4">
                <div className="space-y-1.5">
                  <Label>应用 AppID</Label>
                  <Input
                    value={providerForm.appId || ''}
                    onChange={(e) => setProviderForm((p) => ({ ...p, appId: e.target.value }))}
                    placeholder="例如 202100xxxxxxxxxx"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>
                    应用私钥 (RSA2)
                    {editingProvider.configSummary?.hasPrivateKey && (
                      <Badge variant="secondary" className="ml-2 text-[10px]">已配置</Badge>
                    )}
                  </Label>
                  <Textarea
                    rows={3}
                    className="font-mono text-xs"
                    value={providerForm.privateKey || ''}
                    onChange={(e) => setProviderForm((p) => ({ ...p, privateKey: e.target.value }))}
                    placeholder="留空则保持原私钥；支持粘贴单行 Base64 或完整 PEM"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>
                    支付宝公钥 (RSA2)
                    {editingProvider.configSummary?.hasAlipayPublicKey && (
                      <Badge variant="secondary" className="ml-2 text-[10px]">已配置</Badge>
                    )}
                  </Label>
                  <Textarea
                    rows={3}
                    className="font-mono text-xs"
                    value={providerForm.alipayPublicKey || ''}
                    onChange={(e) => setProviderForm((p) => ({ ...p, alipayPublicKey: e.target.value }))}
                    placeholder="留空则保持原公钥；注意是【支付宝公钥】而非应用公钥"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-3 border-t pt-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>应用 AppID</Label>
                    <Input
                      value={providerForm.appId || ''}
                      onChange={(e) => setProviderForm((p) => ({ ...p, appId: e.target.value }))}
                      placeholder="wx..."
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>商户号 (MchID)</Label>
                    <Input
                      value={providerForm.mchId || ''}
                      onChange={(e) => setProviderForm((p) => ({ ...p, mchId: e.target.value }))}
                      placeholder="10位商户号"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>商户 API 证书序列号</Label>
                    <Input
                      value={providerForm.mchSerialNo || ''}
                      onChange={(e) => setProviderForm((p) => ({ ...p, mchSerialNo: e.target.value }))}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>微信支付公钥 ID (推荐)</Label>
                    <Input
                      value={providerForm.publicKeyId || ''}
                      onChange={(e) => setProviderForm((p) => ({ ...p, publicKeyId: e.target.value }))}
                      placeholder="PUB_KEY_ID_..."
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>
                    APIv3 密钥 (32 字节)
                    {editingProvider.configSummary?.hasApiV3Key && (
                      <Badge variant="secondary" className="ml-2 text-[10px]">已配置</Badge>
                    )}
                  </Label>
                  <Input
                    type="password"
                    value={providerForm.apiV3Key || ''}
                    onChange={(e) => setProviderForm((p) => ({ ...p, apiV3Key: e.target.value }))}
                    placeholder="留空则保持原密钥"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>
                    商户 API 私钥 (apiclient_key.pem)
                    {editingProvider.configSummary?.hasPrivateKey && (
                      <Badge variant="secondary" className="ml-2 text-[10px]">已配置</Badge>
                    )}
                  </Label>
                  <Textarea
                    rows={3}
                    className="font-mono text-xs"
                    value={providerForm.privateKey || ''}
                    onChange={(e) => setProviderForm((p) => ({ ...p, privateKey: e.target.value }))}
                    placeholder="留空则保持原私钥"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>
                    微信支付公钥 / 平台证书公钥 PEM
                    {editingProvider.configSummary?.hasWechatPublicKey && (
                      <Badge variant="secondary" className="ml-2 text-[10px]">已配置</Badge>
                    )}
                  </Label>
                  <Textarea
                    rows={3}
                    className="font-mono text-xs"
                    value={providerForm.wechatPublicKey || ''}
                    onChange={(e) => setProviderForm((p) => ({ ...p, wechatPublicKey: e.target.value }))}
                    placeholder="留空则保持原公钥"
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </FormDialog>

      {/* 原路退款弹窗 */}
      <FormDialog
        open={!!refundOrder}
        onOpenChange={(open) => !open && setRefundOrder(null)}
        title="发起原路退款"
        description={
          refundOrder
            ? `订单 ${refundOrder.orderNo}（总额 ¥${formatFen(refundOrder.amount)}，已退 ¥${formatFen(refundOrder.refundedAmount)}）`
            : ''
        }
        submitText="确认退款"
        loading={refunding}
        onSubmit={handleConfirmRefund}
      >
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label>退款金额（元）*</Label>
            <Input
              type="number"
              step="0.01"
              min="0.01"
              value={refundAmountYuan}
              disabled={refundOrder?.allowPartialRefund === false}
              onChange={(e) => setRefundAmountYuan(e.target.value)}
              className="tabular-nums"
            />
            <p className="text-xs text-muted-foreground">
              {refundOrder?.allowPartialRefund === false
                ? '该业务订单仅支持全额原路退款，完成后将联动自动回滚已履约权益。'
                : '全额退款将联动对应业务处理器自动回滚已履约权益。'}
            </p>
          </div>
          <div className="space-y-1.5">
            <Label>退款原因</Label>
            <Input
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              placeholder="例如：用户申请退款"
            />
          </div>
        </div>
      </FormDialog>
    </div>
  );
}
