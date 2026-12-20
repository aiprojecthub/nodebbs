'use client';

import { useState, useEffect, useCallback } from 'react';
import { RefreshCw, RotateCcw, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { DataTable } from '@/components/common/DataTable';
import { FormDialog } from '@/components/common/FormDialog';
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
import Time from '@/components/common/Time';
import Link from '@/components/common/Link';
import { clientExtensionRegistry } from '@/extensions/client';
import { membershipApi } from '@/extensions/membership/api';
import { ORDER_STATUS_META, ACTION_TYPE_LABELS } from '@/extensions/membership/constants';
import { formatFen, fallbackFormatCurrencyAmount } from '@/lib/commerce';

/**
 * 会员订单列表组件（管理后台与个人中心会员页共用，消除两处内联重复）
 * @param {{ isAdmin?: boolean, refreshKey?: number, onOrderChanged?: Function }} props
 */
export function MembershipOrdersTable({ isAdmin = false, refreshKey = 0, onOrderChanged }) {
  const ledgerService = clientExtensionRegistry.getService('ledger');
  const paymentService = clientExtensionRegistry.getService('payment');
  const formatAmount = ledgerService?.formatCurrencyAmount || fallbackFormatCurrencyAmount;

  const [orders, setOrders] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);

  const [cancellingOrderNo, setCancellingOrderNo] = useState(null);
  const [refundTarget, setRefundTarget] = useState(null);
  const [refundReason, setRefundReason] = useState('');
  const [refunding, setRefunding] = useState(false);

  const limit = isAdmin ? 20 : 10;

  const fetchOrders = useCallback(
    async (targetPage = page, status = statusFilter) => {
      setLoading(true);
      try {
        const res = await membershipApi.getOrders({
          page: targetPage,
          limit,
          scope: isAdmin ? 'all' : 'mine',
          ...(status && status !== 'all' ? { status } : {}),
        });
        setOrders(res?.items || []);
        setTotal(res?.total || 0);
      } catch (error) {
        toast.error(error.message || '加载会员订单失败');
      } finally {
        setLoading(false);
      }
    },
    [page, statusFilter, isAdmin, limit]
  );

  useEffect(() => {
    fetchOrders(page, statusFilter);
  }, [page, statusFilter, refreshKey, fetchOrders]);

  const handleCancelPending = async (row) => {
    if (!row.paymentOrderNo || !paymentService?.api?.cancelOrder) return;
    setCancellingOrderNo(row.orderNo);
    try {
      await paymentService.api.cancelOrder(row.paymentOrderNo);
      toast.success('已取消待支付订单');
      await fetchOrders(page, statusFilter);
      onOrderChanged?.();
    } catch (error) {
      toast.error(error.message || '取消订单失败');
    } finally {
      setCancellingOrderNo(null);
    }
  };

  const handleConfirmRefund = async () => {
    if (!refundTarget) return;
    setRefunding(true);
    try {
      await membershipApi.admin.refundOrder(refundTarget.orderNo, refundReason.trim());
      toast.success('退款成功，已自动回退会员时长并同步角色权限');
      setRefundTarget(null);
      setRefundReason('');
      await fetchOrders(page, statusFilter);
      onOrderChanged?.();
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
      render: (val) => <span className="font-mono text-xs">{val}</span>,
    },
    ...(isAdmin
      ? [
          {
            key: 'user',
            label: '用户',
            render: (_, row) => (
              <div className="text-sm">
                <div className="font-medium">{row.userName || row.username || `#${row.userId}`}</div>
                {row.username && <div className="text-xs text-muted-foreground">@{row.username}</div>}
              </div>
            ),
          },
        ]
      : []),
    {
      key: 'planSnapshot',
      label: '套餐',
      render: (snap) => (
        <div className="text-sm">
          <div className="font-medium">{snap?.planName || '-'}</div>
          <div className="text-xs text-muted-foreground">
            {snap?.skuName || (snap?.durationDays ? `${snap.durationDays} 天` : '终身')}
          </div>
        </div>
      ),
    },
    {
      key: 'actionType',
      label: '类型',
      render: (val) => (
        <Badge variant="outline" className="text-xs">
          {ACTION_TYPE_LABELS[val] || val}
        </Badge>
      ),
    },
    {
      key: 'settledAmount',
      label: '实付金额',
      render: (val, row) => {
        if (row.paymentChannel === 'admin_grant' || row.settledCurrency === 'FREE') {
          return <span className="text-xs text-muted-foreground">后台免费授予</span>;
        }
        if (row.settledCurrency === 'CNY') {
          return <span className="text-sm font-medium tabular-nums">¥{formatFen(val)}</span>;
        }
        return (
          <span className="text-sm font-medium tabular-nums">
            {formatAmount(val, row.settledCurrencyPrecision ?? 0)}{' '}
            <span className="text-xs text-muted-foreground">
              {row.settledCurrencySymbol || row.settledCurrencyName || row.settledCurrency}
            </span>
          </span>
        );
      },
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
    {
      key: 'actions',
      label: '操作',
      align: 'right',
      render: (_, row) => {
        if (!isAdmin) {
          if (row.status === 'pending' && row.paymentOrderNo && paymentService?.api?.cancelOrder) {
            return (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs gap-1"
                disabled={cancellingOrderNo === row.orderNo}
                onClick={() => handleCancelPending(row)}
              >
                <XCircle className="h-3.5 w-3.5" />
                取消
              </Button>
            );
          }
          return null;
        }

        const canRefund =
          (row.status === 'fulfilled' || row.status === 'needs_manual_review') &&
          row.paymentChannel !== 'admin_grant';

        if (!canRefund) return null;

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
            <SelectItem value="needs_manual_review">需人工复核</SelectItem>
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
        emptyMessage="暂无会员订单记录"
      />

      {isAdmin && (
        <FormDialog
          open={!!refundTarget}
          onOpenChange={(open) => !open && setRefundTarget(null)}
          title="会员订单退款"
          description={
            refundTarget
              ? `确认对订单 ${refundTarget.orderNo}（${refundTarget.planSnapshot?.planName || ''}）执行退款吗？将冲正站内货币流水并自动回退会员时长与 RBAC 角色。`
              : ''
          }
          submitText="确认退款"
          loading={refunding}
          onSubmit={handleConfirmRefund}
        >
          <div className="space-y-2 py-2">
            <Label htmlFor="memberRefundReason">退款原因</Label>
            <Input
              id="memberRefundReason"
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              placeholder="例如：用户申请退回"
              maxLength={200}
            />
          </div>
        </FormDialog>
      )}
    </div>
  );
}
