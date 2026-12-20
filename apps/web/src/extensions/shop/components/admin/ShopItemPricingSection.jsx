'use client';

import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { PayModeSelector } from '@/components/common/PayModeSelector';
import { DURATION_PRESETS } from '@/lib/commerce';
import { cn } from '@/lib/utils';

const SHOP_DURATION_PRESETS = [
  { label: '永久', value: '' },
  ...DURATION_PRESETS.map((p) => ({ label: p.label.replace(' ', ''), value: p.value })),
];

/**
 * 商城商品表单：定价渠道、库存与有效时长分组段
 */
export function ShopItemPricingSection({
  formData,
  setFormData,
  fiatPriceInput,
  setFiatPriceInput,
  currencies = [],
  selectedCurrencyPrecision = 0,
  hasPayment = true,
  isCodeDelivery = false,
  supportsDuration = false,
}) {
  const allowLedgerPay = formData.payMode !== 'fiat';
  const showFiatInput = hasPayment && (formData.payMode === 'fiat' || formData.payMode === 'both');

  return (
    <>
      <div className="space-y-3 rounded-lg border border-border p-3.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <Label className="text-sm font-medium">定价与库存</Label>
          <PayModeSelector
            value={hasPayment ? formData.payMode : 'ledger'}
            onChange={(payMode) => setFormData((prev) => ({ ...prev, payMode }))}
            hasLedger={true}
            hasPayment={hasPayment}
            label=""
            className="w-full sm:w-auto"
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {allowLedgerPay && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="shopItemPrice" className="text-xs">
                  站内价格{selectedCurrencyPrecision > 0 ? ` (${selectedCurrencyPrecision}位小数)` : ''}
                </Label>
                <Input
                  id="shopItemPrice"
                  type="number"
                  min="0"
                  step={
                    selectedCurrencyPrecision > 0
                      ? (1 / 10 ** selectedCurrencyPrecision).toFixed(selectedCurrencyPrecision)
                      : '1'
                  }
                  value={formData.price}
                  onChange={(e) => setFormData((prev) => ({ ...prev, price: e.target.value }))}
                  placeholder="0"
                  className="tabular-nums"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="shopItemCurrency" className="text-xs">
                  货币
                </Label>
                <Select
                  value={formData.currencyCode}
                  onValueChange={(value) => setFormData((prev) => ({ ...prev, currencyCode: value }))}
                >
                  <SelectTrigger id="shopItemCurrency" className="w-full">
                    <SelectValue placeholder="选择货币" />
                  </SelectTrigger>
                  <SelectContent>
                    {currencies.map((currency) => (
                      <SelectItem key={currency.code} value={currency.code}>
                        {currency.symbol} {currency.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </>
          )}

          {showFiatInput && (
            <div className="space-y-1.5">
              <Label htmlFor="shopItemFiatPrice" className="text-xs">
                人民币售价（元）*
              </Label>
              <Input
                id="shopItemFiatPrice"
                type="number"
                min="0.01"
                step="0.01"
                value={fiatPriceInput}
                onChange={(e) => setFiatPriceInput(e.target.value)}
                placeholder="例如 9.90"
                className="tabular-nums"
              />
            </div>
          )}

          {!isCodeDelivery && (
            <div className="space-y-1.5">
              <Label htmlFor="shopItemStock" className="text-xs">
                库存（留空不限）
              </Label>
              <Input
                id="shopItemStock"
                type="number"
                min="0"
                value={formData.stock === null ? '' : formData.stock}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    stock: e.target.value === '' ? null : e.target.value,
                  }))
                }
                placeholder="不限"
                className="tabular-nums"
              />
            </div>
          )}
        </div>
      </div>

      {supportsDuration && (
        <div className="space-y-2 rounded-lg border border-border p-3.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <Label htmlFor="shopItemDurationDays" className="text-sm font-medium">
              有效时长（留空为永久）
            </Label>
            <div className="flex flex-wrap gap-1">
              {SHOP_DURATION_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() =>
                    setFormData((prev) => ({ ...prev, durationDays: preset.value }))
                  }
                  className={cn(
                    'px-2 py-0.5 rounded border text-xs transition-colors cursor-pointer',
                    String(formData.durationDays) === preset.value
                      ? 'border-primary bg-primary/10 text-primary font-medium'
                      : 'border-border bg-background text-muted-foreground hover:text-foreground'
                  )}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Input
              id="shopItemDurationDays"
              type="number"
              min="1"
              value={formData.durationDays}
              onChange={(e) => setFormData((prev) => ({ ...prev, durationDays: e.target.value }))}
              placeholder="留空 = 永久有效"
              className="w-40 h-8 text-sm tabular-nums"
            />
            <span className="text-xs text-muted-foreground">天（到期后自动失效，限时持有期间可再次购买续期）</span>
          </div>
        </div>
      )}
    </>
  );
}
