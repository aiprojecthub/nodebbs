'use client';

import { useState } from 'react';
import { confirm } from '@/components/common/ConfirmPopover';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader } from '@/components/common/PageHeader';
import { ShoppingCart, Plus, ReceiptText } from 'lucide-react';
import { shopApi } from '@/lib/api';
import { toast } from 'sonner';
import { useShopItems } from '@/extensions/shop/hooks/useShopItems';
import { ShopItemTable } from '@/extensions/shop/components/admin/ShopItemTable';
import { ShopItemFormDialog } from '@/extensions/shop/components/admin/ShopItemFormDialog';
import { ShopCodePoolDialog } from '@/extensions/shop/components/admin/ShopCodePoolDialog';
import { ShopGrantDialog } from '@/extensions/shop/components/admin/ShopGrantDialog';
import { ShopOrdersTable } from '@/extensions/shop/components/shared/ShopOrdersTable';
import { useDefaultCurrencyName } from '@/extensions/ledger/contexts/LedgerContext';

export default function AdminShopPage() {
  const currencyName = useDefaultCurrencyName();
  const [activeTab, setActiveTab] = useState('items');
  const [showDialog, setShowDialog] = useState(false);
  const [dialogMode, setDialogMode] = useState('create'); // 'create' or 'edit'
  const [selectedItem, setSelectedItem] = useState(null);
  const [codePoolItem, setCodePoolItem] = useState(null);
  const [grantItem, setGrantItem] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [page, setPage] = useState(1);
  const limit = 20;

  const { items, total, loading, refetch } = useShopItems({ page, limit, isAdmin: true });

  const openCreateDialog = () => {
    setSelectedItem(null);
    setDialogMode('create');
    setShowDialog(true);
  };

  const openEditDialog = (item) => {
    setSelectedItem(item);
    setDialogMode('edit');
    setShowDialog(true);
  };

  const handleSubmit = async (formData) => {
    setSubmitting(true);
    try {
      const submitData = {
        ...formData,
        price: Number.isFinite(Number(formData.price)) ? parseInt(formData.price, 10) : 0,
        stock: formData.stock === null || formData.stock === '' ? null : parseInt(formData.stock, 10),
        displayOrder: Number.isFinite(Number(formData.displayOrder)) ? parseInt(formData.displayOrder, 10) : 0,
      };

      if (dialogMode === 'create') {
        await shopApi.admin.createItem(submitData);
        toast.success('商品创建成功');
      } else {
        await shopApi.admin.updateItem(selectedItem.id, submitData);
        toast.success('商品更新成功');
      }
      setShowDialog(false);
      refetch();
    } catch (err) {
      console.error(`${dialogMode === 'create' ? '创建' : '更新'}商品失败:`, err);
      toast.error(err.message || '操作失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteClick = async (e, item) => {
    const confirmed = await confirm(e, {
      title: '确认删除',
      description: (
        <>
          确定要删除商品 "{item.name}" 吗？
          <br />
          <span className="text-destructive font-medium">
            注意：如果已有用户购买该商品，将无法删除，建议下架而不是删除。
          </span>
        </>
      ),
      confirmText: '删除',
      variant: 'destructive',
    });

    if (!confirmed) return;

    try {
      await shopApi.admin.deleteItem(item.id);
      toast.success('商品删除成功');
      refetch();
    } catch (err) {
      console.error('删除商品失败:', err);
      toast.error(err.message || '删除失败');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="商城管理"
        description={`管理${currencyName}商城的商品与订单记录`}
      />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="items" className="gap-1.5">
              <ShoppingCart className="h-4 w-4" />
              商品管理
            </TabsTrigger>
            <TabsTrigger value="orders" className="gap-1.5">
              <ReceiptText className="h-4 w-4" />
              订单记录
            </TabsTrigger>
          </TabsList>

          {activeTab === 'items' && (
            <Button size="sm" onClick={openCreateDialog}>
              <Plus className="h-4 w-4" />
              新建商品
            </Button>
          )}
        </div>

        <TabsContent value="items" className="mt-4">
          <ShopItemTable
            items={items}
            loading={loading}
            pagination={{
              page,
              total,
              limit,
              onPageChange: setPage,
            }}
            onEdit={openEditDialog}
            onDelete={handleDeleteClick}
            onManageCodes={(item) => setCodePoolItem(item)}
            onGrant={(item) => setGrantItem(item)}
          />
        </TabsContent>

        <TabsContent value="orders" className="mt-4">
          <ShopOrdersTable isAdmin={true} />
        </TabsContent>
      </Tabs>

      {/* Create/Edit Dialog */}
      <ShopItemFormDialog
        open={showDialog}
        onOpenChange={setShowDialog}
        mode={dialogMode}
        initialData={selectedItem}
        onSubmit={handleSubmit}
        submitting={submitting}
      />

      {/* Code Pool Management Dialog */}
      <ShopCodePoolDialog
        open={!!codePoolItem}
        onOpenChange={(open) => !open && setCodePoolItem(null)}
        item={codePoolItem}
        onChanged={refetch}
      />

      {/* Admin Grant Item Dialog */}
      <ShopGrantDialog
        open={!!grantItem}
        onOpenChange={(open) => !open && setGrantItem(null)}
        item={grantItem}
        onGranted={refetch}
      />
    </div>
  );
}
