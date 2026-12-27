'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { RotateCcw, XCircle, Ban, QrCode, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import { DataTable } from '@/components/common/DataTable';
import {
  ExternalRefundNotice,
  OrderLinkedNumbers,
  OrderListToolbar,
} from '@/components/common/AdminOrderPrimitives';
import { FormDialog } from '@/components/common/FormDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import Time from '@/components/common/Time';
import { isExtensionEnabled } from '@/extensions';
import { clientExtensionRegistry } from '@/extensions/client';
import { membershipApi } from '@/extensions/membership/api';
import { ORDER_STATUS_META, ACTION_TYPE_LABELS } from '@/extensions/membership/constants';
import {
  formatFen,
  fallbackFormatCurrencyAmount,
  buildAdminLedgerTxHref,
  buildAdminPaymentOrderHref,
} from '@/lib/commerce';
import { cn } from '@/lib/utils';

const PAYMENT_CHANNEL_LABELS = {
  ledger: '站内货币',
  external_payment: '在线支付',
  admin_grant: '后台授予',
  admin_revoke: '后台撤销',
};

const MEMBERSHIP_STATUS_OPTIONS = [
  { value: 'all', label: '全部状态' },
  { value: 'fulfilled', label: '已完成' },
  { value: 'pending', label: '待支付' },
  { value: 'cancelled', label: '已取消' },
  { value: 'refunded', label: '已退款' },
  { value: 'revoked', label: '已撤销' },
];

const MEMBERSHIP_CHANNEL_OPTIONS = [
  { value: 'all', label: '全部方式' },
  { value: 'ledger', label: PAYMENT_CHANNEL_LABELS.ledger },
  { value: 'external_payment', label: PAYMENT_CHANNEL_LABELS.external_payment },
  { value: 'admin_grant', label: PAYMENT_CHANNEL_LABELS.admin_grant },
  { value: 'admin_revoke', label: PAYMENT_CHANNEL_LABELS.admin_revoke },
];

function getOrderReasonNote(row) {
  const meta = row?.metadata;
  if (!meta) return null;
  if (row.actionType === 'admin_revoke' && meta.reason) {
    return { label: '撤销原因', text: meta.reason, isDestructive: true };
  }
  if (row.status === 'revoked' && meta.revokeReason) {
    return { label: '撤回原因', text: meta.revokeReason, isDestructive: true };
  }
  if (row.status === 'refunded' && meta.refundReason) {
    return { label: '退款原因', text: meta.refundReason, isDestructive: false };
  }
  if (row.actionType === 'admin_grant' && meta.reason) {
    return { label: '授予原因', text: meta.reason, isDestructive: false };
  }
  return null;
}

/**
 * 会员订单列表组件（管理后台与个人中心会员页共用，消除两处内联重复）
 * @param {{ isAdmin?: boolean, initialKeyword?: string, initialPaymentChannel?: string, refreshKey?: number, onOrderChanged?: Function }} props
 */
