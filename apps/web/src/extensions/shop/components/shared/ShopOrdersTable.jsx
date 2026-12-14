'use client';

import { useState, useEffect, useCallback } from 'react';
import { RefreshCw, RotateCcw, Gift, ShoppingBag } from 'lucide-react';
import { toast } from 'sonner';
import { DataTable } from '@/components/common/DataTable';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { FormDialog } from '@/components/common/FormDialog';
import Time from '@/components/common/Time';
import Link from '@/components/common/Link';
import { shopApi } from '@/extensions/shop/api';
import { getItemTypeLabel } from '@/extensions/shop/utils/itemTypes';
import { formatCurrencyAmount } from '@/extensions/ledger/utils/formatters';
import { useAuth } from '@/contexts/AuthContext';

const ORDER_STATUS_META = {
  pending: { label: '待支付', variant: 'outline' },
  paid: { label: '已支付', variant: 'default' },
  fulfilled: { label: '已完成', variant: 'default' },
  cancelled: { label: '已取消', variant: 'secondary' },
  refunded: { label: '已退款', variant: 'secondary' },
};

const CHANNEL_LABELS = {
  ledger: '站内余额',
  external_payment: '在线支付',
};

/**
 * 商城订单列表组件（管理后台与个人中心共用）
 * @param {{ isAdmin?: boolean }} props
 */
export function ShopOrdersTable({ isAdmin = false }) {
  const { user } = useAuth();
  const [orders, setOrders] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);

  const [refundTarget, setRefundTarget] = useState(null);
  const [refundReason, setRefundReason] = useState('');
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

  const handleConfirmRefund = async () => {
    if (!refundTarget) return;
    setRefunding(true);
    try {
      await shopApi.admin.refundOrder(refundTarget.orderNo, {
        reason: refundReason.trim() || '管理员商城退款',
      });
      toast.success('退款成功，已收回商品并退还余额');
      setRefundTarget(null);
      setRefundReason('');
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
      key: 'totalAmount',
      label: '金额',
      render: (val, row) => (
        <div className="space-y-0.5">
          <div className="text-sm font-medium tabular-nums">
            {formatCurrencyAmount(val, row.currencyPrecision ?? 0)}{' '}
            <span className="text-xs text-muted-foreground">
              {row.currencySymbol || row.currencyName}
            </span>
          </div>
          <div className="text-[11px] text-muted-foreground">
            {CHANNEL_LABELS[row.paymentChannel] || row.paymentChannel}
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      label: '状态',
      render: (val) => {
        const meta = ORDER_STATUS_META[val] || { label: val, variant: 'outline' };
        return <Badge variant={meta.variant}>{meta.label}</Badge>;
      },
    },
    {
      key: 'createdAt',
      label: '时间',
      render: (val) => <Time date={val} fromNow />,
    },
    ...(isAdmin
      ? [
          {
            key: 'actions',
            label: '操作',
            align: 'right',
            render: (_, row) => {
              if (row.status !== 'fulfilled') return null;
              if (row.paymentChannel === 'external_payment') {
                return (
                  <Link href="/dashboard/payment">
                    <Button variant="ghost" size="sm" className="text-xs">
                      去支付管理退款
                    </Button>
                  </Link>
                );
              }
              return (
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1"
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
        ]
      : []),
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

      {isAdmin && (
        <FormDialog
          open={!!refundTarget}
          onOpenChange={(open) => !open && setRefundTarget(null)}
          title="商城订单退款"
          description={
            refundTarget
              ? `确认对订单 ${refundTarget.orderNo}（${refundTarget.itemName}）执行退款吗？将自动收回用户道具/勋章、归还库存并冲正账本扣款流水。`
              : ''
          }
          submitText="确认退款"
          loading={refunding}
          onSubmit={handleConfirmRefund}
        >
          <div className="space-y-2 py-2">
            <Label htmlFor="shopRefundReason">退款原因</Label>
            <Input
              id="shopRefundReason"
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              placeholder="例如：用户误购申请退回"
            />
          </div>
        </FormDialog>
      )}
    </div>
  );
}
