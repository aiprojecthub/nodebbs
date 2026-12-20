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
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { DataTable } from '@/components/common/DataTable';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import Time from '@/components/common/Time';
import Link from '@/components/common/Link';
import { shopApi } from '@/extensions/shop/api';
import { clientExtensionRegistry } from '@/extensions/client';
import { getItemTypeLabel, FULFILLMENT_MODES } from '@/extensions/shop/utils/itemTypes';
import { formatCurrencyAmount } from '@/extensions/ledger/utils/formatters';
import { formatFen } from '@/lib/commerce';
import { useAuth } from '@/contexts/AuthContext';
import {
  ShopDeliverablesDialog,
  ShopOrderDetailDialog,
  ShopOrderShipDialog,
  ShopOrderRefundDialog,
} from '@/extensions/shop/components/shared/ShopOrderDialogs';

const ORDER_STATUS_META = {
  pending: { label: '待支付', variant: 'outline' },
  awaiting_fulfillment: { label: '待发货', variant: 'destructive' },
  shipped: { label: '已发货', variant: 'default' },
  fulfilled: { label: '已完成', variant: 'default' },
  cancelled: { label: '已取消', variant: 'secondary' },
  refunded: { label: '已退款', variant: 'secondary' },
};

const CHANNEL_LABELS = {
  ledger: '站内余额',
  external_payment: '在线支付',
  admin_grant: '后台发放',
};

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

  // 确认收货与取消待支付状态
  const [confirmingOrderNo, setConfirmingOrderNo] = useState(null);
  const [cancellingOrderNo, setCancellingOrderNo] = useState(null);
  const paymentService = clientExtensionRegistry.getService('payment');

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
                <span>¥{formatFen(amount)}</span>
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
            <Badge variant={meta.variant}>
              {row.fulfillmentReceipt?.needsManualReview ? '需人工处理' : meta.label}
            </Badge>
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
        const hasDetail = Boolean(
          row.buyerFormData || row.shippingInfo || row.fulfillmentReceipt?.needsManualReview
        );
        const hasDeliverables =
          (row.deliverableCount || 0) > 0 ||
          (row.fulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY &&
            ['fulfilled', 'refunded'].includes(row.status));
        const canAdminRefund =
          isAdmin &&
          row.paymentChannel !== 'admin_grant' &&
          ['awaiting_fulfillment', 'shipped', 'fulfilled'].includes(row.status);
        const canCancelPending =
          !isAdmin &&
          row.status === 'pending' &&
          row.paymentChannel === 'external_payment' &&
          Boolean(row.paymentOrderNo) &&
          Boolean(paymentService?.api?.cancelOrder);
        const canShip =
          isAdmin &&
          (row.status === 'awaiting_fulfillment' || row.status === 'shipped');
        const canConfirmReceipt = row.status === 'shipped';

        return (
          <div className="flex items-center justify-end gap-1.5 flex-wrap">
            {canCancelPending && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs gap-1"
                disabled={cancellingOrderNo === row.orderNo}
                onClick={async () => {
                  setCancellingOrderNo(row.orderNo);
                  try {
                    await paymentService.api.cancelOrder(row.paymentOrderNo);
                    toast.success('已取消待支付订单');
                    await fetchOrders(page, statusFilter);
                  } catch (err) {
                    toast.error(err.message || '取消失败');
                  } finally {
                    setCancellingOrderNo(null);
                  }
                }}
              >
                <XCircle className="h-3.5 w-3.5" />
                取消订单
              </Button>
            )}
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

      <ShopDeliverablesDialog
        open={deliverableDialogOpen}
        onOpenChange={setDeliverableDialogOpen}
        loading={deliverableLoading}
        data={deliverableData}
      />

      <ShopOrderDetailDialog
        order={detailOrder}
        onClose={() => setDetailOrder(null)}
      />

      {isAdmin && (
        <ShopOrderShipDialog
          target={shipTarget}
          onClose={() => setShipTarget(null)}
          carrier={shipCarrier}
          onCarrierChange={setShipCarrier}
          trackingNo={shipTrackingNo}
          onTrackingNoChange={setShipTrackingNo}
          remark={shipRemark}
          onRemarkChange={setShipRemark}
          loading={shipping}
          onSubmit={handleConfirmShip}
        />
      )}

      {isAdmin && (
        <ShopOrderRefundDialog
          target={refundTarget}
          onClose={() => setRefundTarget(null)}
          reason={refundReason}
          onReasonChange={setRefundReason}
          force={refundForce}
          onForceChange={setRefundForce}
          loading={refunding}
          onSubmit={handleConfirmRefund}
        />
      )}
    </div>
  );
}
