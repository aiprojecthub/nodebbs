import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { formatFen } from '@/lib/commerce';
import { cn } from '@/lib/utils';
import UserAvatar from '@/components/user/UserAvatar';
import { useAuth } from '@/contexts/AuthContext';
import { ItemTypeIcon } from '@/extensions/shop/components/shared/ItemTypeIcon';
import { CreditsBadge } from '@/extensions/ledger/components/common/CreditsBadge';
import {
  ITEM_TYPES,
  getItemTypeLabel,
  resolveItemFiatPriceFen,
  itemSupportsDuration,
  isItemAlreadyOwned,
} from '@/extensions/shop/utils/itemTypes';

/**
 * 商城商品卡片（上图下文布局，点击主体查看详情，底部按钮快捷购买/赠送）
 */
export function ShopItemCard({
  item,
  account = null,
  hasExternalPayment = false,
  onSelect,
  onPurchase,
}) {
  const { user } = useAuth();
  const isOutOfStock = item.stock !== null && item.stock <= 0;
  const isOwned = item.owned === true;
  const isOwnedTimed = isOwned && item.ownedPermanent === false;

  const allowLedgerPay = item.allowLedgerPay !== false;
  const fiatPriceFen = resolveItemFiatPriceFen(item, account);
  const supportsDirectFiat = fiatPriceFen > 0 && hasExternalPayment;
  const hasAnyConfiguredPayChannel = allowLedgerPay || supportsDirectFiat;

  const isAlreadyOwned = isItemAlreadyOwned(item);
  const isGiftable = item.isGiftable !== false;

  // 允许未登录用户点击触发登录弹窗，且允许余额不足用户打开购买弹窗查看余额提示、切换法币或赠送好友
  const canOpenBuyDialog = !isOutOfStock && hasAnyConfiguredPayChannel && !isAlreadyOwned;
  const canGift = isGiftable && isAlreadyOwned && !isOutOfStock && hasAnyConfiguredPayChannel;

  const getButtonText = () => {
    if (isOutOfStock) return '售罄';
    if (isAlreadyOwned) return '已拥有';
    if (!hasAnyConfiguredPayChannel) return '暂不可购';
    if (isOwnedTimed) return item.durationDays ? '续期' : '升级永久';
    return '购买';
  };

  const handleCardClick = () => {
    onSelect?.(item);
  };

  const handleCardKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect?.(item);
    }
  };

  const handleActionClick = (e, mode) => {
    e.stopPropagation();
    onPurchase?.(item, mode);
  };

  const handleActionKeyDown = (e) => {
    e.stopPropagation();
  };

  const showDurationBadge = itemSupportsDuration(item.type) && item.durationDays;
  const showLowStockBadge = item.stock !== null && item.stock <= 10 && item.stock > 0;

  return (
    <Card
      role={onSelect ? 'button' : undefined}
      tabIndex={onSelect ? 0 : undefined}
      onClick={onSelect ? handleCardClick : undefined}
      onKeyDown={onSelect ? handleCardKeyDown : undefined}
      aria-label={onSelect ? `查看商品详情：${item.name}` : undefined}
      className={cn(
        'group relative flex flex-col h-full overflow-hidden p-0 gap-0 shadow-sm border-border/60 transition-colors',
        onSelect && 'cursor-pointer hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        isAlreadyOwned && 'opacity-80'
      )}
    >
      {/* 顶部视觉预览区 + 状态角标 */}
      <div className="relative w-full aspect-square bg-muted/25 border-b border-border/40 flex items-center justify-center overflow-hidden p-3 md:p-4">
        {/* 左上角：商品类型与有效期 */}
        <div className="absolute top-2 left-2 z-10 flex flex-wrap items-center gap-1 max-w-[calc(100%-5rem)]">
          <span className="inline-flex items-center gap-1 rounded-md bg-background/85 backdrop-blur-xs border border-border/60 px-1.5 py-0.5 text-[10px] md:text-[11px] font-medium text-muted-foreground">
            <ItemTypeIcon type={item.type} className="h-3 w-3 shrink-0" />
            <span className="truncate">{getItemTypeLabel(item.type)}</span>
          </span>
          {showDurationBadge && (
            <Badge
              variant="outline"
              className="bg-background/85 backdrop-blur-xs text-[10px] md:text-[11px] px-1.5 py-0 h-5 whitespace-nowrap"
            >
              {item.durationDays}天
            </Badge>
          )}
        </div>

        {/* 右上角：持有态 / 库存紧张 / 售罄 */}
        <div className="absolute top-2 right-2 z-10 flex flex-col items-end gap-1">
          {isOutOfStock ? (
            <Badge variant="secondary" className="text-[10px] md:text-[11px] px-1.5 py-0 h-5 whitespace-nowrap">
              已售罄
            </Badge>
          ) : isAlreadyOwned ? (
            <Badge variant="secondary" className="bg-background/90 backdrop-blur-xs text-[10px] md:text-[11px] px-1.5 py-0 h-5 whitespace-nowrap">
              已拥有
            </Badge>
          ) : isOwnedTimed ? (
            <Badge variant="outline" className="bg-background/90 backdrop-blur-xs text-[10px] md:text-[11px] px-1.5 py-0 h-5 whitespace-nowrap">
              限时持有
            </Badge>
          ) : null}
          {showLowStockBadge && (
            <Badge variant="destructive" className="text-[10px] md:text-[11px] px-1.5 py-0 h-5 whitespace-nowrap">
              仅剩 {item.stock}
            </Badge>
          )}
        </div>

        {/* 商品视觉主体 */}
        {item.type === ITEM_TYPES.AVATAR_FRAME ? (
          <div className="flex flex-col items-center justify-center gap-2 pt-3">
            <UserAvatar
              url={user?.avatar}
              name={user?.name || user?.username || item.name}
              size="xl"
              frameMetadata={item.metadata}
            />
            <span className="text-[11px] text-muted-foreground">
              {user ? '实时试戴预览' : '头像框预览'}
            </span>
          </div>
        ) : item.imageUrl ? (
          <img
            src={item.imageUrl}
            alt={item.name}
            className="object-contain max-h-full max-w-full transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <ItemTypeIcon type={item.type} className="h-10 w-10 text-muted-foreground/30" />
        )}
      </div>

      {/* 中间文案区：完整宽度，支持 2 行标题 + 2 行摘要 */}
      <div className="flex-1 flex flex-col p-3 md:p-3.5 pb-2">
        <h3
          className="text-sm md:text-[15px] font-semibold leading-snug text-foreground line-clamp-2 break-words group-hover:text-primary transition-colors"
          title={item.name}
        >
          {item.name}
        </h3>
        <p className="mt-1.5 text-xs text-muted-foreground leading-relaxed line-clamp-2 min-h-[2.25rem] break-words">
          {item.description || '暂无商品说明'}
        </p>
      </div>

      {/* 底部价格与快捷操作 */}
      <div className="px-3 pb-3 pt-2 md:px-3.5 md:pb-3.5 border-t border-border/40 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex flex-col items-start gap-0.5">
          {allowLedgerPay ? (
            <>
              <CreditsBadge
                amount={item.price}
                currencyCode={item.currencyCode}
                variant="default"
              />
              {supportsDirectFiat && (
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  或 ¥{formatFen(fiatPriceFen)} 直购
                </span>
              )}
            </>
          ) : (
            <span className="text-sm md:text-base font-bold text-primary tabular-nums">
              ¥{formatFen(fiatPriceFen)}
            </span>
          )}
        </div>
        {canGift ? (
          <Button
            type="button"
            onClick={(e) => handleActionClick(e, 'gift')}
            onKeyDown={handleActionKeyDown}
            size="sm"
            variant="outline"
            className="w-full sm:w-auto shrink-0 h-8 px-3 text-xs md:text-sm"
          >
            赠送
          </Button>
        ) : (
          <Button
            type="button"
            onClick={(e) => handleActionClick(e, 'buy')}
            onKeyDown={handleActionKeyDown}
            disabled={!canOpenBuyDialog}
            size="sm"
            variant={isAlreadyOwned ? 'outline' : 'default'}
            className="w-full sm:w-auto shrink-0 h-8 px-3 text-xs md:text-sm"
          >
            {getButtonText()}
          </Button>
        )}
      </div>
    </Card>
  );
}
