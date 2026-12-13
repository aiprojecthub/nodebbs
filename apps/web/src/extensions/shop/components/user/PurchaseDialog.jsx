import { useState, useEffect } from 'react';
import { Loader2, Check, Gift, X, Minus, Plus } from 'lucide-react';
import {
  DialogFooter,
} from '@/components/ui/dialog';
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
import { getItemTypeLabel } from '@/extensions/shop/utils/itemTypes';
import UserAvatar from '@/components/user/UserAvatar';
import { searchApi } from '@/lib/api';

/**
 * 购买确认对话框
 * 统一的购买/赠送流程：商品信息 → 数量选择 → [赠送对象] → 结算摘要
 * @param {Object} props
 * @param {boolean} props.open - 对话框打开状态
 * @param {Object} props.item - 要购买的商品
 * @param {Array} props.accounts - 用户账户列表
 * @param {Function} props.onConfirm - 确认回调，赠送时包含 { isGift, receiverId, message, quantity }
 * @param {Function} props.onCancel - 取消回调
 * @param {boolean} props.purchasing - 购买进行中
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

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setReceiver(null);
      setMessage('');
      setQuantity(1);
      setPayMethod('ledger');
    }
  }, [open, initialMode]);

  // 搜索用户（响应结构：{ items, total, page, limit }）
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
        {
          transformed.description && <div className="text-xs text-muted-foreground">{transformed.description}</div>
        }
      </div>
    </div>
  );

  const renderSelectedUser = (user, transformed, onClear) => (
    <div className="flex items-center justify-between p-3 border rounded-lg bg-card">
      <div className="flex items-center gap-3">
        <UserAvatar url={transformed.avatar} name={transformed.label} size="sm" />
        <div>
          <div className="font-medium text-sm">{transformed.label}</div>
          {
            transformed.description && <div className="text-xs text-muted-foreground">{transformed.description}</div>
          }
        </div>
      </div>
      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onClear}>
        <X className="h-4 w-4" />
      </Button>
    </div>
  );

  if (!item) return null;

  const account = accounts.find(a => a.currency.code === item.currencyCode);
  const balance = account ? Number(account.balance) : 0;
  const consumeType = item.consumeType || 'non_consumable';
  const isQuantifiable = consumeType !== 'non_consumable';
  const effectiveQty = isQuantifiable ? (parseInt(quantity) || 1) : 1;
  const totalPrice = item.price * effectiveQty;
  const canAfford = balance >= totalPrice;

  // 解析法币直购价格（分）
  let fiatUnitFen = 0;
  try {
    const parsedMeta = typeof item.metadata === 'string' ? JSON.parse(item.metadata) : (item.metadata || {});
    if (parsedMeta?.fiatPriceFen > 0) {
      fiatUnitFen = Number(parsedMeta.fiatPriceFen);
    } else if (account?.currency?.kind === 'fiat_balance' && Number(account?.currency?.precision) === 2) {
      fiatUnitFen = Number(item.price);
    }
  } catch {
    fiatUnitFen = 0;
  }
  const supportsDirectFiat = fiatUnitFen > 0 && paymentProviders.length > 0;
  const isExternalPay = supportsDirectFiat && payMethod !== 'ledger';
  const totalFiatFen = fiatUnitFen * effectiveQty;

  // 自用购买资格：非消耗品已拥有、或消耗品已达自己的持有上限，则不能再自用购买（但可赠送）
  const ownedCount = item.ownedCount || 0;
  const isAlreadyOwned = !isQuantifiable && item.owned === true;
  const isMaxOwned = isQuantifiable && item.maxOwn !== null && ownedCount >= item.maxOwn;
  const canBuySelf = !isAlreadyOwned && !isMaxOwned;

  const getMaxQuantity = () => {
    let max = 99;
    if (item.stock !== null) max = Math.min(max, item.stock);
    // 赠送模式下接收者上限由后端校验，这里不按赠送者自己的持有量限制
    if (mode !== 'gift' && item.maxOwn !== null) {
      max = Math.min(max, Math.max(0, item.maxOwn - ownedCount));
    }
    if (!isExternalPay && item.price > 0) {
      max = Math.min(max, Math.floor(balance / item.price));
    }
    return Math.max(0, max);
  };

  const maxQty = getMaxQuantity();

  const handleConfirm = () => {
    const payExtra = isExternalPay ? { paymentProvider: payMethod } : {};
    if (mode === 'gift') {
      if (!receiver) return;
      onConfirm({ isGift: true, receiverId: receiver.id, message, quantity: effectiveQty, ...payExtra });
    } else {
      onConfirm({ quantity: effectiveQty, ...payExtra });
    }
  };

  const isDisabled =
    purchasing ||
    (!isExternalPay && !canAfford) ||
    (isQuantifiable && maxQty <= 0) ||
    (mode === 'gift' && !receiver);

  return (
    <FormDialog
      open={open}
      onOpenChange={onCancel}
      maxWidth="sm:max-w-110"
      title={mode === 'gift' ? '赠送商品' : '购买商品'}
      description={item.name}
      footer={
        <DialogFooter className="shrink-0 p-6 pt-4">
          <Button variant="outline" onClick={onCancel} disabled={purchasing}>
            取消
          </Button>
          <Button onClick={handleConfirm} disabled={isDisabled}>
            {purchasing ? (
              <><Loader2 className="h-4 w-4 animate-spin" />处理中...</>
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
        {/* Tab 切换 */}
        <Tabs value={mode} onValueChange={setMode} className="w-full">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="buy" disabled={!canBuySelf}>自用购买</TabsTrigger>
            <TabsTrigger value="gift">赠送好友</TabsTrigger>
          </TabsList>
        </Tabs>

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
            <CreditsBadge amount={item.price} currencyCode={item.currencyCode} />
            {isQuantifiable && <div className="text-[10px] text-muted-foreground">单价</div>}
          </div>
        </div>

        {/* 赠送对象（仅赠送模式） */}
        {mode === 'gift' && (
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

        {/* 数量选择（消耗品，买/赠共用） */}
        {isQuantifiable && (
          <div className="space-y-1.5">
            <Label className="text-xs">数量</Label>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8"
                onClick={() => setQuantity(q => Math.max(1, q - 1))}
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
                  if (v === '') { setQuantity(''); return; }
                  const n = parseInt(v);
                  if (!isNaN(n)) setQuantity(Math.min(maxQty, n));
                }}
                onBlur={() => {
                  const n = typeof quantity === 'number' ? quantity : parseInt(quantity);
                  setQuantity(isNaN(n) || n < 1 ? 1 : Math.min(maxQty, n));
                }}
                className="w-16 text-center h-8 text-sm"
              />
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8"
                onClick={() => setQuantity(q => Math.min(maxQty, q + 1))}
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

        {/* 支付方式切换（商品支持人民币直购且已开启在线支付渠道时展示） */}
        {supportsDirectFiat && (
          <div className="space-y-1.5">
            <Label className="text-xs">支付方式</Label>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant={payMethod === 'ledger' ? 'default' : 'outline'}
                onClick={() => setPayMethod('ledger')}
              >
                站内余额
              </Button>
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
          </div>
        )}

        {/* 结算摘要 */}
        <div className="rounded-lg border bg-card p-3 space-y-2 text-sm">
          {/* 单价 × 数量 */}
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
          {/* 应付 */}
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
          {!isExternalPay && !canAfford && (
            <>
              <Separator />
              <div className="text-xs text-destructive text-right">余额不足</div>
            </>
          )}
        </div>
      </div>
    </FormDialog>
  );
}
