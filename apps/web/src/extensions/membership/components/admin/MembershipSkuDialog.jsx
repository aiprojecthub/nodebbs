'use client';

import { useState, useEffect, useMemo } from 'react';
import { AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import Link from '@/components/common/Link';
import { FormDialog } from '@/components/common/FormDialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { PayModeSelector } from '@/components/common/PayModeSelector';
import { clientExtensionRegistry } from '@/extensions/client';
import { membershipApi } from '@/extensions/membership/api';
import { BILLING_CYCLES } from '@/extensions/membership/constants';
import {
  detectPayMode,
  fallbackParseCurrencyInput,
  fallbackToEditableCurrencyValue,
} from '@/lib/commerce';

/**
 * 会员周期定价规格（SKU）创建/编辑弹窗
 * - 按 ledger / payment 扩展启停自动控制可选支付方式
 * - 根据所选币种 precision 自动设置小数步长 step，修复小数货币无法输入问题
 */
export function MembershipSkuDialog({
  open,
  onOpenChange,
  plan,
  editingSku,
  currencies = [],
  hasPaymentProviders = true,
  onSaved,
}) {
  const ledgerService = clientExtensionRegistry.getService('ledger');
  const paymentService = clientExtensionRegistry.getService('payment');
  const hasLedger = Boolean(ledgerService);
  const hasPayment = Boolean(paymentService);
  const parseCurrencyInput = ledgerService?.parseCurrencyInput || fallbackParseCurrencyInput;
  const toEditableCurrencyValue =
    ledgerService?.toEditableCurrencyValue || fallbackToEditableCurrencyValue;
  const defaultCurrencyCode = ledgerService?.DEFAULT_CURRENCY_CODE || 'credits';

  const [form, setForm] = useState({
    name: '月卡',
    billingCycle: 'monthly',
    durationDays: '30',
    payMode: hasLedger ? 'ledger' : 'fiat',
    priceInput: '100',
    currencyCode: defaultCurrencyCode,
    fiatYuanInput: '',
    originalFiatYuanInput: '',
    isActive: true,
    displayOrder: '0',
  });
  const [saving, setSaving] = useState(false);

  const isEdit = Boolean(editingSku);
  const activeCurrencies = useMemo(
    () => currencies.filter((c) => c.isActive !== false),
    [currencies],
  );
  const selectableCurrencies = useMemo(() => {
    if (!editingSku?.currencyCode) return activeCurrencies;
    if (activeCurrencies.some((c) => c.code === editingSku.currencyCode)) {
      return activeCurrencies;
    }
    const disabledCurr = currencies.find((c) => c.code === editingSku.currencyCode);
    const fallbackItem = disabledCurr || {
      code: editingSku.currencyCode,
      name: editingSku.currencyName || editingSku.currencyCode,
      symbol: editingSku.currencySymbol || '',
      precision: editingSku.currencyPrecision ?? 0,
      isActive: false,
    };
    return [...activeCurrencies, fallbackItem];
  }, [activeCurrencies, currencies, editingSku]);

  const getPrecision = (code) => {
    const found = currencies.find((c) => c.code === code);
    return found?.precision ?? (editingSku?.currencyCode === code ? editingSku.currencyPrecision ?? 0 : 0);
  };

  useEffect(() => {
    if (!open) return;
    if (editingSku) {
      const code = editingSku.currencyCode || defaultCurrencyCode;
      const prec = getPrecision(code);
      const detected = detectPayMode(editingSku.allowLedgerPay, editingSku.fiatPriceFen);
      const safePayMode =
        !hasPayment && detected !== 'ledger'
          ? 'ledger'
          : !hasLedger && detected !== 'fiat'
            ? 'fiat'
            : detected;
      setForm({
        name: editingSku.name || '',
        billingCycle: editingSku.billingCycle || 'monthly',
        durationDays:
          editingSku.durationDays === null || editingSku.durationDays === undefined
            ? ''
            : String(editingSku.durationDays),
        payMode: safePayMode,
        priceInput: toEditableCurrencyValue(editingSku.price ?? 0, prec),
        currencyCode: code,
        fiatYuanInput: editingSku.fiatPriceFen
          ? (Number(editingSku.fiatPriceFen) / 100).toFixed(2)
          : '',
        originalFiatYuanInput: editingSku.originalFiatPriceFen
          ? (Number(editingSku.originalFiatPriceFen) / 100).toFixed(2)
          : '',
        isActive: editingSku.isActive !== false,
        displayOrder: String(editingSku.displayOrder ?? 0),
      });
    } else {
      setForm({
        name: '月卡',
        billingCycle: 'monthly',
        durationDays: '30',
        payMode: hasLedger ? 'ledger' : 'fiat',
        priceInput: '100',
        currencyCode: activeCurrencies[0]?.code || defaultCurrencyCode,
        fiatYuanInput: hasPayment ? '19.90' : '',
        originalFiatYuanInput: '',
        isActive: true,
        displayOrder: '0',
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingSku?.id, plan?.id]);

  const selectedPrecision = getPrecision(form.currencyCode);
  const allowLedgerPay = hasLedger && form.payMode !== 'fiat';
  const showFiat = hasPayment && (form.payMode === 'fiat' || form.payMode === 'both');

  const handleCycleChange = (cycle) => {
    const meta = BILLING_CYCLES.find((c) => c.value === cycle);
    setForm((prev) => ({
      ...prev,
      billingCycle: cycle,
      name: isEdit ? prev.name : meta?.label || prev.name,
      durationDays:
        meta?.defaultDays === null ? '' : String(meta?.defaultDays ?? prev.durationDays),
    }));
  };

  const handleSubmit = async () => {
    if (!form.name.trim()) {
      toast.error('请填写套餐名称');
      return;
    }

    const isLifetime = form.billingCycle === 'lifetime';
    let durationDays = null;
    if (!isLifetime) {
      const n = Number(form.durationDays);
      if (!Number.isInteger(n) || n <= 0) {
        toast.error('有效天数必须为正整数');
        return;
      }
      durationDays = n;
    }

    const price = allowLedgerPay ? parseCurrencyInput(form.priceInput, selectedPrecision) : 0;
    if (allowLedgerPay && price <= 0) {
      toast.error('站内货币售价必须大于 0');
      return;
    }

    const fiatFen = showFiat ? Math.round(Number(form.fiatYuanInput || 0) * 100) : null;
    if (showFiat && (!Number.isFinite(fiatFen) || fiatFen <= 0)) {
      toast.error('人民币售价必须大于 0');
      return;
    }

    const originalFiatFen =
      showFiat && form.originalFiatYuanInput.trim()
        ? Math.round(Number(form.originalFiatYuanInput) * 100)
        : null;

    const payload = {
      name: form.name.trim(),
      billingCycle: form.billingCycle,
      durationDays,
      allowLedgerPay,
      price,
      currencyCode: form.currencyCode || defaultCurrencyCode,
      fiatPriceFen: fiatFen,
      originalFiatPriceFen: originalFiatFen && originalFiatFen > 0 ? originalFiatFen : null,
      isActive: form.isActive,
      displayOrder: Math.floor(Number(form.displayOrder) || 0),
    };

    setSaving(true);
    try {
      if (isEdit) {
        await membershipApi.admin.updateSku(editingSku.id, payload);
        toast.success('周期套餐已更新');
      } else {
        await membershipApi.admin.createSku(plan.id, payload);
        toast.success('周期套餐已新增');
      }
      onOpenChange(false);
      onSaved?.();
    } catch (error) {
      toast.error(error.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? '编辑周期套餐' : `为「${plan?.name || ''}」新增周期套餐`}
      submitText={isEdit ? '保存修改' : '确认新增'}
      loading={saving}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4 py-1">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label>计费周期</Label>
            <Select value={form.billingCycle} onValueChange={handleCycleChange}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BILLING_CYCLES.map((c) => (
                  <SelectItem key={c.value} value={c.value}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="skuName">套餐名称 *</Label>
            <Input
              id="skuName"
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              placeholder="如：月卡 / 年卡"
              maxLength={80}
            />
          </div>
        </div>

        {form.billingCycle !== 'lifetime' && (
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="skuDays">有效天数 *</Label>
              <Input
                id="skuDays"
                type="number"
                min="1"
                value={form.durationDays}
                onChange={(e) => setForm((p) => ({ ...p, durationDays: e.target.value }))}
                className="tabular-nums"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="skuOrder">排序</Label>
              <Input
                id="skuOrder"
                type="number"
                value={form.displayOrder}
                onChange={(e) => setForm((p) => ({ ...p, displayOrder: e.target.value }))}
                className="tabular-nums"
              />
            </div>
          </div>
        )}

        <PayModeSelector
          value={form.payMode}
          onChange={(payMode) => setForm((p) => ({ ...p, payMode }))}
          hasLedger={hasLedger}
          hasPayment={hasPayment}
        />

        {allowLedgerPay && (
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="skuPrice">
                站内售价{selectedPrecision > 0 ? ` (${selectedPrecision}位小数)` : ''} *
              </Label>
              <Input
                id="skuPrice"
                type="number"
                min="0"
                step={
                  selectedPrecision > 0
                    ? (1 / 10 ** selectedPrecision).toFixed(selectedPrecision)
                    : '1'
                }
                value={form.priceInput}
                onChange={(e) => setForm((p) => ({ ...p, priceInput: e.target.value }))}
                className="tabular-nums"
              />
            </div>
            <div className="space-y-1.5">
              <Label>结算货币</Label>
              <Select
                value={form.currencyCode}
                onValueChange={(v) => setForm((p) => ({ ...p, currencyCode: v }))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {selectableCurrencies.length > 0 ? (
                    selectableCurrencies.map((c) => (
                      <SelectItem key={c.code} value={c.code}>
                        {c.symbol} {c.name}
                        {c.isActive === false ? '（已停用）' : ''}
                      </SelectItem>
                    ))
                  ) : (
                    <SelectItem value={defaultCurrencyCode}>{defaultCurrencyCode}</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
          </div>
        )}

        {showFiat && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="skuFiat">人民币售价（元）*</Label>
                <Input
                  id="skuFiat"
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={form.fiatYuanInput}
                  onChange={(e) => setForm((p) => ({ ...p, fiatYuanInput: e.target.value }))}
                  placeholder="例如 19.90"
                  className="tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="skuOrigFiat">划线原价（元，选填）</Label>
                <Input
                  id="skuOrigFiat"
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={form.originalFiatYuanInput}
                  onChange={(e) => setForm((p) => ({ ...p, originalFiatYuanInput: e.target.value }))}
                  placeholder="例如 29.90"
                  className="tabular-nums"
                />
              </div>
            </div>

            {!hasPaymentProviders && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                <span>
                  当前站点尚未启用任何在线支付渠道，保存后用户暂无法通过人民币支付；请前往
                  <Link
                    href="/dashboard/payment"
                    className="mx-1 underline font-medium hover:opacity-80"
                  >
                    支付管理
                  </Link>
                  完成配置。
                </span>
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
          <div>
            <Label htmlFor="skuActive" className="text-sm font-medium cursor-pointer">
              启用在售
            </Label>
            <p className="text-xs text-muted-foreground">关闭后用户端隐藏该周期规格</p>
          </div>
          <Switch
            id="skuActive"
            checked={form.isActive}
            onCheckedChange={(v) => setForm((p) => ({ ...p, isActive: v }))}
          />
        </div>
      </div>
    </FormDialog>
  );
}