export function MembershipOrdersTable({
  isAdmin = false,
  initialKeyword = '',
  initialPaymentChannel = 'all',
  refreshKey = 0,
  onOrderChanged,
  onResumePending,
}) {
  const router = useRouter();
  const paymentEnabled = isExtensionEnabled('payment');
  const ledgerEnabled = isExtensionEnabled('ledger');
  const ledgerService = clientExtensionRegistry.getService('ledger');
  const paymentService = clientExtensionRegistry.getService('payment');
  const formatAmount = ledgerService?.formatCurrencyAmount || fallbackFormatCurrencyAmount;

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

  const [cancellingOrderNo, setCancellingOrderNo] = useState(null);
  const [refundTarget, setRefundTarget] = useState(null);
  const [refundReason, setRefundReason] = useState('');
  const [refunding, setRefunding] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revoking, setRevoking] = useState(false);

  const limit = isAdmin ? 20 : 10;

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
        const res = await membershipApi.getOrders({
          page: targetPage,
          limit,
          scope: isAdmin ? 'all' : 'mine',
          ...(status && status !== 'all' ? { status } : {}),
          ...(isAdmin && paymentChannel && paymentChannel !== 'all' ? { paymentChannel } : {}),
          ...(isAdmin && searchKeyword ? { keyword: searchKeyword } : {}),
        });
        setOrders(res?.items || []);
        setTotal(res?.total || 0);
      } catch (error) {
        toast.error(error.message || '加载会员订单失败');
      } finally {
        setLoading(false);
      }
    },
    [page, statusFilter, paymentChannelFilter, keyword, isAdmin, limit]
  );

  useEffect(() => {
    fetchOrders(page, statusFilter, paymentChannelFilter, keyword);
  }, [page, statusFilter, paymentChannelFilter, keyword, refreshKey, fetchOrders]);

  const handleCancelPending = async (row) => {
    setCancellingOrderNo(row.orderNo);
    try {
      if (isAdmin) {
        const res = await membershipApi.admin.cancelOrder(row.orderNo);
        if (res?.paymentStatus === 'paid') {
          toast.success('检测到该订单已支付成功，已自动同步完成履约');
        } else {
          toast.success('已关闭待支付订单');
        }
      } else {
        if (!row.paymentOrderNo || !paymentService?.api?.cancelOrder) return;
        const res = await paymentService.api.cancelOrder(row.paymentOrderNo);
        if (res?.order?.status === 'paid') {
          toast.success('检测到该订单已支付成功，会员权益已生效！');
        } else {
          toast.success('已取消待支付订单');
        }
      }
      await fetchOrders(page, statusFilter, paymentChannelFilter, keyword);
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
      const res = await membershipApi.admin.refundOrder(refundTarget.orderNo, refundReason.trim());
      if (res?.alreadyRefunded) {
        toast.info('该订单已完成退款');
      } else if (res?.asyncPending) {
        toast.success(
          '已向支付渠道提交原路退款申请，渠道完成后将自动回退会员时长与角色权限',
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
      } else if (refundTarget.paymentChannel === 'external_payment') {
        toast.success('原路退款成功，已自动回退会员时长并同步角色权限');
      } else {
        toast.success('退款成功，已冲正资金流水并自动回退会员时长与角色权限');
      }
      setRefundTarget(null);
      setRefundReason('');
      await fetchOrders(page, statusFilter, paymentChannelFilter, keyword);
      onOrderChanged?.();
    } catch (error) {
      toast.error(error.message || '退款失败');
    } finally {
      setRefunding(false);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      const res = await membershipApi.admin.revokeOrder(revokeTarget.orderNo, revokeReason.trim());
      if (res?.alreadyRevoked) {
        toast.info('该授予记录已撤回');
      } else {
        toast.success(res?.message || '已撤回该笔后台授予');
      }
      setRevokeTarget(null);
      setRevokeReason('');
      await fetchOrders(page, statusFilter, paymentChannelFilter, keyword);
      onOrderChanged?.();
    } catch (error) {
      toast.error(error.message || '撤回失败');
    } finally {
      setRevoking(false);
    }
  };

  const columns = [
    {
      key: 'orderNo',
      label: '订单号',
      render: (val, row) => {
        const isLedgerOrder = row.paymentChannel === 'ledger';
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
    ...(isAdmin
      ? [
          {
            key: 'user',
            label: '用户',
            render: (_, row) => (
              <div className="text-sm">
                <div className="font-medium">
                  {row.user?.name || row.user?.username || `#${row.userId}`}
                </div>
                {row.user?.username && (
                  <div className="text-xs text-muted-foreground">@{row.user.username}</div>
                )}
              </div>
            ),
          },
        ]
      : []),
    {
      key: 'planSnapshot',
      label: '方案 / 周期',
      render: (snap, row) => {
        const note = getOrderReasonNote(row);
        return (
          <div className="text-sm space-y-0.5">
            <div className="font-medium">{snap?.planName || '-'}</div>
            <div className="text-xs text-muted-foreground">
              {snap?.skuName || (snap?.durationDays ? `${snap.durationDays} 天` : '终身')}
            </div>
            {note && (
              <div
                className={cn(
                  'max-w-[240px] truncate text-[11px]',
                  note.isDestructive ? 'text-destructive/90' : 'text-muted-foreground'
                )}
                title={`${note.label}：${note.text}`}
              >
                {note.label}：{note.text}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'actionType',
      label: '类型',
      render: (val) => (
        <Badge
          variant={val === 'admin_revoke' ? 'destructive' : 'outline'}
          className="text-xs"
        >
          {ACTION_TYPE_LABELS[val] || val}
        </Badge>
      ),
    },
    {
      key: 'settledAmount',
      label: '实付金额',
      render: (val, row) => {
        const channelText = PAYMENT_CHANNEL_LABELS[row.paymentChannel] || row.paymentChannel;
        return (
          <div className="space-y-0.5">
            {row.actionType === 'admin_revoke' ? (
              <div className="text-xs text-destructive">后台手动撤销</div>
            ) : row.paymentChannel === 'admin_grant' || row.settledCurrency === 'FREE' ? (
              <div className="text-xs text-muted-foreground">后台免费授予</div>
            ) : row.settledCurrency === 'CNY' ? (
              <div className="text-sm font-medium tabular-nums">¥{formatFen(val)}</div>
            ) : (
              <div className="text-sm font-medium tabular-nums">
                {formatAmount(val, row.currencyPrecision ?? 0)}{' '}
                <span className="text-xs text-muted-foreground">
                  {row.currencySymbol || row.currencyName || row.settledCurrency}
                </span>
              </div>
            )}
            <div className="text-[11px] text-muted-foreground">{channelText}</div>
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
          <div className="flex flex-col items-start gap-1">
            <Badge variant={meta.variant}>{meta.label}</Badge>
            {isAdmin && row.metadata?.alreadyLifetimeAtFulfill && val === 'fulfilled' && (
              <Badge variant="destructive" className="text-[10px] px-1.5 py-0">
                到账时已是终身·需核退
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
        if (!isAdmin) {
          if (row.status === 'pending' && row.paymentOrderNo) {
            return (
              <div className="flex items-center justify-end gap-1.5">
                {onResumePending && (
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
                {paymentService?.api?.cancelOrder && (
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
                )}
              </div>
            );
          }
          return null;
        }

        if (row.status === 'pending') {
          return (
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2 text-xs gap-1"
              disabled={cancellingOrderNo === row.orderNo}
              onClick={() => handleCancelPending(row)}
            >
              <XCircle className="h-3.5 w-3.5" />
              关闭订单
            </Button>
          );
        }

        const canRefund =
          row.status === 'fulfilled' &&
          row.paymentChannel !== 'admin_grant' &&
          row.paymentChannel !== 'admin_revoke';
        const canRevoke = Boolean(row.canRevoke);

        if (canRevoke) {
          return (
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
          );
        }

        if (!canRefund) return null;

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

  const isExternalRefund = refundTarget?.paymentChannel === 'external_payment';

  return (
    <div className="space-y-4">
      <OrderListToolbar
        statusValue={statusFilter}
        onStatusChange={(v) => {
          setStatusFilter(v);
          setPage(1);
        }}
        statusOptions={MEMBERSHIP_STATUS_OPTIONS}
        showAdminFilters={isAdmin}
        channelValue={paymentChannelFilter}
        onChannelChange={(v) => {
          setPaymentChannelFilter(v);
          setPage(1);
        }}
        channelOptions={MEMBERSHIP_CHANNEL_OPTIONS}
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
        searchPlaceholder="搜索会员单号 / 支付单号 / 用户名"
        onRefresh={() => fetchOrders(page, statusFilter, paymentChannelFilter, keyword)}
      />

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
        emptyMessage={isAdmin ? '暂无会员订单记录' : '暂无会员记录'}
      />

      {isAdmin && (
        <>
          <FormDialog
            open={!!refundTarget}
            onOpenChange={(open) => !open && setRefundTarget(null)}
            title={isExternalRefund ? '会员订单原路退款' : '会员订单退款'}
            description={
              refundTarget
                ? isExternalRefund
                  ? `确认对订单 ${refundTarget.orderNo}（${refundTarget.planSnapshot?.planName || ''}）向原支付渠道全额退回 ¥${formatFen(refundTarget.settledAmount)} 吗？退款完成后将自动回退会员时长与 RBAC 角色。`
                  : `确认对订单 ${refundTarget.orderNo}（${refundTarget.planSnapshot?.planName || ''}）执行退款吗？将冲正站内资金流水并自动回退会员时长与 RBAC 角色。`
                : ''
            }
            submitText={isExternalRefund ? '确认原路退款' : '确认退款'}
            loading={refunding}
            onSubmit={handleConfirmRefund}
          >
            <div className="space-y-4 py-2">
              {refundTarget?.planSnapshot?.durationDays &&
                refundTarget?.fulfilledAt &&
                new Date(refundTarget.fulfilledAt).getTime() +
                  Number(refundTarget.planSnapshot.durationDays) * 86400 * 1000 <
                  Date.now() && (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>
                      注意：该笔订单对应的 {refundTarget.planSnapshot.durationDays} 天周期已早于当前时间（可能已自然到期消耗完毕），请核实后确认是否仍执行全额退款。
                    </span>
                  </div>
                )}
              {isExternalRefund && (
                <ExternalRefundNotice
                  paymentOrderNo={refundTarget?.paymentOrderNo}
                  paymentHref={
                    paymentEnabled && refundTarget?.paymentOrderNo
                      ? buildAdminPaymentOrderHref({ keyword: refundTarget.paymentOrderNo })
                      : null
                  }
                  description="外部支付退款将调用微信/支付宝原路全额退回（不支持部分退款）。微信渠道可能异步到账，完成后自动更新本单状态并回退会员权益。"
                />
              )}
              <div className="space-y-2">
                <Label htmlFor="memberRefundReason">退款原因</Label>
                <Input
                  id="memberRefundReason"
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="例如：用户申请退回"
                  maxLength={200}
                />
              </div>
            </div>
          </FormDialog>

          <FormDialog
            open={!!revokeTarget}
            onOpenChange={(open) => !open && setRevokeTarget(null)}
            title="撤回后台授予记录"
            description={
              revokeTarget
                ? `确认撤回授予单 ${revokeTarget.orderNo}（${revokeTarget.planSnapshot?.planName || ''} · ${revokeTarget.planSnapshot?.skuName || ''}）吗？系统将基于该用户剩余有效订单自动重算有效期与 RBAC 角色（不会误伤用户自购时长）。`
                : ''
            }
            submitText="确认撤回"
            submitClassName="bg-destructive text-white hover:bg-destructive/90"
            loading={revoking}
            onSubmit={handleConfirmRevoke}
          >
            <div className="space-y-2 py-2">
              <Label htmlFor="memberOrderRevokeReason">撤回原因（选填，将展示给用户）</Label>
              <Input
                id="memberOrderRevokeReason"
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                placeholder="例如：误授予回收（留空默认“管理员撤回后台授予”）"
                maxLength={200}
              />
            </div>
          </FormDialog>
        </>
      )}
    </div>
  );
}
