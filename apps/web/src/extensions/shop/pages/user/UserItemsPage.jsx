'use client';

import { useState, useEffect } from 'react';
import { Package, ReceiptText } from 'lucide-react';
import { ITEM_TYPES } from '@/extensions/shop/utils/itemTypes';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useUserItems } from '@/extensions/shop/hooks/useUserItems';
import { useItemActions } from '@/extensions/shop/hooks/useItemActions';
import { ItemInventoryGrid } from '@/extensions/shop/components/user/ItemInventoryGrid';
import { ShopOrdersTable } from '@/extensions/shop/components/shared/ShopOrdersTable';
import { useAuth } from '@/contexts/AuthContext';

export default function UserItemsPage() {
  const [activeTab, setActiveTab] = useState('inventory');
  const { updateUser } = useAuth();

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab');
    if (tabParam === 'orders' || tabParam === 'inventory') {
      setActiveTab(tabParam);
    }
  }, []);

  const { items, loading, setItemEquipped, setItemEquippedWithUnequipSameType } = useUserItems({
    type: ITEM_TYPES.AVATAR_FRAME,
  });
  const { equip, unequip, actioningItemId } = useItemActions();

  const handleEquip = async (userItemId) => {
    const item = items.find((i) => i.id === userItemId);
    await equip(userItemId, (response) => {
      setItemEquippedWithUnequipSameType(userItemId, item?.itemType);
      if (response.avatarFrame !== undefined) {
        updateUser({ avatarFrame: response.avatarFrame });
      }
    });
  };

  const handleUnequip = async (userItemId) => {
    await unequip(userItemId, (response) => {
      setItemEquipped(userItemId, false);
      if (response.avatarFrame !== undefined) {
        updateUser({ avatarFrame: response.avatarFrame });
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="relative overflow-hidden rounded-2xl bg-muted/30 border border-border/50 p-6">
        <div className="relative z-10 flex flex-col md:flex-row items-center md:items-start text-center md:text-left justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-foreground flex items-center justify-center md:justify-start gap-3">
              <span className="p-2 rounded-lg bg-primary/10 text-primary">
                <Package className="h-5 w-5" />
              </span>
              我的道具
            </h1>
            <p className="text-muted-foreground text-sm md:text-base max-w-lg">
              管理您的专属装扮与商城订单记录。
            </p>
          </div>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="inventory" className="gap-1.5">
            <Package className="h-4 w-4" />
            我的装扮
          </TabsTrigger>
          <TabsTrigger value="orders" className="gap-1.5">
            <ReceiptText className="h-4 w-4" />
            购买记录
          </TabsTrigger>
        </TabsList>

        <TabsContent value="inventory" className="mt-4">
          <ItemInventoryGrid
            items={items}
            onEquip={handleEquip}
            onUnequip={handleUnequip}
            actioningItemId={actioningItemId}
            loading={loading}
            itemType={ITEM_TYPES.AVATAR_FRAME}
          />
        </TabsContent>

        <TabsContent value="orders" className="mt-4">
          <ShopOrdersTable isAdmin={false} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
