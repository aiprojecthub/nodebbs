'use client';

import { FormDialog } from '@/components/common/FormDialog';
import { ExternalRefundNotice } from '@/components/common/AdminOrderPrimitives';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import CopyButton from '@/components/common/CopyButton';
import Link from '@/components/common/Link';
import Time from '@/components/common/Time';
import UserAvatar from '@/components/user/UserAvatar';
import { isExtensionEnabled } from '@/extensions';
import { buildAdminLedgerTxHref, buildAdminPaymentOrderHref } from '@/lib/commerce';
import { cn } from '@/lib/utils';
import { ItemTypeIcon } from '@/extensions/shop/components/shared/ItemTypeIcon';
import {
  ITEM_TYPES,
  FULFILLMENT_MODES,
  getItemTypeLabel,
  getFulfillmentModeLabel,
} from '@/extensions/shop/utils/itemTypes';
import {
  ORDER_STATUSES,
  ORDER_TYPES,
  PAYMENT_CHANNELS,
  ORDER_STATUS_META,
  CHANNEL_LABELS,
  FORM_FIELD_LABELS,
  parseJsonObject,
  isFreeGrantOrder,
  isGiftReceiver,
  getOrderTypeLabel,
  formatOrderAmount,
  getUsageGuideFromSnapshot,
  formatCodesForCopy,
  getBuyerFormEntries,
  formatBuyerFormForCopy,
  hasShippingInfo,
  hasRenderableAvatarFrame,
  resolveOrderDurationLabel,
  formatUserLabel,
} from '@/extensions/shop/utils/orderHelpers';

function DetailRow({ label, value, mono = false, copyValue = null }) {
  return (
    <div className="flex items-start justify-between gap-4 text-xs">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <div className="flex items-center justify-end gap-1.5 min-w-0 text-right">
        <span className={cn('break-all font-medium', mono && 'font-mono')}>
          {value}
        </span>
        {copyValue && (
          <CopyButton
            value={copyValue}
            variant="ghost"
            size="icon"
            className="h-5 w-5 shrink-0 text-muted-foreground hover:text-foreground"
            iconSize="h-3 w-3"
          />
        )}
      </div>
    </div>
  );
}

/**
 * 共享卡密与使用说明渲染区块（独立卡密弹窗与统一订单详情弹窗共用）
 */
