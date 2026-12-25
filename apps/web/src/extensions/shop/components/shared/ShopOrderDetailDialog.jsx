'use client';

import { FormDialog } from '@/components/common/FormDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import CopyButton from '@/components/common/CopyButton';
import Link from '@/components/common/Link';
import Time from '@/components/common/Time';
import UserAvatar from '@/components/user/UserAvatar';
import { isExtensionEnabled } from '@/extensions';
import { buildAdminLedgerTxHref, buildAdminPaymentOrderHref } from '@/lib/commerce';
import { cn } from '@/lib/utils';
import { ItemTypeIcon } from '@/extensions/shop/components/shared/ItemTypeIcon';
import { OrderCodesSection } from '@/extensions/shop/components/shared/ShopOrderCodesDialog';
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
 * 买家收货/领奖表单信息展示块（订单详情与发货弹窗复用）
 */
export function OrderBuyerFormSection({
  buyerFormData,
  title = '收货 / 领奖信息',
  compact = false,
}) {
  const entries = getBuyerFormEntries(buyerFormData);
  if (entries.length === 0) return null;

  return (
    <div
      className={cn(
        'rounded-lg border border-border bg-muted/30',
        compact ? 'p-3 space-y-1.5' : 'p-3.5 space-y-2'
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{title}</span>
        <CopyButton
          value={formatBuyerFormForCopy(buyerFormData)}
          variant="ghost"
          size="sm"
          className="h-6 px-2 text-xs"
        >
          {({ copied }) => (copied ? '已复制' : '一键复制')}
        </CopyButton>
      </div>
      {entries.map(([key, val]) =>
        compact ? (
          <div key={key} className="text-xs flex gap-2">
            <span className="text-muted-foreground shrink-0">
              {FORM_FIELD_LABELS[key] || key}:
            </span>
            <span className="break-all">{String(val)}</span>
          </div>
        ) : (
          <DetailRow
            key={key}
            label={FORM_FIELD_LABELS[key] || key}
            value={String(val)}
          />
        )
      )}
    </div>
  );
}

/**
 * 统一订单详情对话框（商品快照 + 交易与时间线 + 履约/卡密；管理后台与用户端共用）
 */
export function ShopOrderDetailDialog({ order, onClose, isAdmin = false, currentUser = null }) {
  const snapshot = parseJsonObject(order?.itemSnapshot);
  const snapshotMeta = parseJsonObject(snapshot.metadata);
  const orderMeta = parseJsonObject(order?.metadata);
  const codes =
    order?.status === ORDER_STATUSES.REFUNDED
      ? []
      : Array.isArray(order?.codes)
        ? order.codes
        : [];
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
          {codes.length === 0 && order?.codesHiddenForSender && (
            <div className="rounded-lg border border-border bg-muted/20 p-3 text-xs text-muted-foreground">
              卡密已发放至收礼人账号，为保障卡密安全，送礼人侧已隐藏明文凭证。
            </div>
          )}

          {/* 4. 收货/领奖表单与发货回执 */}
          <OrderBuyerFormSection buyerFormData={order.buyerFormData} />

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
