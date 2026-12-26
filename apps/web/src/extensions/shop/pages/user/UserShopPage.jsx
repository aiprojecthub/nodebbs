'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { ShoppingCart } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useLedger, useDefaultCurrencyName, DEFAULT_CURRENCY_CODE } from '@/extensions/ledger/contexts/LedgerContext';
import { formatCurrencyAmount } from '@/extensions/ledger/utils/formatters';
import { Button } from '@/components/ui/button';
import { shopApi } from '@/extensions/shop/api';
import { ledgerApi } from '@/extensions/ledger/api';
import { clientExtensionRegistry } from '@/extensions/client';
import { generateIdemKey } from '@/lib/commerce';
import { useShopItems } from '@/extensions/shop/hooks/useShopItems';
import { ItemTypeSelector } from '@/extensions/shop/components/shared/ItemTypeSelector';
import { PurchaseDialog } from '@/extensions/shop/components/user/PurchaseDialog';
import { ShopItemDetailDialog } from '@/extensions/shop/components/user/ShopItemDetailDialog';
import { ItemPurchaseSuccessDialog } from '@/extensions/shop/components/user/ItemPurchaseSuccessDialog';
import { ITEM_TYPES, FULFILLMENT_MODES, isSingleOwnItemType } from '@/extensions/shop/utils/itemTypes';
import { ShopItemGrid } from '@/extensions/shop/components/user/ShopItemGrid';

