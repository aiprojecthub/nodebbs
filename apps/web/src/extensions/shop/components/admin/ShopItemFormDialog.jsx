'use client';

import { useState, useEffect, useMemo } from 'react';
import { ChevronDown, SlidersHorizontal, Info } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  ITEM_TYPES,
  ITEM_CATEGORIES,
  FULFILLMENT_MODES,
  STOCK_MODES,
  CHECKOUT_FORM_PRESETS,
  getRegisteredShopItemTypes,
  getShopItemTypeConfig,
  resolveItemFiatPriceFen,
  itemSupportsDuration,
} from '@/extensions/shop/utils/itemTypes';
import { shopApi } from '@/extensions/shop/api';
import { ItemTypeIcon } from '@/extensions/shop/components/shared/ItemTypeIcon';
import { AvatarFrameVisualEditor } from '@/extensions/shop/components/admin/AvatarFrameVisualEditor';
import { clientExtensionRegistry } from '@/extensions/client';
import { ledgerApi } from '@/extensions/ledger/api';
import { DEFAULT_CURRENCY_CODE } from '@/extensions/ledger/constants';
import { parseCurrencyInput, toEditableCurrencyValue } from '@/extensions/ledger/utils/formatters';
import { useAuth } from '@/contexts/AuthContext';
import { FormDialog } from '@/components/common/FormDialog';
import { ImageUpload } from '@/components/common/ImageUpload';
import { JsonFormatActions, getJsonStatus } from '@/components/common/JsonFormatActions';

const DURATION_PRESETS = [
  { label: '永久', value: '' },
  { label: '7天', value: '7' },
  { label: '30天', value: '30' },
  { label: '90天', value: '90' },
  { label: '365天', value: '365' },
];

const PAY_MODES = [
  { value: 'ledger', label: '站内货币' },
  { value: 'fiat', label: '人民币直购' },
  { value: 'both', label: '两者皆可' },
];

