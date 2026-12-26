import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import Link from '@/components/common/Link';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Loader2, Check, X, Medal, Gift } from 'lucide-react';
import { cn } from '@/lib/utils';
import UserAvatar from '@/components/user/UserAvatar';
import { useAuth } from '@/contexts/AuthContext';
import { ItemTypeIcon } from '@/extensions/shop/components/shared/ItemTypeIcon';
import { ITEM_TYPES, getItemTypeLabel, isItemExpired } from '@/extensions/shop/utils/itemTypes';
import Time from '@/components/common/Time';

/**
 * 用户背包物品卡片（上图下文布局，与商城卡片保持一致）
 */
export function ItemInventoryCard({ item, onEquip, onUnequip, actioning }) {
  const { user } = useAuth();
  const expired = isItemExpired(item.expiresAt);

  const giftMeta = (() => {
    try {
      if (!item.metadata) return null;
      const meta = typeof item.metadata === 'string' ? JSON.parse(item.metadata) : item.metadata;
      return meta?.fromUserId ? meta : null;
    } catch {
      return null;
    }
  })();

  const renderActionButton = () => {
    if (expired) return null;

    if (item.itemType === ITEM_TYPES.BADGE) {
      return (
        <Link href="/profile/badges" className="w-full">
          <Button
            className="w-full h-8 text-xs md:text-sm"
            variant="secondary"
            size="sm"
          >
            <Medal className="h-3.5 w-3.5" />
            查看
          </Button>
        </Link>
      );
    }

    if (item.itemType === ITEM_TYPES.AVATAR_FRAME) {
      return (
        <Button
          className="w-full h-8 text-xs md:text-sm"
          variant={item.isEquipped ? 'outline' : 'default'}
          size="sm"
          onClick={() => (item.isEquipped ? onUnequip(item.id) : onEquip(item.id))}
          disabled={actioning}
        >
          {actioning ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span className="md:inline hidden">{item.isEquipped ? '卸下中...' : '装备中...'}</span>
              <span className="md:hidden inline">...</span>
            </>
          ) : item.isEquipped ? (
            <>
              <X className="h-3.5 w-3.5" />
              卸下
            </>
          ) : (
            <>
              <Check className="h-3.5 w-3.5" />
              装备
            </>
          )}
        </Button>
      );
    }

    return null;
  };

  return (
    <Card
      className={cn(
        'group flex flex-col h-full overflow-hidden p-0 gap-0 shadow-sm hover:border-primary/40 border-border/60 transition-colors',
        item.isEquipped && 'border-primary/50 ring-1 ring-primary/20',
        expired && 'opacity-60 grayscale'
      )}
    >
      {/* 顶部视觉预览区 + 状态角标 */}
      <div
        className={cn(
          'relative w-full aspect-square border-b flex items-center justify-center overflow-hidden p-3 md:p-4',
          item.isEquipped ? 'bg-primary/5 border-primary/15' : 'bg-muted/25 border-border/40'
        )}
      >
        <div className="absolute top-2 left-2 z-10">
          <span className="inline-flex items-center gap-1 rounded-md bg-background/85 backdrop-blur-xs border border-border/60 px-1.5 py-0.5 text-[10px] md:text-[11px] font-medium text-muted-foreground">
            <ItemTypeIcon type={item.itemType} className="h-3 w-3 shrink-0" />
            <span className="truncate">{getItemTypeLabel(item.itemType)}</span>
          </span>
        </div>

        <div className="absolute top-2 right-2 z-10 flex flex-col items-end gap-1">
          {item.isEquipped && (
            <Badge className="bg-primary text-[10px] md:text-[11px] px-1.5 py-0 h-5 whitespace-nowrap">
              <Check className="h-2.5 w-2.5 mr-0.5" />
              已装备
            </Badge>
          )}
          {expired && (
            <Badge variant="destructive" className="text-[10px] md:text-[11px] px-1.5 py-0 h-5 whitespace-nowrap">
              已过期
            </Badge>
          )}
        </div>

        {item.itemType === ITEM_TYPES.AVATAR_FRAME ? (
          <UserAvatar
            url={user?.avatar}
            name={user?.name || user?.username || item.itemName}
            size="xl"
            frameMetadata={item.itemMetadata}
          />
        ) : item.itemImageUrl ? (
          <img
            src={item.itemImageUrl}
            alt={item.itemName}
            className="object-contain max-h-full max-w-full transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <ItemTypeIcon type={item.itemType} className="h-10 w-10 text-muted-foreground/30" />
        )}
      </div>

      {/* 中间文案区 */}
      <div className="flex-1 flex flex-col p-3 md:p-3.5 pb-2">
        <h3
          className="text-sm md:text-[15px] font-semibold leading-snug text-foreground line-clamp-2 break-words"
          title={item.itemName}
        >
          {item.itemName}
        </h3>
        <p className="mt-1.5 text-xs text-muted-foreground leading-relaxed line-clamp-2 min-h-[2.25rem] break-words">
          {item.itemDescription || getItemTypeLabel(item.itemType)}
        </p>
      </div>

      {/* 底部元信息与操作按钮 */}
      <div className="px-3 pb-3 pt-2 md:px-3.5 md:pb-3.5 border-t border-border/40 flex flex-col gap-2">
        <div className="space-y-1 text-[11px] md:text-xs text-muted-foreground">
          <div className="w-full flex items-center justify-between gap-1 min-h-5">
            <span className="truncate">
              获得：<Time date={item.createdAt} fromNow />
            </span>

            {giftMeta && (
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 shrink-0 text-amber-500 hover:text-amber-600 transition-colors"
                    title="查看礼物详情"
                  >
                    <Gift className="h-3.5 w-3.5" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-64 p-3">
                  <div className="space-y-2">
                    <p className="text-sm font-medium text-amber-600 flex items-center gap-1.5">
                      <Gift className="h-4 w-4" />
                      来自 {giftMeta.fromName || giftMeta.fromUsername || '好友'} 的礼物
                    </p>
                    {giftMeta.message && (
                      <p className="text-sm text-muted-foreground italic bg-muted/50 p-2 rounded break-words">
                        &ldquo;{giftMeta.message}&rdquo;
                      </p>
                    )}
                  </div>
                </PopoverContent>
              </Popover>
            )}
          </div>

          {item.expiresAt && (
            <div className="w-full flex items-center justify-between gap-1">
              <span>有效期至：</span>
              <span className={cn('truncate', expired && 'text-destructive')}>
                {expired ? '已过期' : <Time date={item.expiresAt} fromNow />}
              </span>
            </div>
          )}
        </div>

        {renderActionButton()}
      </div>
    </Card>
  );
}