export default function UserShopPage() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { isAuthenticated, updateUser, openLoginDialog, checkAuth } = useAuth();
  const { isWalletEnabled } = useLedger();
  const currencyName = useDefaultCurrencyName();
  const [itemType, setItemType] = useState('all');
  const [page, setPage] = useState(1);
  const [selectedItem, setSelectedItem] = useState(null);
  const [buyDialogOpen, setBuyDialogOpen] = useState(false);
  const [buyMode, setBuyMode] = useState('buy');
  const [isBuying, setIsBuying] = useState(false);
  const checkoutIdemKeyRef = useRef(null);

  // 商品详情弹窗与 URL ?item=<id> 深链状态
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailItem, setDetailItem] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const detailFetchSeqRef = useRef(0);
  const detailItemRef = useRef(null);
  const itemsRef = useRef([]);
  
  // 勋章解锁状态
  const [unlockedBadge, setUnlockedBadge] = useState(null);
  const [showUnlockDialog, setShowUnlockDialog] = useState(false);
  
  // 购买成功跳转与一键佩戴状态
  const [showViewItemsDialog, setShowViewItemsDialog] = useState(false);
  const [purchasedItem, setPurchasedItem] = useState(null);
  const [purchasedUserItemId, setPurchasedUserItemId] = useState(null);
  const [purchasedCodes, setPurchasedCodes] = useState([]);
  const [equippingNow, setEquippingNow] = useState(false);
  const equipLookupSeqRef = useRef(0);

  const [accounts, setAccounts] = useState([]);
  const [paymentProviders, setPaymentProviders] = useState([]);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [activePayOrder, setActivePayOrder] = useState(null);
  const [activePayChannel, setActivePayChannel] = useState(null);
  const [pendingCheckoutContext, setPendingCheckoutContext] = useState(null);
  const pageSize = 20;
  const { items, total, loading, refetch: refetchItems, setItems } = useShopItems({
    type: itemType,
    page,
    limit: pageSize,
  });
  const totalPages = Math.max(1, Math.ceil((total || 0) / pageSize));
  itemsRef.current = items;
  detailItemRef.current = detailItem;

  const rawItemParam = searchParams.get('item');
  const parsedItemId = rawItemParam ? Number(rawItemParam) : NaN;
  const urlItemId = Number.isInteger(parsedItemId) && parsedItemId > 0 ? parsedItemId : null;

  const updateItemQueryParam = useCallback(
    (nextItemId) => {
      const params = new URLSearchParams(searchParams.toString());
      const currentVal = params.get('item');
      const nextVal = nextItemId ? String(nextItemId) : null;
      if (currentVal === nextVal) return;

      if (nextVal) {
        params.set('item', nextVal);
      } else {
        params.delete('item');
      }
      const nextQuery = params.toString();
      router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams]
  );

  // 监听 URL ?item=<id> 变化：打开详情弹窗并校验/刷新实时库存与持有状态
  useEffect(() => {
    if (!urlItemId) {
      detailFetchSeqRef.current += 1;
      setDetailOpen(false);
      setDetailLoading(false);
      setDetailItem(null);
      if (rawItemParam !== null) {
        updateItemQueryParam(null);
      }
      return;
    }

    const cachedItem =
      (detailItemRef.current?.id === urlItemId ? detailItemRef.current : null) ||
      itemsRef.current.find((entry) => entry.id === urlItemId) ||
      null;

    setDetailOpen(true);
    if (cachedItem) {
      setDetailItem(cachedItem);
      setDetailLoading(false);
    } else {
      setDetailItem(null);
      setDetailLoading(true);
    }

    const seq = ++detailFetchSeqRef.current;
    shopApi
      .getItem(urlItemId)
      .then((freshItem) => {
        if (seq !== detailFetchSeqRef.current) return;
        setDetailItem(freshItem);
        setDetailLoading(false);
        setItems((prevItems) =>
          prevItems.map((entry) => (entry.id === freshItem.id ? { ...entry, ...freshItem } : entry))
        );
      })
      .catch((err) => {
        if (seq !== detailFetchSeqRef.current) return;
        setDetailLoading(false);
        if (!cachedItem) {
          toast.error(err?.message || '商品不存在或已下架');
          setDetailOpen(false);
          setDetailItem(null);
          updateItemQueryParam(null);
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlItemId, isAuthenticated]);
  
  const paymentService = clientExtensionRegistry.getService('payment');
  const PaymentCheckoutDialog = paymentService?.CheckoutDialog;
  const BadgeUnlockDialog = clientExtensionRegistry.getService('badges')?.UnlockDialog;

  const fetchAccounts = async () => {
    try {
      if (isAuthenticated) {
        const data = await ledgerApi.getAccounts();
        setAccounts(data);
      }
    } catch (error) {
       console.error('Failed to fetch accounts', error);
    }
  };

  useEffect(() => {
    fetchAccounts();
    if (paymentService?.api) {
      paymentService.api.getProviders().then((list) => setPaymentProviders(list || [])).catch(() => {});
    }
  }, [isAuthenticated, paymentService]);

  const handleSelectItem = (item) => {
    if (!item?.id) return;
    setDetailItem(item);
    setDetailOpen(true);
    updateItemQueryParam(item.id);
  };

  const handleDetailOpenChange = (nextOpen) => {
    if (!nextOpen) {
      detailFetchSeqRef.current += 1;
      setDetailOpen(false);
      setDetailLoading(false);
      updateItemQueryParam(null);
    }
  };

  const handleBuyClick = (item, mode = 'buy') => {
    if (!isAuthenticated) {
      openLoginDialog?.();
      return;
    }
    checkoutIdemKeyRef.current = generateIdemKey('shop');
    setSelectedItem(item);
    setBuyMode(mode);
    setBuyDialogOpen(true);
  };

  const handlePurchaseFromDetail = (item, mode = 'buy') => {
    handleDetailOpenChange(false);
    handleBuyClick(item, mode);
  };

  const handleBuy = async (data = {}) => {
    if (!selectedItem) return;
    const { isGift, receiverId, message, quantity = 1, paymentProvider, buyerFormData } = data;
    const idemKey = checkoutIdemKeyRef.current || generateIdemKey('shop');
    checkoutIdemKeyRef.current = idemKey;

    setIsBuying(true);
    try {
      // 外部法币直购（支付宝 / 微信支付）
      if (paymentProvider && paymentService?.api) {
        const provObj = paymentProviders.find((p) => p.provider === paymentProvider);
        const scene = paymentService.pickDefaultScene
          ? paymentService.pickDefaultScene(provObj)
          : (provObj?.supportedScenes?.[0] || '');
        if (!scene) {
          toast.error('当前支付方式暂未配置可用支付场景，请更换其他方式');
          return;
        }

        const res = await shopApi.createExternalOrder({
          itemId: selectedItem.id,
          quantity,
          ...(isGift ? { recipientId: receiverId, giftMessage: message } : {}),
          ...(buyerFormData ? { buyerFormData } : {}),
          provider: paymentProvider,
          scene,
          idempotencyKey: idemKey,
          returnUrl: typeof window !== 'undefined' ? window.location.href : undefined,
        });

        checkoutIdemKeyRef.current = null;
        setBuyDialogOpen(false);
        setPendingCheckoutContext({ item: selectedItem, isGift: !!isGift, quantity });
        setActivePayOrder(res.order);
        setActivePayChannel(res.payment);
        setCheckoutOpen(true);
        return;
      }

      if (isGift) {
        await shopApi.giftItem(selectedItem.id, receiverId, message, quantity, {
          idempotencyKey: idemKey,
          buyerFormData,
        });
        toast.success('赠送成功！');
      } else {
        const buyRes = await shopApi.buyItem(selectedItem.id, quantity, {
          idempotencyKey: idemKey,
          buyerFormData,
        });

        // 显示成功反馈（若 badges 扩展已禁用则回退至通用购买成功弹窗）
        if (selectedItem.type === 'badge' && BadgeUnlockDialog) {
          setUnlockedBadge(selectedItem);
          setShowUnlockDialog(true);
          checkAuth?.();
        } else {
          equipLookupSeqRef.current += 1;
          setPurchasedItem(selectedItem);
          setPurchasedUserItemId(buyRes?.item?.id || null);
          setPurchasedCodes(Array.isArray(buyRes?.codes) ? buyRes.codes : []);
          setShowViewItemsDialog(true);
          if (selectedItem.type === 'badge') {
            checkAuth?.();
          }
        }
      }

      checkoutIdemKeyRef.current = null;
      // 关闭购买对话框
      setBuyDialogOpen(false);

      // 刷新余额
      fetchAccounts();

      // 乐观更新：同步更新本地库存、持有量与累计购买量
      if (selectedItem) {
        setItems((prevItems) =>
          prevItems.map((item) => {
            if (item.id === selectedItem.id) {
              const newStock = item.stock !== null ? Math.max(0, item.stock - quantity) : null;
              const isOwnable = isSingleOwnItemType(item.type);
              const isPermanentPurchase = !item.durationDays;
              return {
                ...item,
                stock: newStock,
                ...(!isGift && isOwnable
                  ? {
                      owned: true,
                      ownedPermanent: isPermanentPurchase ? true : item.ownedPermanent === true,
                      ownedCount: 1,
                    }
                  : {}),
              };
            }
            return item;
          })
        );
      }

      setSelectedItem(null);
    } catch (error) {
      // 业务失败时重置幂等键，避免用户修改参数或重试时命中旧键
      checkoutIdemKeyRef.current = generateIdemKey('shop');
      toast.error(error.message || '购买失败');
    } finally {
      setIsBuying(false);
    }
  };

  const defaultAccount = accounts.find((a) => a.currency.code === DEFAULT_CURRENCY_CODE);
  const currentPointsBalance = defaultAccount?.balance || 0;
  const defaultCurrencyPrecision = defaultAccount?.currency?.precision ?? 0;

  return (
    <div className="space-y-6">
      {/* Hero Header - Compact & Theme Consistent */}
      <div className="relative overflow-hidden rounded-2xl bg-muted/30 border border-border/50 p-6">
        <div className="relative z-10 flex flex-col md:flex-row items-center md:items-start text-center md:text-left justify-between gap-6">
          
          <div className="space-y-2 max-w-2xl">
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-foreground flex items-center justify-center md:justify-start gap-3">
              <span className="p-2 rounded-lg bg-primary/10 text-primary">
                 <ShoppingCart className="h-5 w-5" />
              </span>
              {isWalletEnabled ? `${currencyName}商城` : '社区商城'}
            </h1>
            <p className="text-muted-foreground text-sm md:text-base max-w-lg">
              {isWalletEnabled
                ? `探索独家装扮，定制您的个性化形象。使用${currencyName}或在线支付兑换专属商品。`
                : '探索独家装扮与专属权益，定制您的个性化形象。'}
            </p>
          </div>

          {/* 余额卡片 - Compact（仅在账本启用至少一种货币时展示） */}
          {isAuthenticated && isWalletEnabled && (
            <div className="shrink-0 w-full md:w-auto">
               <div className="bg-card/50 backdrop-blur-sm border border-border/50 rounded-xl px-5 py-3 shadow-none min-w-45">
                  <div className="flex flex-col md:items-end items-center gap-1">
                     <span className="text-xs font-medium text-muted-foreground">当前余额</span>
                     <div className="text-2xl font-bold text-foreground flex items-baseline gap-1 tabular-nums">
                        {formatCurrencyAmount(currentPointsBalance, defaultCurrencyPrecision)}
                        <span className="text-xs font-normal text-muted-foreground">{currencyName}</span>
                     </div>
                  </div>
               </div>
            </div>
          )}
        </div>
      </div>

      {/* 商品类型选择器 & 网格 */}
      <ItemTypeSelector
        value={itemType}
        onChange={(nextType) => {
          setItemType(nextType);
          setPage(1);
        }}
        excludedTypes={clientExtensionRegistry.has('badges') ? [] : [ITEM_TYPES.BADGE]}
      >
        <ShopItemGrid
          items={items}
          accounts={accounts}
          paymentProviders={paymentProviders}
          onSelectItem={handleSelectItem}
          onPurchase={handleBuyClick}
          isAuthenticated={isAuthenticated}
          loading={loading}
        />
        {!loading && totalPages > 1 && (
          <div className="flex items-center justify-center gap-3 pt-6">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              上一页
            </Button>
            <span className="text-xs text-muted-foreground tabular-nums">
              第 {page} / {totalPages} 页（共 {total} 件商品）
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              下一页
            </Button>
          </div>
        )}
      </ItemTypeSelector>

      {/* 商品详情弹窗 */}
      <ShopItemDetailDialog
        open={detailOpen}
        onOpenChange={handleDetailOpenChange}
        item={detailItem}
        loading={detailLoading}
        account={
          detailItem
            ? accounts.find((a) => a.currency.code === detailItem.currencyCode) || null
            : null
        }
        hasExternalPayment={Array.isArray(paymentProviders) && paymentProviders.length > 0}
        onPurchase={handlePurchaseFromDetail}
      />

      {/* 购买对话框 */}
      <PurchaseDialog
        open={buyDialogOpen}
        item={selectedItem}
        accounts={accounts}
        paymentProviders={paymentProviders}
        onConfirm={handleBuy}
        onCancel={() => setBuyDialogOpen(false)}
        initialMode={buyMode}
        purchasing={isBuying}
      />

      {/* 支付宝 / 微信直购收银台（按需由 payment 扩展注入） */}
      {PaymentCheckoutDialog && (
        <PaymentCheckoutDialog
          open={checkoutOpen}
          onOpenChange={setCheckoutOpen}
          order={activePayOrder}
          payment={activePayChannel}
          onSuccess={async () => {
            setCheckoutOpen(false);
            const lookupSeq = ++equipLookupSeqRef.current;
            setPurchasedUserItemId(null);
            setPurchasedCodes([]);
            const ctx = pendingCheckoutContext;
            const completedPayOrderNo = activePayOrder?.orderNo || null;
            if (ctx) {
              if (ctx.isGift) {
                toast.success('赠送成功！');
              } else if (ctx.item?.type === 'badge' && BadgeUnlockDialog) {
                setUnlockedBadge(ctx.item);
                setShowUnlockDialog(true);
                checkAuth?.();
              } else if (ctx.item) {
                if (ctx.item.type === ITEM_TYPES.AVATAR_FRAME) {
                  try {
                    const res = await shopApi.getMyItems({ type: ITEM_TYPES.AVATAR_FRAME, limit: 50 });
                    if (lookupSeq === equipLookupSeqRef.current) {
                      const matched = (res?.items || []).find((ui) => ui.itemId === ctx.item.id);
                      if (matched?.id) setPurchasedUserItemId(matched.id);
                    }
                  } catch {
                    // 忽略查背包异常，仍打开成功弹窗
                  }
                } else if (ctx.item.fulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY && completedPayOrderNo) {
                  try {
                    const orderRes = await shopApi.getOrders({ keyword: completedPayOrderNo, limit: 5 });
                    const matchedOrder = (orderRes?.items || []).find(
                      (o) => o.paymentOrderNo === completedPayOrderNo
                    );
                    if (Array.isArray(matchedOrder?.codes)) {
                      setPurchasedCodes(matchedOrder.codes);
                    }
                  } catch {
                    // 忽略查卡密异常，可从订单页查看
                  }
                }
                setPurchasedItem(ctx.item);
                setShowViewItemsDialog(true);
                if (ctx.item.type === 'badge') {
                  checkAuth?.();
                }
              }
            }
            setPendingCheckoutContext(null);
            setSelectedItem(null);
            refetchItems();
            fetchAccounts();
          }}
          onCancelled={() => {
            refetchItems();
          }}
        />
      )}

      {/* 购买成功跳转对话框 */}
      <ItemPurchaseSuccessDialog
        open={showViewItemsDialog}
        onOpenChange={setShowViewItemsDialog}
        item={purchasedItem}
        codes={purchasedCodes}
        equipping={equippingNow}
        onEquipNow={
          purchasedItem?.type === ITEM_TYPES.AVATAR_FRAME && purchasedUserItemId
            ? async () => {
                setEquippingNow(true);
                try {
                  const res = await shopApi.equipItem(purchasedUserItemId);
                  if (res?.avatarFrame !== undefined) {
                    updateUser({ avatarFrame: res.avatarFrame });
                  }
                  toast.success('已立即佩戴新头像框！');
                  setShowViewItemsDialog(false);
                } catch (err) {
                  toast.error(err.message || '佩戴失败');
                } finally {
                  setEquippingNow(false);
                }
              }
            : undefined
        }
        onView={() => {
          const mode = purchasedItem?.fulfillmentMode;
          const goOrders =
            mode === FULFILLMENT_MODES.ASYNC_MANUAL || mode === FULFILLMENT_MODES.CODE_DELIVERY;
          if (goOrders) {
            router.push('/profile/items?tab=orders');
          } else if (purchasedItem?.type === ITEM_TYPES.AVATAR_FRAME) {
            router.push('/profile/items?type=avatar_frame');
          } else {
            router.push('/profile/items');
          }
        }}
        onStay={() => setShowViewItemsDialog(false)}
      />

      {/* 勋章解锁对话框（按需由 badges 扩展注入） */}
      {BadgeUnlockDialog && (
        <BadgeUnlockDialog
          open={showUnlockDialog}
          onOpenChange={setShowUnlockDialog}
          badgeItem={unlockedBadge}
          onViewBadges={() => {
            setShowUnlockDialog(false);
            router.push('/profile/badges');
          }}
        />
      )}
    </div>
  );
}
