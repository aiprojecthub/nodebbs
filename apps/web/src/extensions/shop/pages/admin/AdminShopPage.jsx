'use client';

import { useState, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { confirm } from '@/components/common/ConfirmPopover';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader } from '@/components/common/PageHeader';
import { ShoppingCart, Plus, ReceiptText } from 'lucide-react';
import { shopApi } from '@/extensions/shop/api';
import { toast } from 'sonner';
import { useShopItems } from '@/extensions/shop/hooks/useShopItems';
import { ITEM_STATUS_FILTERS } from '@/extensions/shop/utils/itemTypes';
import { ShopItemTable } from '@/extensions/shop/components/admin/ShopItemTable';
import { ShopItemFormDialog } from '@/extensions/shop/components/admin/ShopItemFormDialog';
import { ShopCodePoolDialog } from '@/extensions/shop/components/admin/ShopCodePoolDialog';
import { ShopGrantDialog } from '@/extensions/shop/components/admin/ShopGrantDialog';
import { ShopOrdersTable } from '@/extensions/shop/components/shared/ShopOrdersTable';
import { useDefaultCurrencyName } from '@/extensions/ledger/contexts/LedgerContext';

export default function AdminShopPage() {
  const currencyName = useDefaultCurrencyName();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get('tab');
  const keywordParam = searchParams.get('keyword') || '';
  const paymentChannelParam = searchParams.get('paymentChannel') || 'all';

  const [activeTab, setActiveTab] = useState(() =>
    tabParam === 'orders' || tabParam === 'items' ? tabParam : 'items'
  );

  useEffect(() => {
    if (tabParam === 'orders' || tabParam === 'items') {
      setActiveTab(tabParam);
    }
  }, [tabParam]);
  const [showDialog, setShowDialog] = useState(false);
  const [dialogMode, setDialogMode] = useState('create'); // 'create' or 'edit'
  const [selectedItem, setSelectedItem] = useState(null);
  const [codePoolItem, setCodePoolItem] = useState(null);
  const [grantItem, setGrantItem] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [togglingItemId, setTogglingItemId] = useState(null);
  const [statusFilter, setStatusFilter] = useState(ITEM_STATUS_FILTERS.ALL);
  const [page, setPage] = useState(1);
  const limit = 20;

  const { items, total, loading, refetch } = useShopItems({
    status: statusFilter,
    page,
    limit,
    isAdmin: true,
  });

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

  const handleToggleActive = async (item) => {
    setTogglingItemId(item.id);
    try {
      await shopApi.admin.updateItem(item.id, { isActive: !item.isActive });
      toast.success(item.isActive ? `「${item.name}」已下架（老用户仍可正常持有与佩戴）` : `「${item.name}」已重新上架`);
      refetch();
    } catch (err) {
      console.error('切换商品上下架状态失败:', err);
      toast.error(err.message || '状态更新失败');
    } finally {
      setTogglingItemId(null);
    }
  };

  const handleDeleteClick = async (e, item) => {
    const confirmed = await confirm(e, {
      title: '确认删除商品',
      description: `确定要永久删除「${item.name}」吗？该商品暂无任何用户持有或订单记录，删除后不可恢复。`,
      confirmText: '确认删除',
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
        description={`管理${currencyName}商城的商品与商城订单`}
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
              商城订单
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
            filter={{
              value: statusFilter,
              onChange: (val) => {
                setStatusFilter(val);
                setPage(1);
              },
              options: [
                { value: ITEM_STATUS_FILTERS.ALL, label: '全部状态' },
                { value: ITEM_STATUS_FILTERS.ACTIVE, label: '在售中' },
                { value: ITEM_STATUS_FILTERS.INACTIVE, label: '已下架' },
              ],
            }}
            onEdit={openEditDialog}
            onDelete={handleDeleteClick}
            onToggleActive={handleToggleActive}
            togglingItemId={togglingItemId}
            onManageCodes={(item) => setCodePoolItem(item)}
            onGrant={(item) => setGrantItem(item)}
          />
        </TabsContent>

        <TabsContent value="orders" className="mt-4">
          <ShopOrdersTable
            isAdmin={true}
            initialKeyword={keywordParam}
            initialPaymentChannel={paymentChannelParam}
          />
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
