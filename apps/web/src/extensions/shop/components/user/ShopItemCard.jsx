import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ItemTypeIcon } from '@/extensions/shop/components/shared/ItemTypeIcon';
import { CreditsBadge } from '../../../ledger/components/common/CreditsBadge';
import {
  FULFILLMENT_MODES,
  resolveItemFiatPriceFen,
  getItemSaleStatus,
} from '@/extensions/shop/utils/itemTypes';

/**
 * 带有购买按钮的单个商品卡片
 */
export function ShopItemCard({
  item,
  userBalance,
  account = null,
  hasExternalPayment = false,
  onPurchase,
  isAuthenticated,
}) {
  const isOutOfStock = item.stock !== null && item.stock <= 0;
  const saleStatus = getItemSaleStatus(item);
  const isUpcoming = saleStatus === 'upcoming';
  const isEnded = saleStatus === 'ended';

  const fulfillmentMode = item.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY;
  const isInventoryMode = fulfillmentMode === FULFILLMENT_MODES.INSTANT_INVENTORY;
  const consumeType = item.consumeType || 'non_consumable';
  const isNonConsumable = isInventoryMode && consumeType === 'non_consumable';
  const isOwned = item.owned === true;
  const ownedCount = item.ownedCount || 0;
  const purchasedCount = item.purchasedCount || 0;

  // 定价通道计算（修复法币直购商品因站内余额不足无法点击购买的现网 Bug）
  const allowLedgerPay = item.allowLedgerPay !== false;
  const fiatPriceFen = resolveItemFiatPriceFen(item, account);
  const supportsDirectFiat = fiatPriceFen > 0 && hasExternalPayment;
  const canAffordLedger = allowLedgerPay && userBalance !== null && userBalance >= item.price;
  const hasAnyPayChannel = canAffordLedger || supportsDirectFiat;

  // 持有/限购资格判断
  const isAlreadyOwned = isNonConsumable && isOwned;
  const isMaxOwned =
    isInventoryMode && !isNonConsumable && item.maxOwn !== null && ownedCount >= item.maxOwn;
  const isMaxPurchased =
    item.maxPurchasePerUser !== null &&
    item.maxPurchasePerUser !== undefined &&
    purchasedCount >= item.maxPurchasePerUser;
  const isOwnedOrMaxed = isAlreadyOwned || isMaxOwned || isMaxPurchased;
  const isGiftable = item.isGiftable !== false;

  // 自用购买资格
  const canBuy =
    isAuthenticated &&
    !isOutOfStock &&
    !isUpcoming &&
    !isEnded &&
    hasAnyPayChannel &&
    !isOwnedOrMaxed;

  // 赠送入口：已拥有/已达持有上限（但未达累计限购）且商品允许赠送、在售且有库存
  const canGift =
    isGiftable &&
    (isAlreadyOwned || isMaxOwned) &&
    !isMaxPurchased &&
    isAuthenticated &&
    !isOutOfStock &&
    !isUpcoming &&
    !isEnded;

  const getButtonText = () => {
    if (isUpcoming) return '即将开售';
    if (isEnded) return '已结束';
    if (isOutOfStock) return '售罄';
    if (isMaxPurchased) return '已达限购';
    if (isAlreadyOwned) return '已拥有';
    if (isMaxOwned) return '持有上限';
    if (!allowLedgerPay && !hasExternalPayment) return '暂不可购';
    return '购买';
  };

  return (
    <Card className={`shadow-sm hover:border-primary/30 flex flex-col h-full border-border/50 ${isAlreadyOwned ? 'opacity-75' : ''}`}>
      <CardHeader className="p-3 md:p-6 space-y-1 md:space-y-1.5 pb-0">
        <div className="flex items-start justify-between min-w-0 gap-2">
          <div className="flex items-center gap-1.5 md:gap-2 min-w-0 flex-1">
            <div className="hidden md:block">
              <ItemTypeIcon type={item.type} />
            </div>
            <CardTitle className="text-sm md:text-lg font-bold truncate leading-tight w-full" title={item.name}>
              {item.name}
            </CardTitle>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {isUpcoming && (
              <Badge variant="outline" className="text-[10px] md:text-xs px-1 h-5 md:h-auto whitespace-nowrap">
                未开售
              </Badge>
            )}
            {isEnded && (
              <Badge variant="secondary" className="text-[10px] md:text-xs px-1 h-5 md:h-auto whitespace-nowrap">
                已结束
              </Badge>
            )}
            {isAlreadyOwned && (
              <Badge variant="secondary" className="text-[10px] md:text-xs px-1 h-5 md:h-auto whitespace-nowrap">
                已拥有
              </Badge>
            )}
            {isInventoryMode && !isNonConsumable && ownedCount > 0 && (
              <Badge variant="secondary" className="text-[10px] md:text-xs px-1 h-5 md:h-auto whitespace-nowrap">
                已有 ×{ownedCount}
              </Badge>
            )}
            {item.maxPurchasePerUser && (
              <Badge variant="outline" className="text-[10px] md:text-xs px-1 h-5 md:h-auto whitespace-nowrap">
                限购 {purchasedCount}/{item.maxPurchasePerUser}
              </Badge>
            )}
            {item.stock !== null && item.stock <= 10 && item.stock > 0 && (
              <Badge variant="destructive" className="text-[10px] md:text-xs px-1 h-5 md:h-auto whitespace-nowrap">
                仅 {item.stock}
              </Badge>
            )}
          </div>
        </div>
        <CardDescription className="text-xs md:text-sm line-clamp-1 md:line-clamp-2 min-h-0 md:min-h-10">
          {item.description || '暂无描述'}
        </CardDescription>
      </CardHeader>

      <CardContent className="flex-1 p-3 md:p-6 pt-2 md:pt-0 flex items-center justify-center">
        {item.imageUrl ? (
          <div className="relative w-full aspect-square flex items-center justify-center rounded-lg bg-muted/20">
            <img
              src={item.imageUrl}
              alt={item.name}
              className="object-contain max-h-full transition-transform duration-300 hover:scale-110"
            />
          </div>
        ) : (
          <div className="w-full aspect-square bg-muted/10 rounded-lg flex items-center justify-center">
            <ItemTypeIcon type={item.type} className="h-8 w-8 text-muted-foreground/30" />
          </div>
        )}
      </CardContent>

      <CardFooter className="p-3 md:p-6 pt-0 flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div className="w-full md:w-auto flex flex-col items-center md:items-start gap-0.5">
          {allowLedgerPay ? (
            <>
              <CreditsBadge
                amount={item.price}
                currencyCode={item.currencyCode}
                variant="default"
                className="scale-90 md:scale-100 origin-left"
              />
              {supportsDirectFiat && (
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  或 ¥{(fiatPriceFen / 100).toFixed(2)} 直购
                </span>
              )}
            </>
          ) : (
            <span className="text-base md:text-lg font-bold text-primary tabular-nums">
              ¥{(fiatPriceFen / 100).toFixed(2)}
            </span>
          )}
        </div>
        {canGift ? (
          <Button
            onClick={() => onPurchase(item, 'gift')}
            size="sm"
            variant="outline"
            className="w-full md:w-auto h-8 md:h-10 text-xs md:text-sm"
          >
            赠送
          </Button>
        ) : (
          <Button
            onClick={() => onPurchase(item, 'buy')}
            disabled={!canBuy}
            size="sm"
            variant={isOwnedOrMaxed ? 'outline' : 'default'}
            className="w-full md:w-auto h-8 md:h-10 text-xs md:text-sm"
          >
            {getButtonText()}
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
