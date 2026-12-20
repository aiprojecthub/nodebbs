import { useState, useEffect, useMemo } from 'react';
import { Loader2, Check, Gift, X, Minus, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { DialogFooter } from '@/components/ui/dialog';
import { FormDialog } from '@/components/common/FormDialog';
import { SearchSelect } from '@/components/common/SearchSelect';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { CreditsBadge } from '@/extensions/ledger/components/common/CreditsBadge';
import { formatCurrencyAmount } from '@/extensions/ledger/utils/formatters';
import {
  FULFILLMENT_MODES,
  getItemTypeLabel,
  resolveItemFiatPriceFen,
} from '@/extensions/shop/utils/itemTypes';
import UserAvatar from '@/components/user/UserAvatar';
import { searchApi } from '@/lib/api';

const SAVED_FORM_STORAGE_PREFIX = 'nodebbs_shop_buyer_form_';

function loadSavedForm(preset) {
  if (typeof window === 'undefined' || !preset) return {};
  try {
    const raw = window.localStorage.getItem(`${SAVED_FORM_STORAGE_PREFIX}${preset}`);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveFormToLocal(preset, formValues) {
  if (typeof window === 'undefined' || !preset) return;
  try {
    const toSave = { ...formValues };
    // 不缓存单次订单备注
    delete toSave.remark;
    window.localStorage.setItem(`${SAVED_FORM_STORAGE_PREFIX}${preset}`, JSON.stringify(toSave));
  } catch {
    // 忽略存储配额错误
  }
}

/**
 * 购买确认对话框
 * 统一的购买/赠送流程：商品信息 → 数量选择 → [赠送对象] → [收货/领奖表单] → 支付方式 → 结算摘要
 */
export function PurchaseDialog({
  open,
  item,
  accounts = [],
  paymentProviders = [],
  onConfirm,
  onCancel,
  purchasing,
  initialMode = 'buy',
}) {
  const [mode, setMode] = useState('buy');
  const [receiver, setReceiver] = useState(null);
  const [message, setMessage] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [payMethod, setPayMethod] = useState('ledger'); // 'ledger' | 'alipay' | 'wechat'
  const [buyerForm, setBuyerForm] = useState({});

  const checkoutFields = useMemo(() => {
    if (!item?.checkoutSchema || !Array.isArray(item.checkoutSchema.fields)) {
      return [];
    }
    return item.checkoutSchema.fields;
  }, [item]);

  const checkoutPreset = item?.checkoutSchema?.preset || null;

  useEffect(() => {
    if (open && item) {
      const canGift = item.isGiftable !== false;
      setMode(canGift ? initialMode : 'buy');
      setReceiver(null);
      setMessage('');
      setQuantity(1);

      // 计算默认支付方式：若关闭了站内货币支付，则自动选中第一个在线支付渠道
      const allowLedger = item.allowLedgerPay !== false;
      const account = accounts.find((a) => a.currency.code === item.currencyCode) || null;
      const fiatFen = resolveItemFiatPriceFen(item, account);
      const canFiat = fiatFen > 0 && paymentProviders.length > 0;
      const balance = account ? Number(account.balance) : 0;

      if (!allowLedger && canFiat) {
        setPayMethod(paymentProviders[0].provider);
      } else if (allowLedger && balance < Number(item.price || 0) && canFiat) {
        setPayMethod(paymentProviders[0].provider);
      } else {
        setPayMethod('ledger');
      }

      // 回填上次保存的收货/联系表单（不含备注）
      if (checkoutFields.length > 0) {
        const saved = loadSavedForm(checkoutPreset);
        const initialForm = {};
        checkoutFields.forEach((f) => {
          initialForm[f.key] = saved[f.key] || '';
        });
        setBuyerForm(initialForm);
      } else {
        setBuyerForm({});
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialMode, item?.id]);

  // 搜索用户
  const searchUsers = async (query) => {
    const res = await searchApi.search(query, 'users', 1, 5);
    return res?.items || [];
  };

  const transformUser = (user) => ({
    id: user.id,
    label: user.name || user.username,
    description: user.username,
    avatar: user.avatar,
  });

  const renderUserItem = (user, transformed, onSelect, isHighlighted) => (
    <div
      key={transformed.id}
      className={cn(
        'flex items-center gap-3 p-3 cursor-pointer transition-colors',
        isHighlighted ? 'bg-accent' : 'hover:bg-muted'
      )}
      onClick={onSelect}
    >
      <UserAvatar url={transformed.avatar} name={transformed.label} size="sm" />
      <div>
        <div className="text-sm font-medium">{transformed.label}</div>
        {transformed.description && (
          <div className="text-xs text-muted-foreground">{transformed.description}</div>
        )}
      </div>
    </div>
  );

  const renderSelectedUser = (user, transformed, onClear) => (
    <div className="flex items-center justify-between p-3 border rounded-lg bg-card">
      <div className="flex items-center gap-3">
        <UserAvatar url={transformed.avatar} name={transformed.label} size="sm" />
        <div>
          <div className="font-medium text-sm">{transformed.label}</div>
          {transformed.description && (
            <div className="text-xs text-muted-foreground">{transformed.description}</div>
          )}
        </div>
      </div>
      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onClear}>
        <X className="h-4 w-4" />
      </Button>
    </div>
  );

  if (!item) return null;

  const account = accounts.find((a) => a.currency.code === item.currencyCode) || null;
  const balance = account ? Number(account.balance) : 0;
  const allowLedgerPay = item.allowLedgerPay !== false;
  const isGiftable = item.isGiftable !== false;
  const fulfillmentMode = item.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY;
  const isInventoryMode = fulfillmentMode === FULFILLMENT_MODES.INSTANT_INVENTORY;
  const consumeType = item.consumeType || 'non_consumable';
  const isQuantifiable = !isInventoryMode || consumeType !== 'non_consumable';
  const effectiveQty = isQuantifiable ? (parseInt(quantity, 10) || 1) : 1;
  const totalPrice = Number(item.price || 0) * effectiveQty;
  const canAfford = allowLedgerPay && balance >= totalPrice;

  // 解析法币直购价格（分）
  const fiatUnitFen = resolveItemFiatPriceFen(item, account);
  const supportsDirectFiat = fiatUnitFen > 0 && paymentProviders.length > 0;
  const isExternalPay = supportsDirectFiat && (payMethod !== 'ledger' || !allowLedgerPay);
  const totalFiatFen = fiatUnitFen * effectiveQty;

  // 自用购买资格
  const ownedCount = item.ownedCount || 0;
  const purchasedCount = item.purchasedCount || 0;
  const isAlreadyOwned = isInventoryMode && consumeType === 'non_consumable' && item.owned === true;
  const isMaxOwned =
    isInventoryMode && consumeType !== 'non_consumable' && item.maxOwn !== null && ownedCount >= item.maxOwn;
  const isMaxPurchased =
    item.maxPurchasePerUser !== null &&
    item.maxPurchasePerUser !== undefined &&
    purchasedCount >= item.maxPurchasePerUser;
  const canBuySelf = !isAlreadyOwned && !isMaxOwned && !isMaxPurchased;

  const getMaxQuantity = () => {
    let max = 99;
    if (item.stock !== null) max = Math.min(max, item.stock);
    if (item.maxPurchasePerUser !== null && item.maxPurchasePerUser !== undefined) {
      max = Math.min(max, Math.max(0, item.maxPurchasePerUser - purchasedCount));
    }
    if (mode !== 'gift' && isInventoryMode && item.maxOwn !== null) {
      max = Math.min(max, Math.max(0, item.maxOwn - ownedCount));
    }
    if (!isExternalPay && allowLedgerPay && Number(item.price) > 0) {
      max = Math.min(max, Math.floor(balance / Number(item.price)));
    }
    return Math.max(0, max);
  };

  const maxQty = getMaxQuantity();

  // 检查买家表单必填项
  const isBuyerFormValid = checkoutFields.every((field) => {
    if (!field.required) return true;
    const val = buyerForm[field.key];
    return typeof val === 'string' && val.trim().length > 0;
  });

  const handleConfirm = () => {
    if (checkoutFields.length > 0) {
      for (const field of checkoutFields) {
        const val = String(buyerForm[field.key] || '').trim();
        if (field.required && !val) {
          toast.error(`请填写「${field.label}」`);
          return;
        }
      }
      saveFormToLocal(checkoutPreset, buyerForm);
    }

    const sanitizedForm =
      checkoutFields.length > 0
        ? Object.fromEntries(
            checkoutFields
              .map((f) => [f.key, String(buyerForm[f.key] || '').trim()])
              .filter(([, v]) => v.length > 0)
          )
        : null;

    const effectiveProvider = isExternalPay
      ? (payMethod !== 'ledger' ? payMethod : paymentProviders[0]?.provider)
      : null;

    const payExtra = effectiveProvider ? { paymentProvider: effectiveProvider } : {};
    const formExtra = sanitizedForm ? { buyerFormData: sanitizedForm } : {};

    if (mode === 'gift') {
      if (!receiver) return;
      onConfirm({
        isGift: true,
        receiverId: receiver.id,
        message,
        quantity: effectiveQty,
        ...formExtra,
        ...payExtra,
      });
    } else {
      onConfirm({
        quantity: effectiveQty,
        ...formExtra,
        ...payExtra,
      });
    }
  };

  const noAvailablePayChannel = !allowLedgerPay && !supportsDirectFiat;
  const isDisabled =
    purchasing ||
    noAvailablePayChannel ||
    (!isExternalPay && !canAfford) ||
    (isQuantifiable && maxQty <= 0) ||
    (mode === 'gift' && !receiver) ||
    !isBuyerFormValid;

  return (
    <FormDialog
      open={open}
      onOpenChange={onCancel}
      maxWidth="sm:max-w-120"
      title={mode === 'gift' ? '赠送商品' : '购买商品'}
      description={item.name}
      footer={
        <DialogFooter className="shrink-0 p-6 pt-4">
          <Button variant="outline" onClick={onCancel} disabled={purchasing}>
            取消
          </Button>
          <Button onClick={handleConfirm} disabled={isDisabled}>
            {purchasing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                处理中...
              </>
            ) : (
              <>
                {mode === 'gift' ? <Gift className="h-4 w-4" /> : <Check className="h-4 w-4" />}
                {mode === 'gift' ? '确认赠送' : '确认购买'}
              </>
            )}
          </Button>
        </DialogFooter>
      }
    >
      <div className="space-y-4">
        {/* 买/赠 Tab 切换（仅允许赠送的商品展示） */}
        {isGiftable && (
          <Tabs value={mode} onValueChange={setMode} className="w-full">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="buy" disabled={!canBuySelf}>
                自用购买
              </TabsTrigger>
              <TabsTrigger value="gift">赠送好友</TabsTrigger>
            </TabsList>
          </Tabs>
        )}

        {/* 商品信息：固定显示单价 */}
        <div className="flex items-center gap-3 p-3 bg-muted/50 rounded-lg">
          {item.imageUrl && (
            <div className="w-10 h-10 rounded-lg overflow-hidden shrink-0 bg-background">
              <img src={item.imageUrl} alt={item.name} className="object-cover w-full h-full" />
            </div>
          )}
          <div className="flex-1 min-w-0">
            <div className="font-medium text-sm truncate">{item.name}</div>
            <div className="text-xs text-muted-foreground">{getItemTypeLabel(item.type)}</div>
          </div>
          <div className="text-right shrink-0">
            {allowLedgerPay ? (
              <CreditsBadge amount={item.price} currencyCode={item.currencyCode} />
            ) : (
              <span className="font-bold text-sm text-primary tabular-nums">
                ¥{(fiatUnitFen / 100).toFixed(2)}
              </span>
            )}
            {isQuantifiable && <div className="text-[10px] text-muted-foreground">单价</div>}
          </div>
        </div>

        {/* 赠送对象（仅赠送模式） */}
        {mode === 'gift' && isGiftable && (
          <div className="space-y-2">
            <SearchSelect
              value={receiver}
              onChange={setReceiver}
              searchFn={searchUsers}
              transformData={transformUser}
              renderItem={renderUserItem}
              renderSelected={renderSelectedUser}
              label="赠送给"
              placeholder="输入用户名搜索..."
              autoSearch={true}
              debounceMs={500}
              emptyText="未找到相关用户"
            />
            {receiver && (
              <div className="space-y-1.5">
                <Label className="text-xs">赠言（可选）</Label>
                <Textarea
                  placeholder="写点什么..."
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  maxLength={200}
                  rows={2}
                  className="resize-none text-sm"
                />
                <div className="text-[10px] text-right text-muted-foreground">{message.length}/200</div>
              </div>
            )}
          </div>
        )}

        {/* 数量选择 */}
        {isQuantifiable && (
          <div className="space-y-1.5">
            <Label className="text-xs">数量</Label>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                disabled={quantity <= 1}
              >
                <Minus className="h-3 w-3" />
              </Button>
              <Input
                type="number"
                min={1}
                max={maxQty}
                value={quantity}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === '') {
                    setQuantity('');
                    return;
                  }
                  const n = parseInt(v, 10);
                  if (!Number.isNaN(n)) setQuantity(Math.min(Math.max(1, maxQty), n));
                }}
                onBlur={() => {
                  const n = typeof quantity === 'number' ? quantity : parseInt(quantity, 10);
                  setQuantity(Number.isNaN(n) || n < 1 ? 1 : Math.min(Math.max(1, maxQty), n));
                }}
                className="w-16 text-center h-8 text-sm"
              />
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8"
                onClick={() => setQuantity((q) => Math.min(maxQty, q + 1))}
                disabled={quantity >= maxQty}
              >
                <Plus className="h-3 w-3" />
              </Button>
              {maxQty < 99 && maxQty > 0 && (
                <span className="text-[10px] text-muted-foreground">最多 {maxQty}</span>
              )}
            </div>
          </div>
        )}

        {/* 动态买家信息收集表单（如实物收货地址、人工发奖联系方式） */}
        {checkoutFields.length > 0 && (
          <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3">
            <div className="text-xs font-medium text-muted-foreground">
              {checkoutPreset === 'shipping' ? '收货信息（用于实物发货）' : '履约信息'}
            </div>
            {checkoutFields.map((field) => (
              <div key={field.key} className="space-y-1">
                <Label htmlFor={`buyerForm_${field.key}`} className="text-xs">
                  {field.label}
                  {field.required && <span className="text-destructive ml-0.5">*</span>}
                </Label>
                {field.type === 'textarea' ? (
                  <Textarea
                    id={`buyerForm_${field.key}`}
                    value={buyerForm[field.key] || ''}
                    onChange={(e) =>
                      setBuyerForm((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                    placeholder={field.placeholder || ''}
                    maxLength={field.maxLength || 300}
                    rows={2}
                    className="resize-none text-sm bg-background"
                  />
                ) : (
                  <Input
                    id={`buyerForm_${field.key}`}
                    type={field.type || 'text'}
                    value={buyerForm[field.key] || ''}
                    onChange={(e) =>
                      setBuyerForm((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                    placeholder={field.placeholder || ''}
                    maxLength={field.maxLength || 200}
                    className="h-8 text-sm bg-background"
                  />
                )}
              </div>
            ))}
          </div>
        )}

        {/* 支付方式切换 */}
        {(supportsDirectFiat || !allowLedgerPay) && (
          <div className="space-y-1.5">
            <Label className="text-xs">支付方式</Label>
            {noAvailablePayChannel ? (
              <p className="text-xs text-destructive">站点暂未启用在线支付渠道，该商品暂时无法购买</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {allowLedgerPay && (
                  <Button
                    type="button"
                    size="sm"
                    variant={payMethod === 'ledger' ? 'default' : 'outline'}
                    onClick={() => setPayMethod('ledger')}
                  >
                    站内余额
                  </Button>
                )}
                {paymentProviders.map((p) => (
                  <Button
                    key={p.provider}
                    type="button"
                    size="sm"
                    variant={payMethod === p.provider ? 'default' : 'outline'}
                    onClick={() => setPayMethod(p.provider)}
                  >
                    {p.displayName} (¥{(totalFiatFen / 100).toFixed(2)})
                  </Button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 结算摘要 */}
        <div className="rounded-lg border bg-card p-3 space-y-2 text-sm">
          {isQuantifiable && (
            <div className="flex justify-between text-muted-foreground">
              <span>小计</span>
              <span>
                {isExternalPay
                  ? `¥${(fiatUnitFen / 100).toFixed(2)} × ${effectiveQty}`
                  : `${formatCurrencyAmount(item.price, account?.currency?.precision ?? 0)} × ${effectiveQty}`}
              </span>
            </div>
          )}
          <div className="flex justify-between font-medium">
            <span>应付</span>
            {isExternalPay ? (
              <span className="font-bold text-primary tabular-nums">
                ¥{(totalFiatFen / 100).toFixed(2)}
              </span>
            ) : (
              <CreditsBadge amount={totalPrice} currencyCode={item.currencyCode} />
            )}
          </div>
          {!isExternalPay && allowLedgerPay && !canAfford && (
            <>
              <Separator />
              <div className="text-xs text-destructive text-right">
                站内余额不足{supportsDirectFiat ? '，可切换上方支付宝/微信直接购买' : ''}
              </div>
            </>
          )}
        </div>
      </div>
    </FormDialog>
  );
}
