'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  RefreshCw,
  RotateCcw,
  Gift,
  ShoppingBag,
  Truck,
  CheckCircle2,
  Eye,
  KeyRound,
  Loader2,
} from 'lucide-react';
import { toast } from 'sonner';
import { DataTable } from '@/components/common/DataTable';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { FormDialog } from '@/components/common/FormDialog';
import CopyButton from '@/components/common/CopyButton';
import Time from '@/components/common/Time';
import Link from '@/components/common/Link';
import { shopApi } from '@/extensions/shop/api';
import { getItemTypeLabel, FULFILLMENT_MODES } from '@/extensions/shop/utils/itemTypes';
import { formatCurrencyAmount } from '@/extensions/ledger/utils/formatters';
import { useAuth } from '@/contexts/AuthContext';

const ORDER_STATUS_META = {
  pending: { label: '待支付', variant: 'outline' },
  paid: { label: '已支付', variant: 'default' },
  awaiting_fulfillment: { label: '待发货', variant: 'destructive' },
  shipped: { label: '已发货', variant: 'default' },
  fulfilled: { label: '已完成', variant: 'secondary' },
  cancelled: { label: '已取消', variant: 'secondary' },
  refunded: { label: '已退款', variant: 'secondary' },
};

const CHANNEL_LABELS = {
  ledger: '站内余额',
  external_payment: '在线支付',
  admin_grant: '后台发放',
};

const FORM_FIELD_LABELS = {
  recipientName: '收件人',
  phone: '联系电话',
  address: '收货地址',
  contact: '联系方式',
  account: '领奖账号',
  remark: '备注',
};

function formatBuyerFormForCopy(buyerFormData) {
  if (!buyerFormData || typeof buyerFormData !== 'object') return '';
  return Object.entries(buyerFormData)
    .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
    .map(([k, v]) => `${FORM_FIELD_LABELS[k] || k}: ${v}`)
    .join('\n');
}

/**
 * 商城订单列表组件（管理后台与个人中心共用）
 * 支持查看实付结算金额、收货/领奖详情、管理员发货/修改物流、买家确认收货与退款
 * @param {{ isAdmin?: boolean }} props
 */
