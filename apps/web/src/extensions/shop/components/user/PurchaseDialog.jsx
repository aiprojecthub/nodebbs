import { useState, useEffect, useMemo } from 'react';
import { Loader2, Check, Gift, Minus, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { DialogFooter } from '@/components/ui/dialog';
import { FormDialog } from '@/components/common/FormDialog';
import { UserSearchSelect } from '@/components/common/UserSearchSelect';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CreditsBadge } from '@/extensions/ledger/components/common/CreditsBadge';
import { formatCurrencyAmount } from '@/extensions/ledger/utils/formatters';
import {
  ITEM_TYPES,
  BUYER_FORM_PRESETS,
  getItemTypeLabel,
  resolveItemFiatPriceFen,
  itemSupportsDuration,
  isItemAlreadyOwned,
  isSingleOwnItemType,
} from '@/extensions/shop/utils/itemTypes';
import UserAvatar from '@/components/user/UserAvatar';
import { useAuth } from '@/contexts/AuthContext';
import { formatFen, resolveDefaultPayMethod } from '@/lib/commerce';

const SAVED_FORM_STORAGE_PREFIX = 'nodebbs_shop_buyer_form_';

function loadSavedForm(preset) {
  if (typeof window === 'undefined' || !preset || preset === 'none') return {};
  try {
    const raw = window.localStorage.getItem(`${SAVED_FORM_STORAGE_PREFIX}${preset}`);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveFormToLocal(preset, formValues) {
  if (typeof window === 'undefined' || !preset || preset === 'none') return;
  try {
    const toSave = { ...formValues };
    delete toSave.remark;
    window.localStorage.setItem(`${SAVED_FORM_STORAGE_PREFIX}${preset}`, JSON.stringify(toSave));
  } catch {
    // ignore
  }
}

/**
 * 购买/赠送确认对话框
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
  const { user } = useAuth();
  const [mode, setMode] = useState('buy');
  const [receiver, setReceiver] = useState(null);
  const [message, setMessage] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [payMethod, setPayMethod] = useState('ledger');
  const [buyerForm, setBuyerForm] = useState({});

  const buyerFormType = item?.buyerFormType || 'none';
  const checkoutFields = useMemo(
    () => BUYER_FORM_PRESETS[buyerFormType]?.fields || [],
    [buyerFormType]
  );

  useEffect(() => {
    if (open && item) {
      const canGift = item.isGiftable !== false;
      setMode(canGift ? initialMode : 'buy');
      setReceiver(null);
      setMessage('');
      setQuantity(1);

      const allowLedger = item.allowLedgerPay !== false;
      const account = accounts.find((a) => a.currency.code === item.currencyCode) || null;
      const fiatFen = resolveItemFiatPriceFen(item, account);
      const canFiat = fiatFen > 0 && paymentProviders.length > 0;
      const balance = account ? Number(account.balance) : 0;

      if (allowLedger && balance < Number(item.price || 0) && canFiat) {
        setPayMethod(paymentProviders[0].provider);
      } else {
        setPayMethod(
          resolveDefaultPayMethod({ canLedgerPay: allowLedger, canFiatPay: canFiat, paymentProviders })
        );
      }

      if (checkoutFields.length > 0) {
        const saved = loadSavedForm(buyerFormType);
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

  if (!item) return null;

  const account = accounts.find((a) => a.currency.code === item.currencyCode) || null;
  const balance = account ? Number(account.balance) : 0;
  const allowLedgerPay = item.allowLedgerPay !== false;
  const isGiftable = item.isGiftable !== false;
  const isQuantifiable = !isSingleOwnItemType(item.type);
  const effectiveQty = isQuantifiable ? (parseInt(quantity, 10) || 1) : 1;
  const totalPrice = Number(item.price || 0) * effectiveQty;
  const canAfford = allowLedgerPay && balance >= totalPrice;

  const fiatUnitFen = resolveItemFiatPriceFen(item, account);
  const supportsDirectFiat = fiatUnitFen > 0 && paymentProviders.length > 0;
  const isExternalPay = supportsDirectFiat && (payMethod !== 'ledger' || !allowLedgerPay);
  const totalFiatFen = fiatUnitFen * effectiveQty;

  const canBuySelf = !isItemAlreadyOwned(item);

  let maxQty = 99;
  if (item.stock !== null) maxQty = Math.min(maxQty, item.stock);
  if (!isExternalPay && allowLedgerPay && Number(item.price) > 0) {
    maxQty = Math.min(maxQty, Math.floor(balance / Number(item.price)));
  }
  maxQty = Math.max(0, maxQty);

  const isBuyerFormValid = checkoutFields.every((field) => {
    if (!field.required) return true;
    const val = buyerForm[field.key];
    return typeof val === 'string' && val.trim().length > 0;
  });

  const handleConfirm = () => {
    if (checkoutFields.length > 0) {
      for (const field of checkoutFields) {
        if (field.required && !String(buyerForm[field.key] || '').trim()) {
          toast.error(`请填写「${field.label}」`);
          return;
        }
      }
      saveFormToLocal(buyerFormType, buyerForm);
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

    const common = {
      quantity: effectiveQty,
      ...(sanitizedForm ? { buyerFormData: sanitizedForm } : {}),
      ...(effectiveProvider ? { paymentProvider: effectiveProvider } : {}),
    };

    if (mode === 'gift') {
      if (!receiver) return;
      onConfirm({ isGift: true, receiverId: receiver.id, message, ...common });
    } else {
      onConfirm(common);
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
                {isExternalPay ? '前往支付' : (mode === 'gift' ? '确认赠送' : '确认购买')}
              </>
            )}
          </Button>
        </DialogFooter>
      }
    >
      <div className="space-y-4">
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

        <div className="flex items-center gap-3 p-3 bg-muted/50 rounded-lg">
          {item.type === ITEM_TYPES.AVATAR_FRAME ? (
            <div className="shrink-0 p-1">
              <UserAvatar
                url={user?.avatar}
                name={user?.name || user?.username || item.name}
                size="md"
                frameMetadata={item.metadata}
              />
            </div>
          ) : item.imageUrl ? (
            <div className="w-10 h-10 rounded-lg overflow-hidden shrink-0 bg-background">
              <img src={item.imageUrl} alt={item.name} className="object-cover w-full h-full" />
            </div>
          ) : null}
          <div className="flex-1 min-w-0 space-y-0.5">
            <div className="font-medium text-sm leading-snug break-words">{item.name}</div>
            <div className="text-xs text-muted-foreground">
              {getItemTypeLabel(item.type)}
              {itemSupportsDuration(item.type) && (
                <span> · {item.durationDays ? `有效期 ${item.durationDays} 天` : '永久有效'}</span>
              )}
            </div>
          </div>
          <div className="text-right shrink-0">
            {allowLedgerPay ? (
              <CreditsBadge amount={item.price} currencyCode={item.currencyCode} />
            ) : (
              <span className="font-bold text-sm text-primary tabular-nums">
                ¥{formatFen(fiatUnitFen)}
              </span>
            )}
            {isQuantifiable && <div className="text-[10px] text-muted-foreground">单价</div>}
          </div>
        </div>

        {mode === 'gift' && isGiftable && (
          <div className="space-y-2">
            <UserSearchSelect
              mode="public"
              value={receiver}
              onChange={setReceiver}
              label="赠送给"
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
                  if (!Number.isNaN(n)) setQuantity(Math.max(1, Math.min(maxQty, n)));
                }}
                onBlur={() => {
                  const n = typeof quantity === 'number' ? quantity : parseInt(quantity, 10);
                  setQuantity(Number.isNaN(n) || n < 1 ? 1 : Math.max(1, Math.min(maxQty, n)));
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

        {checkoutFields.length > 0 && (
          <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3">
            <div className="text-xs font-medium text-muted-foreground">
              {buyerFormType === 'shipping' ? '收货信息（用于实物发货）' : '履约信息'}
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
                    {p.displayName} (¥{formatFen(totalFiatFen)})
                  </Button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="rounded-lg border bg-card p-3 space-y-2 text-sm">
          {isQuantifiable && (
            <div className="flex justify-between text-muted-foreground">
              <span>小计</span>
              <span>
                {isExternalPay
                  ? `¥${formatFen(fiatUnitFen)} × ${effectiveQty}`
                  : `${formatCurrencyAmount(item.price, account?.currency?.precision ?? 0)} × ${effectiveQty}`}
              </span>
            </div>
          )}
          <div className="flex justify-between font-medium">
            <span>应付</span>
            {isExternalPay ? (
              <span className="font-bold text-primary tabular-nums">¥{formatFen(totalFiatFen)}</span>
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
