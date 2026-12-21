'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  RotateCcw,
  Gift,
  ShoppingBag,
  Truck,
  Eye,
  KeyRound,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { DataTable } from '@/components/common/DataTable';
import {
  OrderLinkedNumbers,
  OrderListToolbar,
} from '@/components/common/AdminOrderPrimitives';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import Time from '@/components/common/Time';
import { isExtensionEnabled } from '@/extensions';
import { buildAdminLedgerTxHref, buildAdminPaymentOrderHref } from '@/lib/commerce';
import { shopApi } from '@/extensions/shop/api';
import { clientExtensionRegistry } from '@/extensions/client';
import { getItemTypeLabel, FULFILLMENT_MODES } from '@/extensions/shop/utils/itemTypes';
import {
  ORDER_STATUSES,
  ORDER_TYPES,
  PAYMENT_CHANNELS,
  ORDER_STATUS_META,
  CHANNEL_LABELS,
  isGiftReceiver,
  formatOrderAmountParts,
} from '@/extensions/shop/utils/orderHelpers';
import { useAuth } from '@/contexts/AuthContext';
import {
  ShopOrderCodesDialog,
  ShopOrderDetailDialog,
  ShopOrderShipDialog,
  ShopOrderRefundDialog,
} from '@/extensions/shop/components/shared/ShopOrderDialogs';

const SHOP_STATUS_OPTIONS = [
  { value: 'all', label: '全部状态' },
  { value: 'awaiting_fulfillment', label: '待发货' },
  { value: 'fulfilled', label: '已完成' },
  { value: 'pending', label: '待支付' },
  { value: 'cancelled', label: '已取消' },
  { value: 'refunded', label: '已退款' },
];

const SHOP_CHANNEL_OPTIONS = [
  { value: 'all', label: '全部方式' },
  { value: PAYMENT_CHANNELS.LEDGER, label: CHANNEL_LABELS[PAYMENT_CHANNELS.LEDGER] },
  {
    value: PAYMENT_CHANNELS.EXTERNAL_PAYMENT,
    label: CHANNEL_LABELS[PAYMENT_CHANNELS.EXTERNAL_PAYMENT],
  },
  { value: PAYMENT_CHANNELS.ADMIN_GRANT, label: CHANNEL_LABELS[PAYMENT_CHANNELS.ADMIN_GRANT] },
];

/**
 * 商城订单列表组件（管理后台与个人中心共用）
 */