export function ShopOrdersTable({ isAdmin = false }) {
  const { user } = useAuth();
  const [orders, setOrders] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);

  // 详情弹窗
  const [detailOrder, setDetailOrder] = useState(null);

  // 卡密/凭证查看弹窗
  const [deliverableDialogOpen, setDeliverableDialogOpen] = useState(false);
  const [deliverableLoading, setDeliverableLoading] = useState(false);
  const [deliverableData, setDeliverableData] = useState(null);

  // 发货弹窗（管理员）
  const [shipTarget, setShipTarget] = useState(null);
  const [shipCarrier, setShipCarrier] = useState('');
  const [shipTrackingNo, setShipTrackingNo] = useState('');
  const [shipRemark, setShipRemark] = useState('');
  const [shipping, setShipping] = useState(false);

  // 确认收货状态
  const [confirmingOrderNo, setConfirmingOrderNo] = useState(null);

  // 退款弹窗（管理员）
  const [refundTarget, setRefundTarget] = useState(null);
  const [refundReason, setRefundReason] = useState('');
  const [refundForce, setRefundForce] = useState(false);
  const [refunding, setRefunding] = useState(false);

  const limit = 20;

  const fetchOrders = useCallback(async (targetPage = page, status = statusFilter) => {
    setLoading(true);
    try {
      const res = await shopApi.getOrders({
        page: targetPage,
        limit,
        scope: isAdmin ? 'all' : 'mine',
        ...(status && status !== 'all' ? { status } : {}),
      });
      setOrders(res.items || []);
      setTotal(res.total || 0);
    } catch (error) {
      toast.error(error.message || '获取商城订单失败');
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, isAdmin]);

  useEffect(() => {
    fetchOrders(page, statusFilter);
  }, [page, statusFilter, fetchOrders]);

  const openDeliverablesDialog = async (row) => {
    setDeliverableDialogOpen(true);
    setDeliverableLoading(true);
    setDeliverableData(null);
    try {
      const res = await shopApi.getOrderDeliverables(row.orderNo, true);
      setDeliverableData(res);
    } catch (error) {
      toast.error(error.message || '获取卡密凭证失败');
      setDeliverableDialogOpen(false);
    } finally {
      setDeliverableLoading(false);
    }
  };

  const openShipDialog = (row) => {
    setShipTarget(row);
    setShipCarrier(row.shippingInfo?.carrier || '');
    setShipTrackingNo(row.shippingInfo?.trackingNo || '');
    setShipRemark(row.shippingInfo?.remark || '');
  };

  const handleConfirmShip = async () => {
    if (!shipTarget) return;
    if (!shipCarrier.trim() && !shipTrackingNo.trim() && !shipRemark.trim()) {
      toast.error('请至少填写快递公司、物流单号或发奖备注之一');
      return;
    }
    setShipping(true);
    try {
      const res = await shopApi.admin.shipOrder(shipTarget.orderNo, {
        carrier: shipCarrier.trim(),
        trackingNo: shipTrackingNo.trim(),
        remark: shipRemark.trim(),
      });
      toast.success(res.message || '发货成功');
      setShipTarget(null);
      fetchOrders(page, statusFilter);
    } catch (error) {
      toast.error(error.message || '发货失败');
    } finally {
      setShipping(false);
    }
  };

  const handleConfirmReceipt = async (row) => {
    setConfirmingOrderNo(row.orderNo);
    try {
      const res = await shopApi.confirmOrder(row.orderNo);
      toast.success(res.message || '已确认收货');
      fetchOrders(page, statusFilter);
    } catch (error) {
      toast.error(error.message || '确认收货失败');
    } finally {
      setConfirmingOrderNo(null);
    }
  };

  const handleConfirmRefund = async () => {
    if (!refundTarget) return;
    setRefunding(true);
    try {
      await shopApi.admin.refundOrder(refundTarget.orderNo, {
        reason: refundReason.trim() || '管理员商城退款',
        ...(refundForce ? { force: true } : {}),
      });
      toast.success('退款成功，已处理退款与流水冲正');
      setRefundTarget(null);
      setRefundReason('');
      setRefundForce(false);
      fetchOrders(page, statusFilter);
    } catch (error) {
      toast.error(error.message || '退款失败');
    } finally {
      setRefunding(false);
    }
  };

  const columns = [
    {
      key: 'orderNo',
      label: '订单号',
      render: (val, row) => (
        <div className="space-y-0.5">
          <div className="font-mono text-xs">{val}</div>
          {row.paymentOrderNo && (
            <div className="font-mono text-[11px] text-muted-foreground">
              支付单: {row.paymentOrderNo}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'itemName',
      label: '商品',
      render: (val, row) => (
        <div className="flex items-center gap-2.5 min-w-0">
          {row.itemImageUrl && (
            <img
              src={row.itemImageUrl}
              alt={val}
              className="h-8 w-8 rounded object-contain bg-muted/40 shrink-0"
            />
          )}
          <div className="min-w-0">
            <div className="text-sm font-medium truncate max-w-48" title={val}>
              {val}
              {row.quantity > 1 && (
                <span className="ml-1 text-xs text-muted-foreground">×{row.quantity}</span>
              )}
            </div>
            <div className="text-xs text-muted-foreground">
              {getItemTypeLabel(row.itemType)}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'orderType',
      label: '类型',
      render: (val, row) => {
        if (val === 'gift') {
          const isReceiver = !isAdmin && user?.id && row.recipientUserId === user.id && row.buyerUserId !== user.id;
          return (
            <Badge variant="outline" className="gap-1">
              <Gift className="h-3 w-3" />
              {isReceiver ? '获赠' : '赠送'}
            </Badge>
          );
        }
        return (
          <Badge variant="secondary" className="gap-1">
            <ShoppingBag className="h-3 w-3" />
            购买
          </Badge>
        );
      },
    },
    ...(isAdmin
      ? [
          {
            key: 'buyerUsername',
            label: '用户',
            render: (val, row) => (
              <div className="text-xs space-y-0.5">
                <div>买: {row.buyerName || val || `#${row.buyerUserId || '-'}`}</div>
                {row.orderType === 'gift' && (
                  <div className="text-muted-foreground">
                    收: {row.recipientName || row.recipientUsername || `#${row.recipientUserId || '-'}`}
                  </div>
                )}
              </div>
            ),
          },
        ]
      : [
          {
            key: 'recipientUsername',
            label: '关联对象',
            render: (val, row) => {
              if (row.orderType !== 'gift') return <span className="text-xs text-muted-foreground">自用</span>;
              const isReceiver = user?.id && row.recipientUserId === user.id && row.buyerUserId !== user.id;
              return (
                <span className="text-xs text-muted-foreground">
                  {isReceiver
                    ? `来自 ${row.buyerName || row.buyerUsername || '好友'}`
                    : `赠给 ${row.recipientName || val || '好友'}`}
                </span>
              );
            },
          },
        ]),
    {
      key: 'settledTotalAmount',
      label: '实付金额',
      render: (val, row) => {
        const isFreeGrant = row.paymentChannel === 'admin_grant' || row.settledCurrency === 'FREE';
        const isFiat = row.settledCurrency === 'CNY';
        const amount = val ?? row.totalAmount ?? 0;
        const precision = isFiat ? 2 : (row.settledCurrencyPrecision ?? row.currencyPrecision ?? 0);
        return (
          <div className="space-y-0.5">
            <div className="text-sm font-medium tabular-nums">
              {isFreeGrant ? (
                <span className="text-xs text-muted-foreground">免费发放</span>
              ) : isFiat ? (
                <span>¥{formatCurrencyAmount(amount, 2)}</span>
              ) : (
                <>
                  {formatCurrencyAmount(amount, precision)}{' '}
                  <span className="text-xs text-muted-foreground">
                    {row.settledCurrencySymbol || row.settledCurrencyName || row.currencyName}
                  </span>
                </>
              )}
            </div>
            <div className="text-[11px] text-muted-foreground">
              {CHANNEL_LABELS[row.paymentChannel] || row.paymentChannel}
            </div>
          </div>
        );
      },
    },
    {
      key: 'status',
      label: '状态',
      render: (val, row) => {
        const meta = ORDER_STATUS_META[val] || { label: val, variant: 'outline' };
        return (
          <div className="space-y-0.5">
            <Badge variant={meta.variant}>{meta.label}</Badge>
            {row.shippingInfo?.trackingNo && (
              <div className="text-[11px] text-muted-foreground font-mono truncate max-w-32" title={row.shippingInfo.trackingNo}>
                {row.shippingInfo.carrier ? `${row.shippingInfo.carrier} ` : ''}
                {row.shippingInfo.trackingNo}
              </div>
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
        const hasDetail = Boolean(row.buyerFormData || row.shippingInfo);
        const hasDeliverables =
          (row.deliverableCount || 0) > 0 ||
          (row.fulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY &&
            ['fulfilled', 'refunded'].includes(row.status));
        const canAdminRefund =
          isAdmin &&
          row.paymentChannel !== 'admin_grant' &&
          ['paid', 'awaiting_fulfillment', 'shipped', 'fulfilled'].includes(row.status);
        const canShip =
          isAdmin &&
          (row.status === 'awaiting_fulfillment' || row.status === 'shipped');
        const canConfirmReceipt = row.status === 'shipped';

        return (
          <div className="flex items-center justify-end gap-1.5 flex-wrap">
            {hasDeliverables && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs gap-1"
                onClick={() => openDeliverablesDialog(row)}
              >
                <KeyRound className="h-3.5 w-3.5" />
                查看卡密
              </Button>
            )}

            {hasDetail && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs gap-1"
                onClick={() => setDetailOrder(row)}
              >
                <Eye className="h-3.5 w-3.5" />
                详情
              </Button>
            )}

            {canShip && (
              <Button
                variant={row.status === 'awaiting_fulfillment' ? 'default' : 'outline'}
                size="sm"
                className="h-7 px-2.5 text-xs gap-1"
                onClick={() => openShipDialog(row)}
              >
                <Truck className="h-3.5 w-3.5" />
                {row.status === 'awaiting_fulfillment' ? '发货' : '改物流'}
              </Button>
            )}

            {canConfirmReceipt && !isAdmin && (
              <Button
                variant="default"
                size="sm"
                className="h-7 px-2.5 text-xs gap-1"
                disabled={confirmingOrderNo === row.orderNo}
                onClick={() => handleConfirmReceipt(row)}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                确认收货
              </Button>
            )}

            {canAdminRefund && (
              row.paymentChannel === 'external_payment' ? (
                <Link href="/dashboard/payment">
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs">
                    去支付退款
                  </Button>
                </Link>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs gap-1"
                  onClick={() => {
                    setRefundTarget(row);
                    setRefundReason('');
                    setRefundForce(false);
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  退款
                </Button>
              )
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Select
          value={statusFilter}
          onValueChange={(v) => {
            setStatusFilter(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-36">
            <SelectValue placeholder="订单状态" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部状态</SelectItem>
            <SelectItem value="awaiting_fulfillment">待发货</SelectItem>
            <SelectItem value="shipped">已发货</SelectItem>
            <SelectItem value="fulfilled">已完成</SelectItem>
            <SelectItem value="pending">待支付</SelectItem>
            <SelectItem value="cancelled">已取消</SelectItem>
            <SelectItem value="refunded">已退款</SelectItem>
          </SelectContent>
        </Select>

        <Button variant="outline" size="sm" onClick={() => fetchOrders(page, statusFilter)}>
          <RefreshCw className="h-3.5 w-3.5 mr-1" />
          刷新
        </Button>
      </div>

      <DataTable
        columns={columns}
        data={orders}
        loading={loading}
        pagination={{
          page,
          limit,
          total,
          onPageChange: setPage,
        }}
        emptyMessage="暂无商城订单记录"
      />

      {/* 卡密 / 订单交付物查看对话框 */}
      <FormDialog
        open={deliverableDialogOpen}
        onOpenChange={setDeliverableDialogOpen}
        title="订单卡密 / 凭证"
        description={
          deliverableData
            ? `订单号：${deliverableData.orderNo} · ${deliverableData.itemName}`
            : '正在获取订单凭证...'
        }
        footer={
          <div className="flex justify-end gap-2 p-6 pt-2">
            {deliverableData?.deliverables?.length > 1 && (
              <CopyButton
                value={deliverableData.deliverables
                  .map((d) => (d.secret ? `${d.code} | ${d.secret}` : d.code))
                  .join('\n')}
                variant="outline"
                size="sm"
              >
                {({ copied }) => (copied ? '已复制全部' : '一键复制全部')}
              </CopyButton>
            )}
            <Button size="sm" onClick={() => setDeliverableDialogOpen(false)}>
              关闭
            </Button>
          </div>
        }
      >
        {deliverableLoading ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground gap-2 text-sm">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在获取凭证...
          </div>
        ) : deliverableData?.deliverables?.length > 0 ? (
          <div className="space-y-3 py-1">
            {deliverableData.usageGuide && (
              <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground whitespace-pre-wrap">
                <div className="font-medium text-foreground mb-1">使用说明</div>
                {deliverableData.usageGuide}
              </div>
            )}

            <div className="space-y-2">
              {deliverableData.deliverables.map((d, idx) => (
                <div
                  key={d.id || idx}
                  className="rounded-lg border border-border bg-card p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-semibold break-all select-all">
                      {d.code}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {d.status === 'revoked' && (
                        <Badge variant="secondary" className="text-[10px]">
                          已作废
                        </Badge>
                      )}
                      <CopyButton value={d.code} variant="outline" size="sm" className="h-7 px-2 text-xs">
                        {({ copied }) => (copied ? '已复制' : '复制')}
                      </CopyButton>
                    </div>
                  </div>
                  {d.secret && (
                    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="font-mono break-all">附加信息：{d.secret}</span>
                      <CopyButton value={d.secret} variant="ghost" size="sm" className="h-6 px-1.5 text-[11px]">
                        {({ copied }) => (copied ? '已复制' : '复制')}
                      </CopyButton>
                    </div>
                  )}
                  {d.expiresAt && (
                    <div className="text-[11px] text-muted-foreground">
                      有效期至：<Time date={d.expiresAt} />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="text-center py-6 text-sm text-muted-foreground">
            暂无可展示的卡密凭证
          </div>
        )}
      </FormDialog>

      {/* 订单履约/收货详情对话框 */}
      <FormDialog
        open={!!detailOrder}
        onOpenChange={(open) => !open && setDetailOrder(null)}
        title="订单履约详情"
        description={detailOrder ? `订单号：${detailOrder.orderNo} · ${detailOrder.itemName}` : ''}
        footer={
          <div className="flex justify-end gap-2 p-6 pt-2">
            {detailOrder?.buyerFormData && (
              <CopyButton
                value={formatBuyerFormForCopy(detailOrder.buyerFormData)}
                variant="outline"
                size="sm"
              >
                {({ copied }) => (copied ? '已复制收货信息' : '复制收货信息')}
              </CopyButton>
            )}
            <Button size="sm" onClick={() => setDetailOrder(null)}>
              关闭
            </Button>
          </div>
        }
      >
        {detailOrder && (
          <div className="space-y-4 py-1 text-sm">
            {detailOrder.buyerFormData && (
              <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-2">
                <div className="text-xs font-medium text-muted-foreground">收货 / 领奖信息</div>
                {Object.entries(detailOrder.buyerFormData).map(([key, val]) => (
                  <div key={key} className="flex justify-between gap-4 text-xs">
                    <span className="text-muted-foreground shrink-0">
                      {FORM_FIELD_LABELS[key] || key}
                    </span>
                    <span className="text-right break-all font-medium">{String(val)}</span>
                  </div>
                ))}
              </div>
            )}

            {detailOrder.shippingInfo && (
              <div className="rounded-lg border border-border bg-card p-3 space-y-2">
                <div className="text-xs font-medium text-muted-foreground">发货 / 履约回执</div>
                {detailOrder.shippingInfo.carrier && (
                  <div className="flex justify-between gap-4 text-xs">
                    <span className="text-muted-foreground">快递 / 渠道</span>
                    <span className="font-medium">{detailOrder.shippingInfo.carrier}</span>
                  </div>
                )}
                {detailOrder.shippingInfo.trackingNo && (
                  <div className="flex justify-between gap-4 text-xs">
                    <span className="text-muted-foreground">物流单号</span>
                    <span className="font-mono font-medium">{detailOrder.shippingInfo.trackingNo}</span>
                  </div>
                )}
                {detailOrder.shippingInfo.remark && (
                  <div className="flex justify-between gap-4 text-xs">
                    <span className="text-muted-foreground">发货备注</span>
                    <span className="text-right break-all">{detailOrder.shippingInfo.remark}</span>
                  </div>
                )}
              </div>
            )}

            {!detailOrder.shippingInfo &&
              detailOrder.fulfillmentMode === FULFILLMENT_MODES.ASYNC_MANUAL &&
              detailOrder.status === 'awaiting_fulfillment' && (
                <div className="text-xs text-muted-foreground text-center py-2">
                  商家正在安排发货/发奖，请耐心等待。
                </div>
              )}
          </div>
        )}
      </FormDialog>

      {/* 管理员发货/修改物流对话框 */}
      {isAdmin && (
        <FormDialog
          open={!!shipTarget}
          onOpenChange={(open) => !open && setShipTarget(null)}
          title={shipTarget?.status === 'shipped' ? '修改物流/履约信息' : '订单发货 / 人工履约'}
          description={
            shipTarget
              ? `订单 ${shipTarget.orderNo}（${shipTarget.itemName} ×${shipTarget.quantity}）`
              : ''
          }
          submitText={shipTarget?.status === 'shipped' ? '保存修改' : '确认发货'}
          loading={shipping}
          onSubmit={handleConfirmShip}
        >
          <div className="space-y-4 py-2">
            {shipTarget?.buyerFormData && (
              <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">买家填写信息</span>
                  <CopyButton
                    value={formatBuyerFormForCopy(shipTarget.buyerFormData)}
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-xs"
                  >
                    {({ copied }) => (copied ? '已复制' : '一键复制')}
                  </CopyButton>
                </div>
                {Object.entries(shipTarget.buyerFormData).map(([key, val]) => (
                  <div key={key} className="text-xs flex gap-2">
                    <span className="text-muted-foreground shrink-0">
                      {FORM_FIELD_LABELS[key] || key}:
                    </span>
                    <span className="break-all">{String(val)}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="shipCarrier">快递公司 / 发放渠道</Label>
                <Input
                  id="shipCarrier"
                  value={shipCarrier}
                  onChange={(e) => setShipCarrier(e.target.value)}
                  placeholder="如：顺丰速运 / 站内发放"
                  maxLength={60}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="shipTrackingNo">物流单号 / 凭证号</Label>
                <Input
                  id="shipTrackingNo"
                  value={shipTrackingNo}
                  onChange={(e) => setShipTrackingNo(e.target.value)}
                  placeholder="如：SF1234567890"
                  maxLength={100}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="shipRemark">发货/发奖备注</Label>
              <Textarea
                id="shipRemark"
                value={shipRemark}
                onChange={(e) => setShipRemark(e.target.value)}
                placeholder="选填：如发奖说明、注意事项等"
                rows={2}
                maxLength={300}
                className="resize-none"
              />
            </div>
          </div>
        </FormDialog>
      )}

      {/* 管理员退款对话框 */}
      {isAdmin && (
        <FormDialog
          open={!!refundTarget}
          onOpenChange={(open) => !open && setRefundTarget(null)}
          title="商城订单退款"
          description={
            refundTarget
              ? `确认对订单 ${refundTarget.orderNo}（${refundTarget.itemName}）执行退款吗？将冲正账本扣款流水并按商品履约状态处理道具回收与库存归还。`
              : ''
          }
          submitText="确认退款"
          loading={refunding}
          onSubmit={handleConfirmRefund}
        >
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="shopRefundReason">退款原因</Label>
              <Input
                id="shopRefundReason"
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="例如：用户误购申请退回"
              />
            </div>
            <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2.5">
              <div className="space-y-0.5">
                <Label htmlFor="shopRefundForce" className="text-xs font-medium cursor-pointer">
                  强制退款（跳过已使用消耗品校验）
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  仅当道具已被消费但仍需管理员破例退还余额时勾选
                </p>
              </div>
              <Switch
                id="shopRefundForce"
                checked={refundForce}
                onCheckedChange={setRefundForce}
              />
            </div>
          </div>
        </FormDialog>
      )}
    </div>
  );
}
