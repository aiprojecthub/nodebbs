'use client';

import { useState } from 'react';
import {
  Gift,
  Link2,
  Check,
  ShoppingBag,
  ZoomIn,
  X,
  Clock,
  Layers,
  Truck,
  KeyRound,
  Award,
  Sparkles,
  ClipboardList,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import CopyButton from '@/components/common/CopyButton';
import ImagePreview from '@/components/common/ImagePreview';
import Time from '@/components/common/Time';
import UserAvatar from '@/components/user/UserAvatar';
import { useAuth } from '@/contexts/AuthContext';
import { formatFen } from '@/lib/commerce';
import { cn } from '@/lib/utils';
import { ItemTypeIcon } from '@/extensions/shop/components/shared/ItemTypeIcon';
import { CreditsBadge } from '@/extensions/ledger/components/common/CreditsBadge';
import {
  ITEM_TYPES,
  FULFILLMENT_MODES,
  BUYER_FORM_PRESETS,
  getItemTypeLabel,
  getFulfillmentModeLabel,
  resolveItemFiatPriceFen,
  itemSupportsDuration,
  isItemAlreadyOwned,
} from '@/extensions/shop/utils/itemTypes';

const FULFILLMENT_HINTS = {
  [FULFILLMENT_MODES.INSTANT_INVENTORY]: '购买后立即存入「我的物品」，可随时在个人中心佩戴或卸下。',
  [FULFILLMENT_MODES.INSTANT_GRANT]: '购买后自动解锁对应勋章，可在「我的勋章」中展示。',
  [FULFILLMENT_MODES.CODE_DELIVERY]: '购买后自动发放专属卡密，可在支付成功弹窗或购买记录中查看并复制。',
  [FULFILLMENT_MODES.ASYNC_MANUAL]: '下单后由管理员安排发货或人工发奖，可在购买记录中查看物流与履约进度。',
};

const FULFILLMENT_ICONS = {
  [FULFILLMENT_MODES.INSTANT_INVENTORY]: Sparkles,
  [FULFILLMENT_MODES.INSTANT_GRANT]: Award,
  [FULFILLMENT_MODES.CODE_DELIVERY]: KeyRound,
  [FULFILLMENT_MODES.ASYNC_MANUAL]: Truck,
};

/**
 * 商品详情弹窗（精致单栏橱窗布局：顶部展示舞台 + 无框清爽信息流 + 吸底收银栏）
 */
export function ShopItemDetailDialog({
  open,
  onOpenChange,
  item,
  loading = false,
  account = null,
  hasExternalPayment = false,
  onPurchase,
}) {
  const { user } = useAuth();
  const [imagePreviewOpen, setImagePreviewOpen] = useState(false);

  const shareUrl =
    item && typeof window !== 'undefined'
      ? `${window.location.origin}/profile/shop?item=${item.id}`
      : '';

  const isOutOfStock = Boolean(item && item.stock !== null && item.stock <= 0);
  const isOwned = item?.owned === true;
  const isOwnedTimed = isOwned && item?.ownedPermanent === false;
  const isAlreadyOwned = isItemAlreadyOwned(item);
  const isGiftable = item?.isGiftable !== false;

  const allowLedgerPay = item?.allowLedgerPay !== false;
  const fiatPriceFen = resolveItemFiatPriceFen(item, account);
  const supportsDirectFiat = fiatPriceFen > 0 && hasExternalPayment;
  const hasAnyConfiguredPayChannel = allowLedgerPay || supportsDirectFiat;

  const canBuySelf = Boolean(item && !isOutOfStock && hasAnyConfiguredPayChannel && !isAlreadyOwned);
  const canGift = Boolean(item && isGiftable && !isOutOfStock && hasAnyConfiguredPayChannel);

  const getBuyButtonText = () => {
    if (isOutOfStock) return '已售罄';
    if (isAlreadyOwned) return '已永久拥有';
    if (!hasAnyConfiguredPayChannel) return '暂不可购';
    if (isOwnedTimed) return item?.durationDays ? '立即续期' : '升级永久';
    return '立即购买';
  };

  const buyerFormLabel =
    item?.buyerFormType && item.buyerFormType !== 'none'
      ? BUYER_FORM_PRESETS[item.buyerFormType]?.label || null
      : null;

  const fulfillmentLabel = item ? getFulfillmentModeLabel(item.fulfillmentMode) : null;
  const fulfillmentHint = item ? FULFILLMENT_HINTS[item.fulfillmentMode] : null;
  const FulfillmentIcon = (item && FULFILLMENT_ICONS[item.fulfillmentMode]) || Sparkles;
  const showImageZoom = Boolean(item && item.type !== ITEM_TYPES.AVATAR_FRAME && item.imageUrl);

  // 提炼精简行内元信息（无重复、无凑数项）
  const metaItems = [];
  if (item) {
    if (itemSupportsDuration(item.type)) {
      metaItems.push({
        key: 'duration',
        icon: Clock,
        label: item.durationDays ? `有效期 ${item.durationDays} 天` : '永久有效',
      });
    }
    metaItems.push({
      key: 'stock',
      icon: Layers,
      label:
        item.stock === null
          ? '库存充足'
          : item.stock <= 0
            ? '已售罄'
            : item.stock <= 10
              ? `仅剩 ${item.stock} 件`
              : `剩余 ${item.stock} 件`,
      danger: item.stock !== null && item.stock <= 10,
    });
    if (isGiftable) {
      metaItems.push({
        key: 'gift',
        icon: Gift,
        label: '支持赠送',
      });
    }
    if (buyerFormLabel) {
      metaItems.push({
        key: 'form',
        icon: ClipboardList,
        label: `需填${buyerFormLabel}`,
      });
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          showCloseButton={false}
          className="sm:max-w-lg rounded-2xl flex flex-col p-0 gap-0 overflow-hidden border-border/70 shadow-xl"
          style={{ maxHeight: 'calc(100dvh - 2rem)' }}
        >
          {/* 无障碍说明（标题在主体区由 DialogTitle 直接呈现） */}
          {!item && <DialogTitle className="sr-only">商品详情</DialogTitle>}
          <DialogDescription className="sr-only">
            {item ? `查看「${item.name}」的完整说明与购买方式` : '正在加载商品详情'}
          </DialogDescription>

          {/* 顶部全出血展示舞台 */}
          <div className="relative shrink-0 h-52 sm:h-56 w-full bg-linear-to-b from-muted/55 via-muted/30 to-muted/15 border-b border-border/50 flex items-center justify-center overflow-hidden px-6 py-5">
            {/* 左上角：类型胶囊 + 持有/售罄状态 */}
            <div className="absolute top-3.5 left-3.5 z-10 flex flex-wrap items-center gap-1.5 max-w-[calc(100%-6.5rem)]">
              {item ? (
                <>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-background/85 backdrop-blur-md border border-border/60 px-2.5 py-1 text-xs font-medium text-foreground/85 shadow-2xs">
                    <ItemTypeIcon type={item.type} className="h-3.5 w-3.5 text-primary shrink-0" />
                    <span className="truncate">{getItemTypeLabel(item.type)}</span>
                  </span>
                  {isOutOfStock ? (
                    <Badge variant="secondary" className="rounded-full bg-background/90 backdrop-blur-md px-2.5 py-0.5 text-xs font-medium">
                      已售罄
                    </Badge>
                  ) : isAlreadyOwned ? (
                    <Badge variant="secondary" className="rounded-full bg-background/90 backdrop-blur-md px-2.5 py-0.5 text-xs font-medium">
                      已永久拥有
                    </Badge>
                  ) : isOwnedTimed ? (
                    <Badge variant="outline" className="rounded-full bg-background/90 backdrop-blur-md px-2.5 py-0.5 text-xs font-medium">
                      限时持有中
                    </Badge>
                  ) : null}
                </>
              ) : (
                <Skeleton className="h-6 w-20 rounded-full" />
              )}
            </div>

            {/* 右上角：复制链接 + 关闭按钮 */}
            <div className="absolute top-3.5 right-3.5 z-10 flex items-center gap-1.5">
              {item && shareUrl && (
                <CopyButton
                  value={shareUrl}
                  variant="ghost"
                  size="icon"
                  aria-label="复制商品链接"
                  title="复制商品链接"
                  className="h-8 w-8 rounded-full bg-background/80 hover:bg-background text-muted-foreground hover:text-foreground border border-border/60 backdrop-blur-md shadow-2xs transition-colors active:scale-[0.96]"
                  onCopy={() => toast.success('商品链接已复制')}
                >
                  {({ copied }) =>
                    copied ? (
                      <Check className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <Link2 className="h-3.5 w-3.5" />
                    )
                  }
                </CopyButton>
              )}
              <button
                type="button"
                onClick={() => onOpenChange?.(false)}
                aria-label="关闭"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-background/80 hover:bg-background text-muted-foreground hover:text-foreground border border-border/60 backdrop-blur-md shadow-2xs transition-colors active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* 中央视觉主体 */}
            {loading && !item ? (
              <Skeleton className="h-28 w-28 rounded-2xl" />
            ) : item ? (
              item.type === ITEM_TYPES.AVATAR_FRAME ? (
                <div className="flex flex-col items-center justify-center gap-3 pt-4">
                  <div className="relative flex items-center justify-center">
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 -m-4 rounded-full bg-primary/8 blur-2xl pointer-events-none"
                    />
                    <UserAvatar
                      url={user?.avatar}
                      name={user?.name || user?.username || item.name}
                      size="xl"
                      className="h-24 w-24 text-2xl relative"
                      frameMetadata={item.metadata}
                    />
                  </div>
                  <span className="text-[11px] text-muted-foreground">
                    {user ? '当前头像实时试戴' : '头像框佩戴预览'}
                  </span>
                </div>
              ) : showImageZoom ? (
                <button
                  type="button"
                  onClick={() => setImagePreviewOpen(true)}
                  className="group relative flex items-center justify-center h-full w-full cursor-zoom-in focus-visible:outline-none"
                  aria-label="点击查看大图"
                >
                  <img
                    src={item.imageUrl}
                    alt={item.name}
                    className="max-h-40 sm:max-h-44 max-w-full object-contain rounded-lg transition-transform duration-300 group-hover:scale-105"
                  />
                  <span className="absolute bottom-0 right-0 inline-flex items-center gap-1 rounded-full bg-background/85 backdrop-blur-md border border-border/60 px-2 py-0.5 text-[11px] text-muted-foreground opacity-85 group-hover:opacity-100 transition-opacity shadow-2xs">
                    <ZoomIn className="h-3 w-3" />
                    查看大图
                  </span>
                </button>
              ) : (
                <div className="flex h-24 w-24 items-center justify-center rounded-2xl bg-background/70 border border-border/50">
                  <ItemTypeIcon type={item.type} className="h-11 w-11 text-muted-foreground/45" />
                </div>
              )
            ) : null}
          </div>

          {/* 中间无框信息流主体（可滚动） */}
          <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
            {loading && !item ? (
              <div className="space-y-4">
                <Skeleton className="h-6 w-2/3" />
                <div className="flex gap-3">
                  <Skeleton className="h-4 w-16" />
                  <Skeleton className="h-4 w-16" />
                  <Skeleton className="h-4 w-16" />
                </div>
                <div className="space-y-2 pt-1">
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-5/6" />
                  <Skeleton className="h-4 w-2/3" />
                </div>
              </div>
            ) : item ? (
              <div className="space-y-4">
                {/* 标题 + 行内元信息条 */}
                <div className="space-y-2.5">
                  <DialogTitle className="text-lg sm:text-xl font-bold leading-snug tracking-tight text-foreground break-words text-balance">
                    {item.name}
                  </DialogTitle>

                  <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-muted-foreground">
                    {metaItems.map((meta) => {
                      const Icon = meta.icon;
                      return (
                        <span
                          key={meta.key}
                          className={cn(
                            'inline-flex items-center gap-1 tabular-nums',
                            meta.danger && 'text-destructive font-medium'
                          )}
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0 opacity-75" />
                          <span>{meta.label}</span>
                        </span>
                      );
                    })}
                    {isOwnedTimed && item.ownedExpiresAt && (
                      <span className="inline-flex items-center gap-1 text-primary font-medium tabular-nums">
                        <Time date={item.ownedExpiresAt} fromNow />
                        到期
                      </span>
                    )}
                  </div>
                </div>

                {/* 完整商品说明（无边框直接排版） */}
                <div className="text-sm leading-relaxed text-foreground/85 text-pretty">
                  {item.description?.trim() ? (
                    <p className="whitespace-pre-wrap break-words">{item.description}</p>
                  ) : (
                    <p className="text-muted-foreground">暂无商品说明</p>
                  )}
                </div>

                {/* 极简交付提示 */}
                {fulfillmentHint && (
                  <div className="pt-3.5 border-t border-border/50 flex items-start gap-2 text-xs text-muted-foreground leading-relaxed">
                    <FulfillmentIcon className="h-3.5 w-3.5 shrink-0 mt-0.5 opacity-75" />
                    <span>
                      <span className="font-medium text-foreground/80">{fulfillmentLabel}</span>
                      <span className="mx-1.5 opacity-50">·</span>
                      {fulfillmentHint}
                    </span>
                  </div>
                )}
              </div>
            ) : null}
          </div>

          {/* 底部一体式收银栏：左价格，右购买/赠送 */}
          {item && (
            <div className="shrink-0 px-6 py-4 border-t border-border/60 bg-muted/20 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex flex-col gap-0.5">
                {!hasAnyConfiguredPayChannel ? (
                  <span className="text-xs font-medium text-destructive">
                    暂未启用可用支付渠道
                  </span>
                ) : allowLedgerPay ? (
                  <>
                    <CreditsBadge
                      amount={item.price}
                      currencyCode={item.currencyCode}
                      variant="default"
                      className="text-sm w-fit"
                    />
                    {supportsDirectFiat && (
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        或 ¥{formatFen(fiatPriceFen)} 在线直购
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-lg font-bold text-primary tabular-nums leading-tight">
                    ¥{formatFen(fiatPriceFen)}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 sm:shrink-0">
                {canGift && (
                  <Button
                    type="button"
                    variant={isAlreadyOwned ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => onPurchase?.(item, 'gift')}
                    className={cn(
                      'h-9 px-4 active:scale-[0.96] transition-transform',
                      isAlreadyOwned ? 'flex-1 sm:flex-initial' : 'shrink-0'
                    )}
                  >
                    <Gift className="h-4 w-4" />
                    {isAlreadyOwned ? '赠送好友' : '赠送'}
                  </Button>
                )}
                {(!isAlreadyOwned || !canGift) && (
                  <Button
                    type="button"
                    size="sm"
                    variant={isAlreadyOwned ? 'outline' : 'default'}
                    disabled={!canBuySelf}
                    onClick={() => onPurchase?.(item, 'buy')}
                    className="h-9 px-5 flex-1 sm:flex-initial active:scale-[0.96] transition-transform"
                  >
                    <ShoppingBag className="h-4 w-4" />
                    {getBuyButtonText()}
                  </Button>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {showImageZoom && (
        <ImagePreview
          open={imagePreviewOpen}
          onOpenChange={setImagePreviewOpen}
          images={[{ src: item.imageUrl, alt: item.name }]}
        />
      )}
    </>
  );
}