export function ShopOrdersTable({
  isAdmin = false,
  initialKeyword = '',
  initialPaymentChannel = 'all',
}) {
  const router = useRouter();
  const paymentEnabled = isExtensionEnabled('payment');
  const ledgerEnabled = isExtensionEnabled('ledger');
  const { user } = useAuth();
  const [orders, setOrders] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('all');
  const [paymentChannelFilter, setPaymentChannelFilter] = useState(
    isAdmin ? initialPaymentChannel || 'all' : 'all'
  );
  const [keywordInput, setKeywordInput] = useState(isAdmin ? initialKeyword || '' : '');
  const [keyword, setKeyword] = useState(isAdmin ? initialKeyword || '' : '');
  const [loading, setLoading] = useState(true);

  const [detailOrder, setDetailOrder] = useState(null);
  const [codesOrder, setCodesOrder] = useState(null);

  const [shipTarget, setShipTarget] = useState(null);
  const [shipCarrier, setShipCarrier] = useState('');
  const [shipTrackingNo, setShipTrackingNo] = useState('');
  const [shipRemark, setShipRemark] = useState('');
  const [shipping, setShipping] = useState(false);

  const [cancellingOrderNo, setCancellingOrderNo] = useState(null);
  const paymentService = clientExtensionRegistry.getService('payment');

  const [refundTarget, setRefundTarget] = useState(null);
  const [refundReason, setRefundReason] = useState('');
  const [refundRestock, setRefundRestock] = useState(false);
  const [refunding, setRefunding] = useState(false);

  const limit = 20;

  useEffect(() => {
    if (!isAdmin) return;
    setKeywordInput(initialKeyword || '');
    setKeyword(initialKeyword || '');
    setPaymentChannelFilter(initialPaymentChannel || 'all');
    if (initialKeyword || (initialPaymentChannel && initialPaymentChannel !== 'all')) {
      setStatusFilter('all');
    }
    setPage(1);
  }, [isAdmin, initialKeyword, initialPaymentChannel]);

  const fetchOrders = useCallback(
    async (
      targetPage = page,
      status = statusFilter,
      paymentChannel = paymentChannelFilter,
      searchKeyword = keyword
    ) => {
      setLoading(true);
      try {
        const res = await shopApi.getOrders({
          page: targetPage,
          limit,
          scope: isAdmin ? 'all' : 'mine',
          ...(status && status !== 'all' ? { status } : {}),
          ...(isAdmin && paymentChannel && paymentChannel !== 'all' ? { paymentChannel } : {}),
          ...(isAdmin && searchKeyword ? { keyword: searchKeyword } : {}),
        });
        setOrders(res.items || []);
        setTotal(res.total || 0);
      } catch (error) {
        toast.error(error.message || '获取商城订单失败');
      } finally {
        setLoading(false);
      }
    },
    [page, statusFilter, paymentChannelFilter, keyword, isAdmin]
  );

  useEffect(() => {
    fetchOrders(page, statusFilter, paymentChannelFilter, keyword);
  }, [page, statusFilter, paymentChannelFilter, keyword, fetchOrders]);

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
      fetchOrders(page, statusFilter, paymentChannelFilter, keyword);
    } catch (error) {
      toast.error(error.message || '发货失败');
    } finally {
      setShipping(false);
    }
  };

  const handleConfirmRefund = async () => {
    if (!refundTarget) return;
    setRefunding(true);
    try {
      const res = await shopApi.admin.refundOrder(refundTarget.orderNo, {
        reason: refundReason.trim() || '管理员商城退款',
        restock: refundRestock,
      });
      if (res?.alreadyRefunded) {
        toast.info('该订单已完成退款');
      } else if (res?.asyncPending) {
        toast.success(
          '已向支付渠道提交原路退款申请，渠道完成后将自动回收商品权益',
          paymentEnabled && res?.paymentOrderNo
            ? {
                action: {
                  label: '查看支付单',
                  onClick: () =>
                    router.push(buildAdminPaymentOrderHref({ keyword: res.paymentOrderNo })),
                },
              }
            : undefined
        );
      } else if (refundTarget.paymentChannel === PAYMENT_CHANNELS.EXTERNAL_PAYMENT) {
        toast.success('原路退款成功，已自动处理权益回收');
      } else {
        toast.success('退款成功，已冲正资金流水并处理权益回收');
      }
      setRefundTarget(null);
      setRefundReason('');
      setRefundRestock(false);
      fetchOrders(page, statusFilter, paymentChannelFilter, keyword);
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
      render: (val, row) => {
        const isLedgerOrder = row.paymentChannel === PAYMENT_CHANNELS.LEDGER;
        return (
          <OrderLinkedNumbers
            orderNo={val}
            paymentOrderNo={row.paymentOrderNo}
            paymentHref={
              isAdmin && paymentEnabled && row.paymentOrderNo
                ? buildAdminPaymentOrderHref({ keyword: row.paymentOrderNo })
                : null
            }
            ledgerTransactionId={isAdmin ? row.ledgerTransactionId : null}
            ledgerHref={
              isAdmin && ledgerEnabled && row.ledgerTransactionId
                ? buildAdminLedgerTxHref({ keyword: `#${row.ledgerTransactionId}` })
                : null
            }
            ledgerFallbackLabel={isAdmin && ledgerEnabled && isLedgerOrder ? '查看资金流水' : null}
            ledgerFallbackHref={
              isAdmin && ledgerEnabled && isLedgerOrder
                ? buildAdminLedgerTxHref({ keyword: val })
                : null
            }
          />
        );
      },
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
            <div className="text-xs text-muted-foreground">{getItemTypeLabel(row.itemType)}</div>
          </div>
        </div>
      ),
    },
    {
      key: 'orderType',
      label: '类型',
      render: (val, row) => {
        if (val === ORDER_TYPES.GIFT) {
          const isReceiver = isGiftReceiver(row, user, isAdmin);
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
            {val === ORDER_TYPES.ADMIN_GRANT ? '发放' : '购买'}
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
                {(row.orderType === ORDER_TYPES.GIFT || row.orderType === ORDER_TYPES.ADMIN_GRANT) && (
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
              if (row.orderType !== ORDER_TYPES.GIFT) return <span className="text-xs text-muted-foreground">自用</span>;
              const isReceiver = isGiftReceiver(row, user, isAdmin);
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
        const amountParts = formatOrderAmountParts(val ?? row.totalAmount ?? 0, row);
        return (
          <div className="space-y-0.5">
            <div className="text-sm font-medium tabular-nums">
              {amountParts.isFree ? (
                <span className="text-xs text-muted-foreground">{amountParts.formattedValue}</span>
              ) : amountParts.isFiat ? (
                <span>{amountParts.formattedValue}</span>
              ) : (
                <>
                  {amountParts.formattedValue}
                  {amountParts.unitLabel && (
                    <>
                      {' '}
                      <span className="text-xs text-muted-foreground">
                        {amountParts.unitLabel}
                      </span>
                    </>
                  )}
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
        const hasCodes = Array.isArray(row.codes) && row.codes.length > 0;
        const canAdminRefund =
          isAdmin &&
          row.paymentChannel !== PAYMENT_CHANNELS.ADMIN_GRANT &&
          [ORDER_STATUSES.AWAITING_FULFILLMENT, ORDER_STATUSES.FULFILLED].includes(row.status);
        const canCancelPending =
          !isAdmin &&
          row.status === ORDER_STATUSES.PENDING &&
          row.paymentChannel === PAYMENT_CHANNELS.EXTERNAL_PAYMENT &&
          Boolean(row.paymentOrderNo) &&
          Boolean(paymentService?.api?.cancelOrder);
        const canShip =
          isAdmin &&
          row.fulfillmentMode === FULFILLMENT_MODES.ASYNC_MANUAL &&
          (row.status === ORDER_STATUSES.AWAITING_FULFILLMENT ||
            (row.status === ORDER_STATUSES.FULFILLED && Boolean(row.shippedAt)));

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

            {hasCodes && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs gap-1"
                onClick={() => setCodesOrder(row)}
              >
                <KeyRound className="h-3.5 w-3.5" />
                查看卡密
              </Button>
            )}

            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs gap-1"
              onClick={() => setDetailOrder(row)}
            >
              <Eye className="h-3.5 w-3.5" />
              详情
            </Button>

            {canShip && (
              <Button
                variant={row.status === ORDER_STATUSES.AWAITING_FULFILLMENT ? 'default' : 'outline'}
                size="sm"
                className="h-7 px-2.5 text-xs gap-1"
                onClick={() => openShipDialog(row)}
              >
                <Truck className="h-3.5 w-3.5" />
                {row.status === ORDER_STATUSES.AWAITING_FULFILLMENT ? '发货' : '改物流'}
              </Button>
            )}

            {canAdminRefund && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs gap-1"
                onClick={() => {
                  setRefundTarget(row);
                  setRefundReason('');
                  setRefundRestock(false);
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                退款
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-4">
      <OrderListToolbar
        statusValue={statusFilter}
        onStatusChange={(v) => {
          setStatusFilter(v);
          setPage(1);
        }}
        statusOptions={SHOP_STATUS_OPTIONS}
        showAdminFilters={isAdmin}
        channelValue={paymentChannelFilter}
        onChannelChange={(v) => {
          setPaymentChannelFilter(v);
          setPage(1);
        }}
        channelOptions={SHOP_CHANNEL_OPTIONS}
        keywordInput={keywordInput}
        onKeywordInputChange={setKeywordInput}
        activeKeyword={keyword}
        onSearchSubmit={() => {
          setPage(1);
          setKeyword(keywordInput.trim());
        }}
        onSearchClear={() => {
          setKeywordInput('');
          setKeyword('');
          setPage(1);
        }}
        searchPlaceholder="搜索商城单号 / 支付单号"
        onRefresh={() => fetchOrders(page, statusFilter, paymentChannelFilter, keyword)}
      />

      <DataTable
        columns={columns}
        data={orders}
        loading={loading}
        pagination={{ page, limit, total, onPageChange: setPage }}
        emptyMessage="暂无商城订单记录"
      />

      <ShopOrderCodesDialog order={codesOrder} onClose={() => setCodesOrder(null)} />

      <ShopOrderDetailDialog
        order={detailOrder}
        onClose={() => setDetailOrder(null)}
        isAdmin={isAdmin}
        currentUser={user}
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
          restock={refundRestock}
          onRestockChange={setRefundRestock}
          loading={refunding}
          onSubmit={handleConfirmRefund}
        />
      )}
    </div>
  );
}
