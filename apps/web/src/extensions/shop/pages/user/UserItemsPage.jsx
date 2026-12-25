'use client';

import { useState, useEffect } from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { Package, ReceiptText } from 'lucide-react';
import { toast } from 'sonner';
import { ITEM_TYPES } from '@/extensions/shop/utils/itemTypes';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useUserItems } from '@/extensions/shop/hooks/useUserItems';
import { useItemActions } from '@/extensions/shop/hooks/useItemActions';
import { ItemInventoryGrid } from '@/extensions/shop/components/user/ItemInventoryGrid';
import { ShopOrdersTable } from '@/extensions/shop/components/shared/ShopOrdersTable';
import { clientExtensionRegistry } from '@/extensions/client';
import { useAuth } from '@/contexts/AuthContext';

export default function UserItemsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState(() => (tabParam === 'orders' ? 'orders' : 'inventory'));
  const { updateUser, checkAuth } = useAuth();
  const paymentService = clientExtensionRegistry.getService('payment');
  const PaymentCheckoutDialog = paymentService?.CheckoutDialog;
  const [payDialogOpen, setPayDialogOpen] = useState(false);
  const [activePayOrder, setActivePayOrder] = useState(null);
  const [activePayChannel, setActivePayChannel] = useState(null);
  const [ordersRefreshKey, setOrdersRefreshKey] = useState(0);

  useEffect(() => {
    if (tabParam === 'orders') {
      setActiveTab('orders');
    } else if (tabParam === 'inventory' || searchParams.get('type')) {
      setActiveTab('inventory');
    }
  }, [tabParam, searchParams]);

  const handleTabChange = (nextTab) => {
    setActiveTab(nextTab);
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', nextTab);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  const { items, loading, refetch: refetchItems, setItemEquipped, setItemEquippedWithUnequipSameType } = useUserItems({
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

  const handleResumePending = async (order) => {
    if (!order?.paymentOrderNo || !paymentService?.api?.getCheckoutPayload) return;
    try {
      const res = await paymentService.api.getCheckoutPayload(order.paymentOrderNo);
      if (res?.order?.status === 'paid') {
        toast.success('该订单已完成支付！');
        setOrdersRefreshKey((k) => k + 1);
        refetchItems?.();
        checkAuth?.();
        return;
      }
      if (res?.order && res?.payment) {
        setActivePayOrder(res.order);
        setActivePayChannel(res.payment);
        setPayDialogOpen(true);
      } else {
        setOrdersRefreshKey((k) => k + 1);
      }
    } catch (error) {
      toast.error(error.message || '重新打开收银台失败');
      setOrdersRefreshKey((k) => k + 1);
    }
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

      <Tabs value={activeTab} onValueChange={handleTabChange}>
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
          <ShopOrdersTable
            isAdmin={false}
            refreshKey={ordersRefreshKey}
            onResumePending={paymentService?.api?.getCheckoutPayload ? handleResumePending : null}
          />
        </TabsContent>
      </Tabs>

      {PaymentCheckoutDialog && (
        <PaymentCheckoutDialog
          open={payDialogOpen}
          onOpenChange={setPayDialogOpen}
          order={activePayOrder}
          payment={activePayChannel}
          onSuccess={() => {
            setPayDialogOpen(false);
            setOrdersRefreshKey((k) => k + 1);
            refetchItems?.();
            checkAuth?.();
          }}
          onCancelled={() => {
            setOrdersRefreshKey((k) => k + 1);
          }}
        />
      )}
    </div>
  );
}