function toDateTimeLocalValue(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toIsoOrNull(localValue) {
  if (!localValue) return null;
  const d = new Date(localValue);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function detectCheckoutPreset(checkoutSchema) {
  if (!checkoutSchema) return 'none';
  if (typeof checkoutSchema === 'string') {
    return CHECKOUT_FORM_PRESETS[checkoutSchema] ? checkoutSchema : 'none';
  }
  if (checkoutSchema.preset && CHECKOUT_FORM_PRESETS[checkoutSchema.preset]) {
    return checkoutSchema.preset;
  }
  return 'none';
}

function detectPayMode(allowLedgerPay, fiatFen) {
  const allowLedger = allowLedgerPay !== false;
  const hasFiat = Number(fiatFen) > 0;
  if (allowLedger && hasFiat) return 'both';
  if (!allowLedger) return 'fiat';
  return 'ledger';
}

/**
 * 创建/编辑商品的表单对话框（渐进式披露设计）
 * - 主区域只保留当前商品形态必填/高频信息：类型模板 -> 名称/专属项 -> 支付方式与价格 -> 图片与上架
 * - 低频进阶配置（限购、赠送、定时售卖、排序、表单微调、原始元数据）统一收纳在折叠区
 */
export function ShopItemFormDialog({
  open,
  onOpenChange,
  mode,
  initialData,
  onSubmit,
  submitting,
}) {
  const [formData, setFormData] = useState({
    type: ITEM_TYPES.AVATAR_FRAME,
    category: ITEM_CATEGORIES.DECORATION,
    fulfillmentMode: FULFILLMENT_MODES.INSTANT_INVENTORY,
    stockMode: STOCK_MODES.COUNTER,
    consumeType: 'non_consumable',
    name: '',
    description: '',
    payMode: 'ledger', // 'ledger' | 'fiat' | 'both'
    price: '0',
    currencyCode: DEFAULT_CURRENCY_CODE,
    imageUrl: '',
    stock: null,
    maxOwn: null,
    maxPurchasePerUser: null,
    durationDays: '',
    isGiftable: true,
    saleStartAt: '',
    saleEndAt: '',
    checkoutPreset: 'none',
    usageGuide: '',
    displayOrder: 0,
    isActive: true,
    metadata: '',
  });

  const { user } = useAuth();
  const [currencies, setCurrencies] = useState([]);
  const [badges, setBadges] = useState([]);
  const [occupiedBadgeIds, setOccupiedBadgeIds] = useState(new Set());
  const [loadingBadges, setLoadingBadges] = useState(false);
  const [fiatPriceInput, setFiatPriceInput] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const badgesService = clientExtensionRegistry.getService('badges');

  // 若站点未启用 badges 扩展，自动隐藏「勋章」类型卡片
  const registeredTypes = useMemo(() => {
    const list = getRegisteredShopItemTypes();
    if (badgesService) return list;
    return list.filter((entry) => entry.type !== ITEM_TYPES.BADGE);
  }, [badgesService]);

  // 仅允许上架 manual（非自动成就）勋章
  const manualBadges = useMemo(() => {
    return badges.filter((b) => {
      if (!b.unlockCondition) return true;
      try {
        const cond = typeof b.unlockCondition === 'string'
          ? JSON.parse(b.unlockCondition)
          : b.unlockCondition;
        return !cond?.type || cond.type === 'manual';
      } catch {
        return true;
      }
    });
  }, [badges]);

  useEffect(() => {
    if (open && formData.type === ITEM_TYPES.BADGE && badgesService?.api) {
      fetchBadges();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, formData.type, badgesService]);

  const fetchBadges = async () => {
    if (!badgesService?.api) return;
    try {
      setLoadingBadges(true);
      const [badgeRes, badgeShopRes] = await Promise.all([
        badgesService.api.getAll({ limit: 500 }),
        shopApi.admin.getItems({ type: ITEM_TYPES.BADGE, limit: 200 }).catch(() => ({ items: [] })),
      ]);
      setBadges(badgeRes.items || []);
      const occupied = new Set();
      for (const item of badgeShopRes?.items || []) {
        if (!item.isActive) continue;
        if (mode === 'edit' && initialData?.id && item.id === initialData.id) continue;
        try {
          const meta = typeof item.metadata === 'string' ? JSON.parse(item.metadata) : (item.metadata || {});
          if (meta?.badgeId) occupied.add(Number(meta.badgeId));
        } catch {
          // ignore
        }
      }
      setOccupiedBadgeIds(occupied);
    } catch (error) {
      console.error('Failed to fetch badges:', error);
    } finally {
      setLoadingBadges(false);
    }
  };

  const handleBadgeSelect = (badgeId) => {
    const badge = badges.find((b) => b.id.toString() === badgeId.toString());
    if (badge) {
      setFormData((prev) => ({
        ...prev,
        name: badge.name,
        description: badge.description || '',
        imageUrl: badge.iconUrl,
        metadata: JSON.stringify({ badgeId: badge.id }),
      }));
    }
  };

  useEffect(() => {
    if (open) {
      ledgerApi
        .getCurrencies()
        .then((items) => {
          setCurrencies(items.filter((c) => c.isActive));
        })
        .catch(console.error);
    }
  }, [open]);

  const selectedCurrencyPrecision = useMemo(() => {
    const curr = currencies.find((c) => c.code === formData.currencyCode);
    return curr?.precision ?? 0;
  }, [currencies, formData.currencyCode]);

  useEffect(() => {
    if (!open) return;
    setShowAdvanced(false);

    if (mode === 'edit' && initialData) {
      const currCode = initialData.currencyCode || DEFAULT_CURRENCY_CODE;
      const currPrecision = currencies.find((c) => c.code === currCode)?.precision ?? 0;
      const initialFiatFen = resolveItemFiatPriceFen(initialData);
      let parsedUsageGuide = '';
      try {
        const metaObj = initialData.metadata ? JSON.parse(initialData.metadata) : {};
        parsedUsageGuide = metaObj?.usageGuide || '';
      } catch {
        parsedUsageGuide = '';
      }
      setFormData({
        type: initialData.type,
        category: initialData.category || ITEM_CATEGORIES.GENERAL,
        fulfillmentMode: initialData.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY,
        stockMode: initialData.stockMode || STOCK_MODES.COUNTER,
        consumeType: initialData.consumeType || 'non_consumable',
        name: initialData.name,
        description: initialData.description || '',
        payMode: detectPayMode(initialData.allowLedgerPay, initialFiatFen),
        price: toEditableCurrencyValue(initialData.price, currPrecision),
        currencyCode: currCode,
        imageUrl: initialData.imageUrl || '',
        stock: initialData.stock,
        maxOwn: initialData.maxOwn,
        maxPurchasePerUser: initialData.maxPurchasePerUser ?? null,
        durationDays: initialData.durationDays ? String(initialData.durationDays) : '',
        isGiftable: initialData.isGiftable !== false,
        saleStartAt: toDateTimeLocalValue(initialData.saleStartAt),
        saleEndAt: toDateTimeLocalValue(initialData.saleEndAt),
        checkoutPreset: detectCheckoutPreset(initialData.checkoutSchema),
        usageGuide: parsedUsageGuide,
        displayOrder: initialData.displayOrder || 0,
        isActive: initialData.isActive,
        metadata: initialData.metadata || '',
      });
      setFiatPriceInput(initialFiatFen > 0 ? toEditableCurrencyValue(initialFiatFen, 2) : '');
    } else if (mode === 'create') {
      const def = getShopItemTypeConfig(ITEM_TYPES.AVATAR_FRAME);
      setFormData({
        type: ITEM_TYPES.AVATAR_FRAME,
        category: def?.defaultCategory || ITEM_CATEGORIES.DECORATION,
        fulfillmentMode: def?.defaultFulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY,
        stockMode: def?.defaultStockMode || STOCK_MODES.COUNTER,
        consumeType: def?.defaultConsumeType || 'non_consumable',
        name: '',
        description: '',
        payMode: 'ledger',
        price: '0',
        currencyCode: DEFAULT_CURRENCY_CODE,
        imageUrl: '',
        stock: null,
        maxOwn: null,
        maxPurchasePerUser: null,
        durationDays: '',
        isGiftable: def?.defaultGiftable !== false,
        saleStartAt: '',
        saleEndAt: '',
        checkoutPreset: def?.defaultCheckoutPreset || 'none',
        usageGuide: '',
        displayOrder: 0,
        isActive: true,
        metadata: '',
      });
      setFiatPriceInput('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, initialData, open]);

  useEffect(() => {
    if (open && mode === 'edit' && initialData && currencies.length > 0) {
      const currCode = initialData.currencyCode || DEFAULT_CURRENCY_CODE;
      const currPrecision = currencies.find((c) => c.code === currCode)?.precision ?? 0;
      if (currPrecision > 0) {
        setFormData((prev) => ({
          ...prev,
          price: toEditableCurrencyValue(initialData.price, currPrecision),
        }));
      }
    }
  }, [open, mode, initialData, currencies]);

  // 切换商品类型时自动应用该形态的合理默认配置（新建模式下全部联动，编辑模式下保留用户自定义值）
  const handleTypeSelect = (nextType) => {
    const config = getShopItemTypeConfig(nextType);
    setFormData((prev) => {
      if (mode === 'create' && config) {
        return {
          ...prev,
          type: nextType,
          category: config.defaultCategory,
          fulfillmentMode: config.defaultFulfillmentMode,
          stockMode: config.defaultStockMode || STOCK_MODES.COUNTER,
          consumeType: config.defaultConsumeType,
          isGiftable: config.defaultGiftable,
          checkoutPreset: config.defaultCheckoutPreset,
        };
      }
      return { ...prev, type: nextType };
    });
  };

  const selectedBadgeId = useMemo(() => {
    try {
      const meta = formData.metadata ? JSON.parse(formData.metadata) : {};
      return meta.badgeId ? String(meta.badgeId) : undefined;
    } catch {
      return undefined;
    }
  }, [formData.metadata]);

  const metadataJsonStatus = useMemo(
    () => getJsonStatus(formData.metadata),
    [formData.metadata]
  );
  const isAvatarFrame = formData.type === ITEM_TYPES.AVATAR_FRAME;
  const isBadge = formData.type === ITEM_TYPES.BADGE;
  const supportsDuration = itemSupportsDuration(formData.type);
  const isCodeDelivery = formData.fulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY;
  const isAsyncManual = formData.fulfillmentMode === FULFILLMENT_MODES.ASYNC_MANUAL;
  const isCustomProp = formData.type === ITEM_TYPES.CUSTOM;

  const allowLedgerPay = formData.payMode === 'ledger' || formData.payMode === 'both';
  const showFiatInput = formData.payMode === 'fiat' || formData.payMode === 'both';

  // 折叠栏摘要标签，让管理员不展开也能一眼看出是否配了特殊规则
  const advancedSummaryTags = useMemo(() => {
    const tags = [];
    if (formData.maxPurchasePerUser) tags.push(`限购 ${formData.maxPurchasePerUser} 件`);
    if (formData.saleStartAt || formData.saleEndAt) tags.push('定时售卖');
    if (formData.displayOrder && Number(formData.displayOrder) !== 0) {
      tags.push(`排序 ${formData.displayOrder}`);
    }
    return tags;
  }, [
    formData.maxPurchasePerUser,
    formData.saleStartAt,
    formData.saleEndAt,
    formData.displayOrder,
  ]);

  const handleSubmit = () => {
    if (!formData.name.trim()) return;
    if (isBadge) {
      if (!selectedBadgeId) {
        toast.error('请选择要关联的勋章');
        return;
      }
      if (formData.isActive && occupiedBadgeIds.has(Number(selectedBadgeId))) {
        toast.error('该勋章已关联其他在售商品，每枚勋章最多上架 1 个在售商品');
        return;
      }
    }
    if (metadataJsonStatus === 'invalid') {
      toast.error('元数据 JSON 格式有误，请修正后再保存');
      return;
    }

    const fiatPriceFen =
      showFiatInput && fiatPriceInput !== '' ? parseCurrencyInput(fiatPriceInput, 2) : null;
    const validFiatFen = fiatPriceFen && fiatPriceFen > 0 ? fiatPriceFen : null;

    if (showFiatInput && !validFiatFen) {
      toast.error('请填写大于 0 的人民币售价');
      return;
    }

    const saleStartIso = toIsoOrNull(formData.saleStartAt);
    const saleEndIso = toIsoOrNull(formData.saleEndAt);
    if (saleStartIso && saleEndIso && new Date(saleEndIso) <= new Date(saleStartIso)) {
      toast.error('停售时间必须晚于开售时间');
      return;
    }

    const minorUnitPrice = allowLedgerPay
      ? Math.max(0, parseCurrencyInput(formData.price, selectedCurrencyPrecision))
      : 0;

    const checkoutSchema =
      formData.checkoutPreset && formData.checkoutPreset !== 'none'
        ? CHECKOUT_FORM_PRESETS[formData.checkoutPreset] || null
        : null;

    let finalMetadata = formData.metadata;
    if (isCodeDelivery || formData.usageGuide.trim()) {
      try {
        const metaObj = finalMetadata ? JSON.parse(finalMetadata) : {};
        if (formData.usageGuide.trim()) {
          metaObj.usageGuide = formData.usageGuide.trim();
        } else {
          delete metaObj.usageGuide;
        }
        finalMetadata = Object.keys(metaObj).length > 0 ? JSON.stringify(metaObj, null, 2) : '';
      } catch {
        // 已校验
      }
    }

    const effectiveStockMode = isCodeDelivery ? STOCK_MODES.CODE_POOL : STOCK_MODES.COUNTER;
    const effectiveFulfillmentMode = isBadge
      ? FULFILLMENT_MODES.INSTANT_GRANT
      : formData.fulfillmentMode;
    const isInventoryMode = effectiveFulfillmentMode === FULFILLMENT_MODES.INSTANT_INVENTORY;
    const parsedDurationDays =
      supportsDuration && formData.durationDays !== '' && formData.durationDays !== null
        ? parseInt(formData.durationDays, 10)
        : null;
    if (supportsDuration && formData.durationDays !== '' && (!parsedDurationDays || parsedDurationDays <= 0)) {
      toast.error('有效天数必须为正整数（留空表示永久）');
      return;
    }

    onSubmit({
      type: formData.type,
      category: formData.category,
      fulfillmentMode: effectiveFulfillmentMode,
      stockMode: effectiveStockMode,
      consumeType: isBadge ? 'non_consumable' : (isInventoryMode ? formData.consumeType : 'consumable'),
      name: formData.name.trim(),
      description: formData.description,
      allowLedgerPay,
      price: minorUnitPrice,
      currencyCode: formData.currencyCode,
      fiatPriceFen: validFiatFen,
      imageUrl: formData.imageUrl,
      stock:
        effectiveStockMode === STOCK_MODES.CODE_POOL
          ? null
          : (formData.stock === null || formData.stock === '' ? null : Number(formData.stock)),
      maxOwn:
        isInventoryMode && formData.consumeType === 'consumable'
          ? (formData.maxOwn === null || formData.maxOwn === '' ? null : Number(formData.maxOwn))
          : null,
      maxPurchasePerUser:
        formData.maxPurchasePerUser === null || formData.maxPurchasePerUser === ''
          ? null
          : Number(formData.maxPurchasePerUser),
      durationDays: supportsDuration ? parsedDurationDays : null,
      isGiftable: formData.isGiftable,
      saleStartAt: saleStartIso,
      saleEndAt: saleEndIso,
      checkoutSchema,
      displayOrder: Number(formData.displayOrder) || 0,
      isActive: formData.isActive,
      metadata: finalMetadata,
    });
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={mode === 'create' ? '新建商品' : '编辑商品'}
      description={mode === 'create' ? '选择商品形态后填写名称与售价即可上架' : '修改商品信息与规则'}
      maxWidth="sm:max-w-xl"
      submitText={mode === 'create' ? '创建商品' : '保存修改'}
      loading={submitting}
      onSubmit={handleSubmit}
      disabled={!formData.name.trim()}
    >
      <div className="space-y-5 py-1">
        {/* 1. 选择商品类型（直观卡片，自动预设履约方式与表单） */}
        <div className="space-y-2">
          <Label className="text-xs font-medium text-muted-foreground">商品类型</Label>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {registeredTypes.map((entry) => {
              const selected =
                formData.type === entry.type ||
                (entry.type === ITEM_TYPES.PHYSICAL && formData.type === ITEM_TYPES.PRIZE);
              return (
                <button
                  key={entry.type}
                  type="button"
                  onClick={() => handleTypeSelect(entry.type)}
                  className={cn(
                    'flex flex-col items-start gap-1 rounded-lg border p-2.5 text-left transition-colors cursor-pointer',
                    selected
                      ? 'border-primary bg-primary/5 text-foreground'
                      : 'border-border bg-background hover:bg-muted/50 text-muted-foreground'
                  )}
                >
                  <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                    <ItemTypeIcon
                      type={entry.type}
                      className={cn('h-4 w-4 shrink-0', selected ? 'text-primary' : 'text-muted-foreground')}
                    />
                    <span className="truncate">{entry.label}</span>
                  </div>
                  {entry.description && (
                    <span className="text-[11px] leading-snug text-muted-foreground line-clamp-1">
                      {entry.description}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. 类型专属快捷配置（仅在对应类型下出现） */}
        {isBadge && (
          <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
            <Label htmlFor="shopItemBadge">关联勋章 *（仅限人工/商城专属勋章）</Label>
            <Select value={selectedBadgeId} onValueChange={handleBadgeSelect}>
              <SelectTrigger id="shopItemBadge" className="w-full bg-background">
                <SelectValue placeholder="选择一个 manual 类型勋章（自动填充名称与图标）" />
              </SelectTrigger>
              <SelectContent>
                {loadingBadges ? (
                  <div className="p-2 text-center text-sm text-muted-foreground">加载中...</div>
                ) : manualBadges.length > 0 ? (
                  manualBadges.map((badge) => {
                    const isOccupied = occupiedBadgeIds.has(Number(badge.id));
                    return (
                      <SelectItem
                        key={badge.id}
                        value={badge.id.toString()}
                        disabled={isOccupied}
                      >
                        <div className="flex items-center gap-2">
                          <img src={badge.iconUrl} className="w-4 h-4 object-contain" alt="" />
                          <span>{badge.name}</span>
                          {isOccupied && (
                            <span className="text-[11px] text-muted-foreground">（已上架）</span>
                          )}
                        </div>
                      </SelectItem>
                    );
                  })
                ) : (
                  <div className="p-2 text-center text-sm text-muted-foreground">
                    暂无可上架的人工/商城勋章（请先在「勋章管理」创建解锁方式为「人工发放」的勋章）
                  </div>
                )}
              </SelectContent>
            </Select>
            <p className="text-[11px] text-muted-foreground">
              购买后直接写入用户勋章库（不占道具背包）；自动成就类勋章不可售卖，同一勋章最多上架 1 个在售商品。
            </p>
          </div>
        )}

        {/* 3. 基本信息：名称 + 描述 */}
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="shopItemName">商品名称 *</Label>
            <Input
              id="shopItemName"
              value={formData.name}
              onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))}
              placeholder={
                isCodeDelivery
                  ? '例如：外站邀请码 / 软件 VIP 兑换码'
                  : isAsyncManual
                    ? '例如：社区定制 T 恤 / 季度周边礼盒'
                    : '输入商品名称'
              }
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="shopItemDescription">商品简介</Label>
            <Textarea
              id="shopItemDescription"
              value={formData.description}
              onChange={(e) => setFormData((prev) => ({ ...prev, description: e.target.value }))}
              placeholder="简短介绍商品用途或权益（选填）"
              rows={2}
              className="resize-none"
            />
          </div>
        </div>

        {/* 卡密使用说明 / 实物收货默认提示 */}
        {isCodeDelivery && (
          <div className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-3">
            <Label htmlFor="shopItemUsageGuide">使用说明（买家查看卡密时可见，选填）</Label>
            <Textarea
              id="shopItemUsageGuide"
              value={formData.usageGuide}
              onChange={(e) => setFormData((prev) => ({ ...prev, usageGuide: e.target.value }))}
              placeholder="例如：前往 xxx.com 注册页面粘贴邀请码即可使用"
              rows={2}
              className="resize-none bg-background text-sm"
            />
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <Info className="h-3.5 w-3.5 shrink-0" />
              保存商品后，在列表点击「卡密池」导入单次或多次码，库存将自动计算。
            </p>
          </div>
        )}

        {isAsyncManual && (
          <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
            <Label className="text-xs font-medium">买家下单需要填写什么？</Label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setFormData((prev) => ({ ...prev, checkoutPreset: 'shipping' }))}
                className={cn(
                  'rounded-lg border p-2.5 text-left transition-colors cursor-pointer bg-background',
                  formData.checkoutPreset === 'shipping'
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:bg-muted/50'
                )}
              >
                <div className="text-xs font-medium text-foreground">快递收货地址</div>
                <div className="text-[11px] text-muted-foreground mt-0.5">
                  寄实物用：收集姓名、电话、地址、备注
                </div>
              </button>
              <button
                type="button"
                onClick={() => setFormData((prev) => ({ ...prev, checkoutPreset: 'contact' }))}
                className={cn(
                  'rounded-lg border p-2.5 text-left transition-colors cursor-pointer bg-background',
                  formData.checkoutPreset === 'contact'
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:bg-muted/50'
                )}
              >
                <div className="text-xs font-medium text-foreground">联系方式 / 外部账号</div>
                <div className="text-[11px] text-muted-foreground mt-0.5">
                  人工发奖/服务用：收集微信/邮箱/账号，不问住址
                </div>
              </button>
            </div>
          </div>
        )}

        {/* 4. 定价与库存（三选一支付方式，零术语） */}
        <div className="space-y-3 rounded-lg border border-border p-3.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <Label className="text-sm font-medium">定价与库存</Label>
            <div className="inline-flex rounded-md border border-border bg-muted/40 p-0.5">
              {PAY_MODES.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => setFormData((prev) => ({ ...prev, payMode: m.value }))}
                  className={cn(
                    'px-2.5 py-1 text-xs font-medium rounded-sm transition-colors cursor-pointer',
                    formData.payMode === m.value
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>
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
                    step={selectedCurrencyPrecision > 0 ? (1 / 10 ** selectedCurrencyPrecision).toFixed(selectedCurrencyPrecision) : '1'}
                    value={formData.price}
                    onChange={(e) => setFormData((prev) => ({ ...prev, price: e.target.value }))}
                    placeholder="0"
                    className="tabular-nums"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="shopItemCurrency" className="text-xs">货币</Label>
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
                <Label htmlFor="shopItemFiatPrice" className="text-xs">人民币售价（元）*</Label>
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
                <Label htmlFor="shopItemStock" className="text-xs">库存（留空不限）</Label>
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

        {/* 4.5 有效天数（头像框 / 勋章支持限时或永久） */}
        {supportsDuration && (
          <div className="space-y-2 rounded-lg border border-border p-3.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <Label htmlFor="shopItemDurationDays" className="text-sm font-medium">
                有效时长（留空为永久）
              </Label>
              <div className="flex flex-wrap gap-1">
                {DURATION_PRESETS.map((preset) => (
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
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, durationDays: e.target.value }))
                }
                placeholder="永久有效"
                className="w-36 h-8 text-sm tabular-nums"
              />
              <span className="text-xs text-muted-foreground">
                天（限时期间再次购买将自动顺延天数）
              </span>
            </div>
          </div>
        )}

        {/* 5. 头像框可视化样式编辑器 或 普通商品图片上传 */}
        {isAvatarFrame ? (
          <AvatarFrameVisualEditor
            metadata={formData.metadata}
            imageUrl={formData.imageUrl}
            onMetadataChange={(nextMeta) =>
              setFormData((prev) => ({ ...prev, metadata: nextMeta }))
            }
            onImageUrlChange={(nextUrl) =>
              setFormData((prev) => ({ ...prev, imageUrl: nextUrl }))
            }
            previewUser={user}
          />
        ) : (
          <div className="space-y-2">
            <Label htmlFor="shopItemImageUrl">商品图片（选填）</Label>
            <ImageUpload
              value={formData.imageUrl}
              onChange={(url) => setFormData((prev) => ({ ...prev, imageUrl: url }))}
              category="items"
              placeholder="点击或拖拽上传商品图片"
            />
            <Input
              id="shopItemImageUrl"
              value={formData.imageUrl}
              onChange={(e) => setFormData((prev) => ({ ...prev, imageUrl: e.target.value }))}
              placeholder="或直接粘贴图片 URL"
              className="text-xs h-8"
              spellCheck={false}
            />
          </div>
        )}

        {/* 6. 立即上架开关 */}
        <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3.5 py-2.5">
          <div className="space-y-0.5">
            <Label htmlFor="shopItemIsActive" className="text-sm font-medium cursor-pointer">
              立即上架
            </Label>
            <p className="text-xs text-muted-foreground">关闭后仅管理员可见，用户无法在商城看到</p>
          </div>
          <Switch
            id="shopItemIsActive"
            checked={formData.isActive}
            onCheckedChange={(checked) => setFormData((prev) => ({ ...prev, isActive: checked }))}
          />
        </div>

        {/* 7. 折叠区：更多设置（限购、赠送、定时售卖、排序、表单与高级元数据） */}
        <div className="rounded-lg border border-border">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4" />
              更多设置（限购、定时售卖、赠送、排序）
            </span>
            <span className="flex items-center gap-1.5">
              {!showAdvanced &&
                advancedSummaryTags.map((tag) => (
                  <Badge key={tag} variant="secondary" className="text-[10px] font-normal">
                    {tag}
                  </Badge>
                ))}
              <ChevronDown
                className={cn('h-4 w-4 transition-transform duration-200', showAdvanced && 'rotate-180')}
              />
            </span>
          </button>

          {showAdvanced && (
            <div className="border-t border-border px-3.5 py-3.5 space-y-4">
              {/* 限购、排序、允许赠送 */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="shopItemMaxPurchase" className="text-xs">每人累计限购</Label>
                  <Input
                    id="shopItemMaxPurchase"
                    type="number"
                    min="1"
                    value={formData.maxPurchasePerUser === null ? '' : formData.maxPurchasePerUser}
                    onChange={(e) =>
                      setFormData((prev) => ({
                        ...prev,
                        maxPurchasePerUser: e.target.value === '' ? null : e.target.value,
                      }))
                    }
                    placeholder="不限"
                    className="tabular-nums h-9"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="shopItemDisplayOrder" className="text-xs">展示排序（越小越前）</Label>
                  <Input
                    id="shopItemDisplayOrder"
                    type="number"
                    value={formData.displayOrder}
                    onChange={(e) => setFormData((prev) => ({ ...prev, displayOrder: e.target.value }))}
                    placeholder="0"
                    className="tabular-nums h-9"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 rounded-md border border-border px-3 h-9 self-end">
                  <Label htmlFor="shopItemIsGiftable" className="text-xs font-medium cursor-pointer">
                    允许赠送好友
                  </Label>
                  <Switch
                    id="shopItemIsGiftable"
                    checked={formData.isGiftable}
                    onCheckedChange={(checked) => setFormData((prev) => ({ ...prev, isGiftable: checked }))}
                  />
                </div>
              </div>

              {/* 仅自定义道具需要调整消耗属性与背包持有上限 */}
              {isCustomProp && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="shopItemConsumeType" className="text-xs">背包消耗属性</Label>
                    <Select
                      value={formData.consumeType}
                      onValueChange={(value) =>
                        setFormData((prev) => ({
                          ...prev,
                          consumeType: value,
                          ...(value === 'non_consumable' ? { maxOwn: null } : {}),
                        }))
                      }
                    >
                      <SelectTrigger id="shopItemConsumeType" className="w-full h-9">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="consumable">消耗品（可叠加、使用即消耗）</SelectItem>
                        <SelectItem value="non_consumable">非消耗品（单用户仅持有 1 个）</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {formData.consumeType === 'consumable' && (
                    <div className="space-y-1.5">
                      <Label htmlFor="shopItemMaxOwn" className="text-xs">背包最大持有量</Label>
                      <Input
                        id="shopItemMaxOwn"
                        type="number"
                        min="1"
                        value={formData.maxOwn === null ? '' : formData.maxOwn}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            maxOwn: e.target.value === '' ? null : e.target.value,
                          }))
                        }
                        placeholder="不限"
                        className="tabular-nums h-9"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* 下单收集信息表单模板（自定义道具可按需开启） */}
              {isCustomProp && (
                <div className="space-y-1.5">
                  <Label htmlFor="shopItemCheckoutPreset" className="text-xs">买家下单收集信息</Label>
                  <Select
                    value={formData.checkoutPreset}
                    onValueChange={(value) => setFormData((prev) => ({ ...prev, checkoutPreset: value }))}
                  >
                    <SelectTrigger id="shopItemCheckoutPreset" className="w-full h-9">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(CHECKOUT_FORM_PRESETS).map(([key, tpl]) => (
                        <SelectItem key={key} value={key}>
                          {tpl.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {/* 定时开售/停售 */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="shopItemSaleStartAt" className="text-xs">开售时间（选填）</Label>
                  <Input
                    id="shopItemSaleStartAt"
                    type="datetime-local"
                    value={formData.saleStartAt}
                    onChange={(e) => setFormData((prev) => ({ ...prev, saleStartAt: e.target.value }))}
                    className="h-9"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="shopItemSaleEndAt" className="text-xs">停售时间（选填）</Label>
                  <Input
                    id="shopItemSaleEndAt"
                    type="datetime-local"
                    value={formData.saleEndAt}
                    onChange={(e) => setFormData((prev) => ({ ...prev, saleEndAt: e.target.value }))}
                    className="h-9"
                  />
                </div>
              </div>

              {/* 扩展元数据 JSON（非头像框收纳在此处） */}
              {!isAvatarFrame && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="shopItemMetadata" className="text-xs">扩展元数据（JSON，选填）</Label>
                    <JsonFormatActions
                      value={formData.metadata}
                      onFormat={(formatted) => setFormData((prev) => ({ ...prev, metadata: formatted }))}
                    />
                  </div>
                  <Textarea
                    id="shopItemMetadata"
                    value={formData.metadata}
                    onChange={(e) => setFormData((prev) => ({ ...prev, metadata: e.target.value }))}
                    placeholder='例如消耗品动作配置：{"action": "rename"}'
                    rows={3}
                    spellCheck={false}
                    className="font-mono text-xs resize-y"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </FormDialog>
  );
}