function OrderCodesSection({ codes, usageGuide, compact = false }) {
  if (!codes.length) {
    return (
      <div className="text-center py-6 text-sm text-muted-foreground">
        暂无可展示的卡密凭证
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {usageGuide && (
        <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground whitespace-pre-wrap">
          <div className="font-medium text-foreground mb-1">使用说明</div>
          {usageGuide}
        </div>
      )}

      <div className="space-y-2">
        {codes.map((d, idx) => (
          <div
            key={`${d.code}-${idx}`}
            className="rounded-lg border border-border bg-card p-3 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={cn(
                  'font-mono font-semibold break-all select-all',
                  compact ? 'text-xs' : 'text-sm',
                )}
              >
                {d.code}
              </span>
              <CopyButton value={d.code} variant="outline" size="sm" className="h-7 px-2 text-xs shrink-0">
                {({ copied }) => (copied ? '已复制' : '复制')}
              </CopyButton>
            </div>
            {d.secret && (
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="font-mono break-all">附加信息：{d.secret}</span>
                <CopyButton value={d.secret} variant="ghost" size="sm" className="h-6 px-1.5 text-[11px] shrink-0">
                  {({ copied }) => (copied ? '已复制' : '复制')}
                </CopyButton>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * 订单卡密直接展示对话框（零额外请求，直接读取订单内已发放的卡密列表）
 */
export function ShopOrderCodesDialog({ order, onClose }) {
  const codes = Array.isArray(order?.codes) ? order.codes : [];
  const snapshot = parseJsonObject(order?.itemSnapshot);
  const usageGuide = getUsageGuideFromSnapshot(snapshot);

  return (
    <FormDialog
      open={!!order}
      onOpenChange={(open) => !open && onClose()}
      title="订单卡密 / 凭证"
      description={order ? `订单号：${order.orderNo} · ${order.itemName}` : ''}
      footer={
        <div className="flex justify-end gap-2 p-6 pt-2">
          {codes.length > 1 && (
            <CopyButton
              value={formatCodesForCopy(codes)}
              variant="outline"
              size="sm"
            >
              {({ copied }) => (copied ? '已复制全部' : '一键复制全部')}
            </CopyButton>
          )}
          <Button size="sm" onClick={onClose}>
            关闭
          </Button>
        </div>
      }
    >
      <div className="py-1">
        <OrderCodesSection codes={codes} usageGuide={usageGuide} />
      </div>
    </FormDialog>
  );
}

/**
 * 统一订单详情对话框（商品快照 + 交易与时间线 + 履约/卡密；管理后台与用户端共用）
 */
export function ShopOrderDetailDialog({ order, onClose, isAdmin = false, currentUser = null }) {
  const snapshot = parseJsonObject(order?.itemSnapshot);
  const snapshotMeta = parseJsonObject(snapshot.metadata);
  const orderMeta = parseJsonObject(order?.metadata);
  const codes = Array.isArray(order?.codes) ? order.codes : [];
  const usageGuide = getUsageGuideFromSnapshot(snapshot);
  const statusMeta = order
    ? (ORDER_STATUS_META[order.status] || { label: order.status, variant: 'outline' })
    : { label: '', variant: 'outline' };

  const isFreeGrant = isFreeGrantOrder(order);
  const unitAmount = order ? (order.settledUnitAmount ?? order.unitPrice ?? 0) : 0;
  const totalAmount = order ? (order.settledTotalAmount ?? order.totalAmount ?? 0) : 0;
  const durationLabel = resolveOrderDurationLabel(order, snapshot, orderMeta);
  const isRenewal = Boolean(order?.fulfillmentReceipt?.previousExpiresAt);
  const isReceiver = isGiftReceiver(order, currentUser, isAdmin);
  const orderTypeLabel = getOrderTypeLabel(order, currentUser, isAdmin);
  const canPreviewAvatarFrame = Boolean(
    order?.itemType === ITEM_TYPES.AVATAR_FRAME && hasRenderableAvatarFrame(snapshot.metadata),
  );

  const noteText =
    order?.giftMessage ||
    (order?.orderType === ORDER_TYPES.ADMIN_GRANT ? orderMeta.reason : null) ||
    null;
  const noteLabel = order?.orderType === ORDER_TYPES.ADMIN_GRANT ? '发放说明' : '赠送留言';
  const hasDifferentRecipient = Boolean(
    order &&
      (order.orderType === ORDER_TYPES.GIFT ||
        order.orderType === ORDER_TYPES.ADMIN_GRANT ||
        (order.recipientUserId && order.recipientUserId !== order.buyerUserId)),
  );
  const isSystemGrant = Boolean(
    order?.orderType === ORDER_TYPES.ADMIN_GRANT &&
      !orderMeta.operatorUserId &&
      order.buyerUserId === order.recipientUserId,
  );
  const buyerFormEntries = getBuyerFormEntries(order?.buyerFormData);
  const showShippingInfo = hasShippingInfo(order?.shippingInfo);

  return (
    <FormDialog
      open={!!order}
      onOpenChange={(open) => !open && onClose()}
      title="订单详情"
      description={order ? `下单时间快照与履约记录 · ${order.orderNo}` : ''}
      maxWidth="sm:max-w-lg"
      footer={
        <div className="flex justify-end gap-2 p-6 pt-3">
          <Button size="sm" onClick={onClose}>
            关闭
          </Button>
        </div>
      }
    >
      {order && (
        <div className="space-y-4 py-1 text-sm">
          {/* 1. 商品快照卡片 */}
          <div className="rounded-lg border border-border bg-muted/25 p-3.5 space-y-3">
            <div className="flex items-start gap-3">
              {canPreviewAvatarFrame ? (
                <div className="h-12 w-12 shrink-0 flex items-center justify-center rounded-md bg-background/80 border border-border/60">
                  <UserAvatar
                    url={currentUser?.avatar}
                    name={currentUser?.name || currentUser?.username || order.itemName}
                    size="md"
                    frameMetadata={snapshot.metadata}
                  />
                </div>
              ) : order.itemImageUrl ? (
                <div className="h-12 w-12 shrink-0 rounded-md bg-background/80 border border-border/60 overflow-hidden flex items-center justify-center">
                  <img
                    src={order.itemImageUrl}
                    alt={order.itemName}
                    className="h-full w-full object-contain"
                  />
                </div>
              ) : (
                <div className="h-12 w-12 shrink-0 rounded-md bg-background/80 border border-border/60 flex items-center justify-center text-muted-foreground">
                  <ItemTypeIcon type={order.itemType} className="h-5 w-5" />
                </div>
              )}

              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-medium text-foreground leading-snug break-words">
                    {order.itemName}
                  </div>
                  {isAdmin && (
                    <span className="font-mono text-[11px] text-muted-foreground shrink-0">
                      #{order.itemId}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="secondary" className="text-[11px] font-normal px-1.5 py-0">
                    {getItemTypeLabel(order.itemType)}
                  </Badge>
                  <Badge variant="outline" className="text-[11px] font-normal px-1.5 py-0">
                    {getFulfillmentModeLabel(order.fulfillmentMode)}
                  </Badge>
                  {durationLabel && (
                    <Badge variant="outline" className="text-[11px] font-normal px-1.5 py-0">
                      有效期：{durationLabel}
                    </Badge>
                  )}
                  {isRenewal && (
                    <Badge variant="secondary" className="text-[11px] font-normal px-1.5 py-0">
                      续期叠加
                    </Badge>
                  )}
                  {isAdmin && snapshotMeta?.badgeId && (
                    <Badge variant="outline" className="text-[11px] font-mono font-normal px-1.5 py-0">
                      勋章 #{snapshotMeta.badgeId}
                    </Badge>
                  )}
                </div>

                {snapshot.description && (
                  <p className="text-xs text-muted-foreground leading-relaxed whitespace-pre-wrap">
                    {snapshot.description}
                  </p>
                )}
              </div>
            </div>

            <div className="border-t border-border/60 pt-2.5 flex items-center justify-between gap-3 text-xs">
              <span className="text-muted-foreground tabular-nums">
                {isFreeGrant
                  ? `数量 × ${order.quantity}`
                  : `单价 ${formatOrderAmount(unitAmount, order)} × ${order.quantity}`}
              </span>
              <span className="font-semibold text-sm text-foreground tabular-nums">
                {formatOrderAmount(totalAmount, order)}
              </span>
            </div>
          </div>

          {/* 2. 交易与时间线 */}
          <div className="rounded-lg border border-border bg-card p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 pb-1">
              <span className="text-xs font-medium text-muted-foreground">订单与交易信息</span>
              <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
            </div>

            <DetailRow label="订单号" value={order.orderNo} mono copyValue={order.orderNo} />
            {order.paymentOrderNo && (
              <DetailRow
                label="支付单号"
                value={
                  isAdmin && isExtensionEnabled('payment') ? (
                    <Link
                      href={buildAdminPaymentOrderHref({ keyword: order.paymentOrderNo })}
                      className="text-primary hover:underline"
                    >
                      {order.paymentOrderNo}
                    </Link>
                  ) : (
                    order.paymentOrderNo
                  )
                }
                mono
                copyValue={order.paymentOrderNo}
              />
            )}
            {isAdmin && isExtensionEnabled('ledger') && (order.ledgerTransactionId || order.paymentChannel === PAYMENT_CHANNELS.LEDGER) && (
              <DetailRow
                label="资金流水"
                value={
                  <Link
                    href={buildAdminLedgerTxHref({
                      keyword: order.ledgerTransactionId
                        ? `#${order.ledgerTransactionId}`
                        : order.orderNo,
                    })}
                    className="text-primary hover:underline"
                  >
                    {order.ledgerTransactionId ? `#${order.ledgerTransactionId}` : '查看资金流水'}
                  </Link>
                }
                mono={Boolean(order.ledgerTransactionId)}
              />
            )}

            <DetailRow label="订单类型" value={orderTypeLabel} />
            <DetailRow
              label="支付方式"
              value={CHANNEL_LABELS[order.paymentChannel] || order.paymentChannel}
            />
            <DetailRow
              label="实付总额"
              value={<span className="tabular-nums">{formatOrderAmount(totalAmount, order)}</span>}
            />

            {isAdmin ? (
              <>
                <DetailRow
                  label={order.orderType === ORDER_TYPES.ADMIN_GRANT ? '操作人' : '买家'}
                  value={
                    isSystemGrant
                      ? '系统'
                      : formatUserLabel(order.buyerName, order.buyerUsername, order.buyerUserId)
                  }
                />
                {hasDifferentRecipient && (
                  <DetailRow
                    label="收件人"
                    value={formatUserLabel(
                      order.recipientName,
                      order.recipientUsername,
                      order.recipientUserId,
                    )}
                  />
                )}
              </>
            ) : (
              order.orderType === ORDER_TYPES.GIFT && (
                <DetailRow
                  label={isReceiver ? '赠送人' : '接收人'}
                  value={
                    isReceiver
                      ? formatUserLabel(order.buyerName, order.buyerUsername, order.buyerUserId)
                      : formatUserLabel(
                          order.recipientName,
                          order.recipientUsername,
                          order.recipientUserId,
                        )
                  }
                />
              )
            )}

            {noteText && <DetailRow label={noteLabel} value={noteText} />}

            {order.status === ORDER_STATUSES.CANCELLED && orderMeta.cancelReason && (
              <DetailRow label="取消原因" value={orderMeta.cancelReason} />
            )}
            {order.status === ORDER_STATUSES.REFUNDED && orderMeta.refundReason && (
              <DetailRow label="退款原因" value={orderMeta.refundReason} />
            )}

            <div className="border-t border-border/60 pt-2 mt-2 space-y-1.5">
              {order.createdAt && (
                <DetailRow label="下单时间" value={<Time date={order.createdAt} />} />
              )}
              {order.shippedAt && (
                <DetailRow label="发货时间" value={<Time date={order.shippedAt} />} />
              )}
              {order.fulfilledAt && (
                <DetailRow label="完成时间" value={<Time date={order.fulfilledAt} />} />
              )}
              {order.status === ORDER_STATUSES.CANCELLED && orderMeta.cancelledAt && (
                <DetailRow label="取消时间" value={<Time date={orderMeta.cancelledAt} />} />
              )}
              {order.refundedAt && (
                <DetailRow label="退款时间" value={<Time date={order.refundedAt} />} />
              )}
            </div>
          </div>

          {/* 3. 卡密与使用说明 */}
          {codes.length > 0 && (
            <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  卡密 / 凭证（共 {codes.length} 条）
                </span>
                {codes.length > 1 && (
                  <CopyButton
                    value={formatCodesForCopy(codes)}
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-xs"
                  >
                    {({ copied }) => (copied ? '已复制全部' : '一键复制全部')}
                  </CopyButton>
                )}
              </div>
              <OrderCodesSection codes={codes} usageGuide={usageGuide} compact />
            </div>
          )}

          {/* 4. 收货/领奖表单与发货回执 */}
          {buyerFormEntries.length > 0 && (
            <div className="rounded-lg border border-border bg-muted/30 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">收货 / 领奖信息</span>
                <CopyButton
                  value={formatBuyerFormForCopy(order.buyerFormData)}
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs"
                >
                  {({ copied }) => (copied ? '已复制' : '一键复制')}
                </CopyButton>
              </div>
              {buyerFormEntries.map(([key, val]) => (
                <DetailRow
                  key={key}
                  label={FORM_FIELD_LABELS[key] || key}
                  value={String(val)}
                />
              ))}
            </div>
          )}

          {showShippingInfo && (
            <div className="rounded-lg border border-border bg-card p-3.5 space-y-2">
              <div className="text-xs font-medium text-muted-foreground">发货 / 履约回执</div>
              {order.shippingInfo.carrier && (
                <DetailRow label="快递 / 渠道" value={order.shippingInfo.carrier} />
              )}
              {order.shippingInfo.trackingNo && (
                <DetailRow
                  label="物流单号"
                  value={order.shippingInfo.trackingNo}
                  mono
                  copyValue={order.shippingInfo.trackingNo}
                />
              )}
              {order.shippingInfo.remark && (
                <DetailRow label="发货备注" value={order.shippingInfo.remark} />
              )}
            </div>
          )}

          {!showShippingInfo &&
            order.fulfillmentMode === FULFILLMENT_MODES.ASYNC_MANUAL &&
            order.status === ORDER_STATUSES.AWAITING_FULFILLMENT && (
              <div className="text-xs text-muted-foreground text-center py-2">
                {isAdmin
                  ? '该订单等待发货，可在列表点击「发货」填写物流或履约回执。'
                  : '商家正在安排发货/发奖，请耐心等待。'}
              </div>
            )}
        </div>
      )}
    </FormDialog>
  );
}

/**
 * 管理员发货 / 修改物流对话框（发货即完成订单）
 */
export function ShopOrderShipDialog({
  target,
  onClose,
  carrier,
  onCarrierChange,
  trackingNo,
  onTrackingNoChange,
  remark,
  onRemarkChange,
  loading,
  onSubmit,
}) {
  const isEditing = Boolean(target?.shippedAt);
  const buyerFormEntries = getBuyerFormEntries(target?.buyerFormData);

  return (
    <FormDialog
      open={!!target}
      onOpenChange={(open) => !open && onClose()}
      title={isEditing ? '修改物流/履约信息' : '订单发货 / 人工履约'}
      description={
        target ? `订单 ${target.orderNo}（${target.itemName} ×${target.quantity}）` : ''
      }
      submitText={isEditing ? '保存修改' : '确认发货并完成'}
      loading={loading}
      onSubmit={onSubmit}
    >
      <div className="space-y-4 py-2">
        {buyerFormEntries.length > 0 && (
          <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">买家填写信息</span>
              <CopyButton
                value={formatBuyerFormForCopy(target.buyerFormData)}
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-xs"
              >
                {({ copied }) => (copied ? '已复制' : '一键复制')}
              </CopyButton>
            </div>
            {buyerFormEntries.map(([key, val]) => (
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
              value={carrier}
              onChange={(e) => onCarrierChange(e.target.value)}
              placeholder="如：顺丰速运 / 站内发放"
              maxLength={60}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="shipTrackingNo">物流单号 / 凭证号</Label>
            <Input
              id="shipTrackingNo"
              value={trackingNo}
              onChange={(e) => onTrackingNoChange(e.target.value)}
              placeholder="如：SF1234567890"
              maxLength={100}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="shipRemark">发货/发奖备注</Label>
          <Textarea
            id="shipRemark"
            value={remark}
            onChange={(e) => onRemarkChange(e.target.value)}
            placeholder="选填：如发奖说明、注意事项等"
            rows={2}
            maxLength={300}
            className="resize-none"
          />
        </div>
      </div>
    </FormDialog>
  );
}

/**
 * 管理员商城订单退款对话框（支持站内余额冲正与外部法币原路全额退款）
 */
export function ShopOrderRefundDialog({
  target,
  onClose,
  reason,
  onReasonChange,
  restock,
  onRestockChange,
  loading,
  onSubmit,
}) {
  const isExternal = target?.paymentChannel === PAYMENT_CHANNELS.EXTERNAL_PAYMENT;
  const totalAmount = target ? (target.settledTotalAmount ?? target.totalAmount ?? 0) : 0;

  return (
    <FormDialog
      open={!!target}
      onOpenChange={(open) => !open && onClose()}
      title={isExternal ? '商城订单原路退款' : '商城订单退款'}
      description={
        target
          ? isExternal
            ? `确认对订单 ${target.orderNo}（${target.itemName}）向原支付渠道全额退回 ${formatOrderAmount(totalAmount, target)} 吗？退款完成后将自动回收已发放权益。`
            : `确认对订单 ${target.orderNo}（${target.itemName}）执行退款吗？将冲正资金流水并回收已发放权益。`
          : ''
      }
      submitText={isExternal ? '确认原路退款' : '确认退款'}
      loading={loading}
      onSubmit={onSubmit}
    >
      <div className="space-y-4 py-2">
        {isExternal && (
          <ExternalRefundNotice
            paymentOrderNo={target?.paymentOrderNo}
            paymentHref={
              isExtensionEnabled('payment') && target?.paymentOrderNo
                ? buildAdminPaymentOrderHref({ keyword: target.paymentOrderNo })
                : null
            }
            description="外部支付退款将调用微信/支付宝原路全额退回（不支持部分退款）。微信渠道可能异步到账，完成后自动更新本单状态并回滚权益。"
          />
        )}
        <div className="space-y-2">
          <Label htmlFor="shopRefundReason">退款原因</Label>
          <Input
            id="shopRefundReason"
            value={reason}
            onChange={(e) => onReasonChange(e.target.value)}
            placeholder="例如：用户误购申请退回"
          />
        </div>
        <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2.5">
          <div className="space-y-0.5">
            <Label htmlFor="shopRefundRestock" className="text-xs font-medium cursor-pointer">
              退回库存 / 卡密重新上架
            </Label>
            <p className="text-[11px] text-muted-foreground">
              开启后将恢复商品库存或将卡密放回可用池（卡密若已被使用请保持关闭）
            </p>
          </div>
          <Switch
            id="shopRefundRestock"
            checked={restock}
            onCheckedChange={onRestockChange}
          />
        </div>
      </div>
    </FormDialog>
  );
}
