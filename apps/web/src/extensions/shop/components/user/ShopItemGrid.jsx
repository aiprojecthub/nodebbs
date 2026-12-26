import { Card, CardContent } from '@/components/ui/card';
import { ShoppingCart } from 'lucide-react';
import { ShopItemCard } from './ShopItemCard';

/**
 * Grid layout of shop items
 */
export function ShopItemGrid({
  items,
  accounts = [],
  paymentProviders = [],
  onSelectItem,
  onPurchase,
  isAuthenticated,
  loading,
}) {
  const hasExternalPayment = Array.isArray(paymentProviders) && paymentProviders.length > 0;

  if (loading) {
    return (
      <div className="grid grid-cols-2 gap-3 md:gap-4 md:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="aspect-[3/4] rounded-xl bg-muted/20 animate-pulse border border-border/50" />
        ))}
      </div>
    );
  }
  if (items.length === 0) {
    return (
      <Card className="shadow-none">
        <CardContent className="text-center py-12">
          <ShoppingCart className="h-12 w-12 text-muted-foreground mx-auto mb-4 opacity-50" />
          <h3 className="text-lg font-medium text-card-foreground mb-2">
            暂无商品
          </h3>
          <p className="text-muted-foreground">
            该分类下暂时没有商品
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-3 md:gap-4 md:grid-cols-3 xl:grid-cols-4">
      {items.map((item) => {
        const account = accounts.find((a) => a.currency.code === item.currencyCode) || null;
        const balance = account?.balance ?? 0;
        return (
          <ShopItemCard
            key={item.id}
            item={item}
            userBalance={balance}
            account={account}
            hasExternalPayment={hasExternalPayment}
            onSelect={onSelectItem}
            onPurchase={onPurchase}
            isAuthenticated={isAuthenticated}
          />
        );
      })}
    </div>
  );
}
