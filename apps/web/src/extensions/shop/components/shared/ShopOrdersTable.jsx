'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  RotateCcw,
  Gift,
  ShoppingBag,
  Truck,
  Eye,
  KeyRound,
  XCircle,
  QrCode,
  Ban,
} from 'lucide-react';
import { toast } from 'sonner';
import { DataTable } from '@/components/common/DataTable';
import { FormDialog } from '@/components/common/FormDialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
import { ShopOrderCodesDialog } from '@/extensions/shop/components/shared/ShopOrderCodesDialog';
import { ShopOrderDetailDialog } from '@/extensions/shop/components/shared/ShopOrderDetailDialog';
import { ShopOrderShipDialog } from '@/extensions/shop/components/shared/ShopOrderShipDialog';
import { ShopOrderRefundDialog } from '@/extensions/shop/components/shared/ShopOrderRefundDialog';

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
  refreshKey = 0,
  onResumePending = null,
}) {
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
  const [refundTarget, setRefundTarget] = useState(null);
  const [revokeTarget, setRevokeTarget] = useState(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revoking, setRevoking] = useState(false);

  const [cancellingOrderNo, setCancellingOrderNo] = useState(null);
  const paymentService = clientExtensionRegistry.getService('payment');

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
  }, [page, statusFilter, paymentChannelFilter, keyword, refreshKey, fetchOrders]);

  const refreshCurrentOrders = useCallback(() => {
    fetchOrders(page, statusFilter, paymentChannelFilter, keyword);
  }, [fetchOrders, page, statusFilter, paymentChannelFilter, keyword]);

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
        const hasCodes =
          row.status !== ORDER_STATUSES.REFUNDED &&
          Array.isArray(row.codes) &&
          row.codes.length > 0;
        const canAdminRefund =
          isAdmin &&
          row.paymentChannel !== PAYMENT_CHANNELS.ADMIN_GRANT &&
          [ORDER_STATUSES.AWAITING_FULFILLMENT, ORDER_STATUSES.FULFILLED].includes(row.status);
        const canAdminRevoke =
          isAdmin &&
          row.paymentChannel === PAYMENT_CHANNELS.ADMIN_GRANT &&
          row.status === ORDER_STATUSES.FULFILLED;
        const canCancelPending =
          !isAdmin &&
          row.status === ORDER_STATUSES.PENDING &&
          row.paymentChannel === PAYMENT_CHANNELS.EXTERNAL_PAYMENT &&
          Boolean(row.paymentOrderNo) &&
          Boolean(paymentService?.api?.cancelOrder);
        const canResumePending =
          !isAdmin &&
          row.status === ORDER_STATUSES.PENDING &&
          row.paymentChannel === PAYMENT_CHANNELS.EXTERNAL_PAYMENT &&
          Boolean(row.paymentOrderNo) &&
          Boolean(onResumePending);
        const canShip =
          isAdmin &&
          row.fulfillmentMode === FULFILLMENT_MODES.ASYNC_MANUAL &&
          (row.status === ORDER_STATUSES.AWAITING_FULFILLMENT ||
            (row.status === ORDER_STATUSES.FULFILLED && Boolean(row.shippedAt)));

        return (
          <div className="flex items-center justify-end gap-1.5 flex-wrap">
            {canResumePending && (
              <Button
                variant="default"
                size="sm"
                className="h-7 px-2 text-xs gap-1"
                onClick={() => onResumePending(row)}
              >
                <QrCode className="h-3.5 w-3.5" />
                继续支付
              </Button>
            )}
            {canCancelPending && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs gap-1"
                disabled={cancellingOrderNo === row.orderNo}
                onClick={async () => {
                  setCancellingOrderNo(row.orderNo);
                  try {
                    const res = await paymentService.api.cancelOrder(row.paymentOrderNo);
                    if (res?.order?.status === 'paid') {
                      toast.success('检测到该订单已支付成功！');
                    } else {
                      toast.success('已取消待支付订单');
                    }
                    await fetchOrders(page, statusFilter, paymentChannelFilter, keyword);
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
                onClick={() => setShipTarget(row)}
              >
                <Truck className="h-3.5 w-3.5" />
                {row.status === ORDER_STATUSES.AWAITING_FULFILLMENT ? '发货' : '改物流'}
              </Button>
            )}

            {canAdminRevoke && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs gap-1 text-destructive hover:text-destructive"
                onClick={() => {
                  setRevokeTarget(row);
                  setRevokeReason('');
                }}
              >
                <Ban className="h-3.5 w-3.5" />
                撤回
              </Button>
            )}

            {canAdminRefund && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs gap-1"
                onClick={() => setRefundTarget(row)}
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
        searchPlaceholder="搜索商城单号 / 支付单号 / 商品名"
        onRefresh={refreshCurrentOrders}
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
          onSuccess={refreshCurrentOrders}
        />
      )}

      {isAdmin && (
        <ShopOrderRefundDialog
          target={refundTarget}
          onClose={() => setRefundTarget(null)}
          onSuccess={refreshCurrentOrders}
        />
      )}

      {isAdmin && (
        <FormDialog
          open={!!revokeTarget}
          onOpenChange={(open) => !open && setRevokeTarget(null)}
          title="撤回手动发放记录"
          description={
            revokeTarget
              ? `确认撤回发放记录 ${revokeTarget.orderNo}（${revokeTarget.itemName}）吗？系统将基于该用户剩余有效订单自动重算有效期或回收该物品/勋章（不会误伤用户自购时长）。`
              : ''
          }
          submitText="确认撤回"
          submitClassName="bg-destructive text-white hover:bg-destructive/90"
          loading={revoking}
          onSubmit={async () => {
            if (!revokeTarget) return;
            setRevoking(true);
            try {
              const res = await shopApi.admin.revokeOrder(revokeTarget.orderNo, {
                reason: revokeReason.trim(),
              });
              toast.success(res?.message || '已撤回该笔手动发放');
              setRevokeTarget(null);
              setRevokeReason('');
              refreshCurrentOrders();
            } catch (err) {
              toast.error(err.message || '撤回失败');
            } finally {
              setRevoking(false);
            }
          }}
        >
          <div className="space-y-2 py-2">
            <Label htmlFor="shopGrantRevokeReason">撤回原因（选填，将通知用户）</Label>
            <Input
              id="shopGrantRevokeReason"
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
              placeholder="例如：误发回收（留空默认“管理员撤回手动发放”）"
              maxLength={200}
            />
          </div>
        </FormDialog>
      )}
    </div>
  );
}
