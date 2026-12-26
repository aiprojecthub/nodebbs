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
  getRegisteredShopItemTypes,
  getShopItemTypeConfig,
  resolveItemFiatPriceFen,
  itemSupportsDuration,
  isCodePoolItemType,
} from '@/extensions/shop/utils/itemTypes';
import { shopApi } from '@/extensions/shop/api';
import { ItemTypeIcon } from '@/extensions/shop/components/shared/ItemTypeIcon';
import { AvatarFrameVisualEditor } from '@/extensions/shop/components/admin/AvatarFrameVisualEditor';
import { ShopItemPricingSection } from '@/extensions/shop/components/admin/ShopItemPricingSection';
import { clientExtensionRegistry } from '@/extensions/client';
import { ledgerApi } from '@/extensions/ledger/api';
import { DEFAULT_CURRENCY_CODE } from '@/extensions/ledger/constants';
import { parseCurrencyInput, toEditableCurrencyValue } from '@/extensions/ledger/utils/formatters';
import { detectPayMode } from '@/lib/commerce';
import { useAuth } from '@/contexts/AuthContext';
import { FormDialog } from '@/components/common/FormDialog';
import { ImageUpload } from '@/components/common/ImageUpload';
import { JsonFormatActions, getJsonStatus } from '@/components/common/JsonFormatActions';

/**
 * 创建/编辑商品表单对话框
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
    name: '',
    description: '',
    payMode: 'ledger',
    price: '0',
    currencyCode: DEFAULT_CURRENCY_CODE,
    imageUrl: '',
    stock: null,
    durationDays: '',
    isGiftable: true,
    buyerFormType: 'none',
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
  const hasPayment = Boolean(clientExtensionRegistry.getService('payment'));

  const registeredTypes = useMemo(() => {
    const list = getRegisteredShopItemTypes();
    return badgesService ? list : list.filter((entry) => entry.type !== ITEM_TYPES.BADGE);
  }, [badgesService]);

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
        .then((items) => setCurrencies(items.filter((c) => c.isActive)))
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
      const matchedCurr = currencies.find((c) => c.code === currCode);
      const currPrecision = matchedCurr?.precision ?? 0;
      const initialFiatFen = resolveItemFiatPriceFen(
        initialData,
        matchedCurr ? { currency: matchedCurr } : null
      );
      let parsedUsageGuide = '';
      try {
        const metaObj = initialData.metadata ? JSON.parse(initialData.metadata) : {};
        parsedUsageGuide = metaObj?.usageGuide || '';
      } catch {
        parsedUsageGuide = '';
      }
      setFormData({
        type: initialData.type,
        name: initialData.name,
        description: initialData.description || '',
        payMode: detectPayMode(initialData.allowLedgerPay, initialFiatFen),
        price: toEditableCurrencyValue(initialData.price, currPrecision),
        currencyCode: currCode,
        imageUrl: initialData.imageUrl || '',
        stock: initialData.stock,
        durationDays: initialData.durationDays ? String(initialData.durationDays) : '',
        isGiftable: initialData.isGiftable !== false,
        buyerFormType: initialData.buyerFormType || 'none',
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
        name: '',
        description: '',
        payMode: 'ledger',
        price: '0',
        currencyCode: DEFAULT_CURRENCY_CODE,
        imageUrl: '',
        stock: null,
        durationDays: '',
        isGiftable: def?.defaultGiftable !== false,
        buyerFormType: def?.defaultBuyerFormType || 'none',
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
      const matchedCurr = currencies.find((c) => c.code === currCode);
      const currPrecision = matchedCurr?.precision ?? 0;
      const resolvedFiatFen = resolveItemFiatPriceFen(
        initialData,
        matchedCurr ? { currency: matchedCurr } : null
      );
      setFormData((prev) => ({
        ...prev,
        ...(currPrecision > 0 ? { price: toEditableCurrencyValue(initialData.price, currPrecision) } : {}),
        payMode: detectPayMode(initialData.allowLedgerPay, resolvedFiatFen),
      }));
      if (resolvedFiatFen > 0) {
        setFiatPriceInput(toEditableCurrencyValue(resolvedFiatFen, 2));
      }
    }
  }, [open, mode, initialData, currencies]);

  const handleTypeSelect = (nextType) => {
    if (mode === 'edit') return;
    const config = getShopItemTypeConfig(nextType);
    setFormData((prev) => {
      const isChangingType = prev.type !== nextType;
      return {
        ...prev,
        type: nextType,
        ...(isChangingType ? { metadata: '', usageGuide: '' } : {}),
        ...(config
          ? {
              isGiftable: config.defaultGiftable,
              buyerFormType: config.defaultBuyerFormType,
            }
          : {}),
      };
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

  const metadataJsonStatus = useMemo(() => getJsonStatus(formData.metadata), [formData.metadata]);
  const isAvatarFrame = formData.type === ITEM_TYPES.AVATAR_FRAME;
  const isBadge = formData.type === ITEM_TYPES.BADGE;
  const isCodeDelivery = isCodePoolItemType(formData.type);
  const isPhysical = formData.type === ITEM_TYPES.PHYSICAL;
  const supportsDuration = itemSupportsDuration(formData.type);

  const allowLedgerPay = formData.payMode === 'ledger' || formData.payMode === 'both';
  const showFiatInput = hasPayment && (formData.payMode === 'fiat' || formData.payMode === 'both');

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

    if (isAvatarFrame && formData.isActive) {
      let frameMeta = {};
      try {
        frameMeta = formData.metadata ? JSON.parse(formData.metadata) : {};
      } catch {
        frameMeta = {};
      }
      const hasCssFrame = Boolean(frameMeta?.type && frameMeta.type !== 'image');
      const hasImageFrame = Boolean(
        (frameMeta?.type === 'image' && String(frameMeta?.imageUrl || '').trim()) ||
          String(formData.imageUrl || '').trim()
      );
      if (!hasCssFrame && !hasImageFrame) {
        toast.error('请先选择头像框样式或上传图片框素材后再上架');
        return;
      }
    }

    if (!isCodeDelivery && formData.stock !== null && formData.stock !== '') {
      const parsedStock = Number(formData.stock);
      if (!Number.isInteger(parsedStock) || parsedStock < 0) {
        toast.error('商品库存必须为不小于 0 的整数（留空表示不限）');
        return;
      }
    }

    const fiatPriceFen =
      showFiatInput && fiatPriceInput !== '' ? parseCurrencyInput(fiatPriceInput, 2) : null;
    const validFiatFen = fiatPriceFen && fiatPriceFen > 0 ? fiatPriceFen : null;
    if (showFiatInput && !validFiatFen) {
      toast.error('请填写大于 0 的人民币售价');
      return;
    }

    const minorUnitPrice = allowLedgerPay
      ? Math.max(0, parseCurrencyInput(formData.price, selectedCurrencyPrecision))
      : 0;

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
      name: formData.name.trim(),
      description: formData.description,
      allowLedgerPay,
      price: minorUnitPrice,
      currencyCode: formData.currencyCode,
      fiatPriceFen: validFiatFen,
      imageUrl: formData.imageUrl,
      stock: isCodeDelivery
        ? null
        : (formData.stock === null || formData.stock === '' ? null : Number(formData.stock)),
      durationDays: supportsDuration ? parsedDurationDays : null,
      isGiftable: formData.isGiftable,
      buyerFormType: isPhysical ? formData.buyerFormType : 'none',
      displayOrder: Number(formData.displayOrder) || 0,
      isActive: formData.isActive,
      metadata: finalMetadata || null,
    });
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={mode === 'create' ? '新建商品' : '编辑商品'}
      description={mode === 'create' ? '选择商品类型后填写名称与售价即可上架' : '修改商品信息与配置'}
      maxWidth="sm:max-w-xl"
      submitText={mode === 'create' ? '创建商品' : '保存修改'}
      loading={submitting}
      onSubmit={handleSubmit}
      disabled={!formData.name.trim()}
    >
      <div className="space-y-5 py-1">
        {/* 1. 选择商品类型（4 类与履约 1:1 绑定，编辑存量商品锁定类型） */}
        <div className="space-y-2">
          <Label className="text-xs font-medium text-muted-foreground">
            商品类型{mode === 'edit' ? '（编辑模式已锁定）' : ''}
          </Label>
          <div className="grid grid-cols-2 gap-2">
            {registeredTypes.map((entry) => {
              const selected = formData.type === entry.type;
              const locked = mode === 'edit' && !selected;
              return (
                <button
                  key={entry.type}
                  type="button"
                  disabled={mode === 'edit'}
                  onClick={() => handleTypeSelect(entry.type)}
                  className={cn(
                    'flex flex-col items-start gap-1 rounded-lg border p-2.5 text-left transition-colors',
                    mode === 'edit' ? 'cursor-not-allowed' : 'cursor-pointer',
                    selected
                      ? 'border-primary bg-primary/5 text-foreground'
                      : locked
                        ? 'border-border/50 bg-muted/20 text-muted-foreground opacity-50'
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

        {/* 2. 勋章绑定 */}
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
                      <SelectItem key={badge.id} value={badge.id.toString()} disabled={isOccupied}>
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
                    暂无可上架的人工/商城勋章（请先在「勋章管理」创建人工发放类型的勋章）
                  </div>
                )}
              </SelectContent>
            </Select>
          </div>
        )}

        {/* 3. 基本信息 */}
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
                  : isPhysical
                    ? '例如：社区定制 T 恤 / 周边礼盒'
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
              placeholder="介绍商品用途、权益或发货说明（选填，支持换行）"
              rows={4}
              className="resize-y min-h-24"
            />
            <p className="text-[11px] text-muted-foreground">
              商品列表展示前 2 行摘要，点击进入商品详情弹窗后完整展示（保留换行）。
            </p>
          </div>
        </div>

        {/* 卡密说明 */}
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
              保存后在商品列表点击「管理卡密池」导入卡密（一码一用），库存自动计算。
            </p>
          </div>
        )}

        {/* 实物/人工发奖信息收集类型 */}
        {isPhysical && (
          <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
            <Label className="text-xs font-medium">买家下单需要填写什么？</Label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {[
                { value: 'shipping', title: '快递收货地址', desc: '姓名、电话、地址、备注' },
                { value: 'contact', title: '联系方式/账号', desc: '微信/邮箱/外部账号' },
                { value: 'none', title: '无需填写', desc: '直接下单即可' },
              ].map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setFormData((prev) => ({ ...prev, buyerFormType: opt.value }))}
                  className={cn(
                    'rounded-lg border p-2.5 text-left transition-colors cursor-pointer bg-background',
                    formData.buyerFormType === opt.value
                      ? 'border-primary bg-primary/5'
                      : 'border-border hover:bg-muted/50'
                  )}
                >
                  <div className="text-xs font-medium text-foreground">{opt.title}</div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* 4. 定价、库存与有效时长 */}
        <ShopItemPricingSection
          formData={formData}
          setFormData={setFormData}
          fiatPriceInput={fiatPriceInput}
          setFiatPriceInput={setFiatPriceInput}
          currencies={currencies}
          selectedCurrencyPrecision={selectedCurrencyPrecision}
          hasPayment={hasPayment}
          isCodeDelivery={isCodeDelivery}
          supportsDuration={supportsDuration}
        />

        {/* 5. 头像框编辑器或普通图片上传 */}
        {isAvatarFrame ? (
          <AvatarFrameVisualEditor
            metadata={formData.metadata}
            imageUrl={formData.imageUrl}
            onMetadataChange={(nextMeta) => setFormData((prev) => ({ ...prev, metadata: nextMeta }))}
            onImageUrlChange={(nextUrl) => setFormData((prev) => ({ ...prev, imageUrl: nextUrl }))}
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

        {/* 7. 更多设置（赠送、排序、元数据） */}
        <div className="rounded-lg border border-border">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4" />
              更多设置（赠送、排序{!isAvatarFrame && !isBadge ? '、元数据' : ''}）
            </span>
            <span className="flex items-center gap-1.5">
              {!showAdvanced && formData.displayOrder !== 0 && (
                <Badge variant="secondary" className="text-[10px] font-normal">
                  排序 {formData.displayOrder}
                </Badge>
              )}
              <ChevronDown
                className={cn('h-4 w-4 transition-transform duration-200', showAdvanced && 'rotate-180')}
              />
            </span>
          </button>

          {showAdvanced && (
            <div className="border-t border-border px-3.5 py-3.5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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

              {!isAvatarFrame && !isBadge && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="shopItemMetadata" className="text-xs">扩展元数据 JSON（选填）</Label>
                    <JsonFormatActions
                      value={formData.metadata}
                      onFormat={(next) => setFormData((prev) => ({ ...prev, metadata: next }))}
                    />
                  </div>
                  <Textarea
                    id="shopItemMetadata"
                    value={formData.metadata}
                    onChange={(e) => setFormData((prev) => ({ ...prev, metadata: e.target.value }))}
                    placeholder='{"usageGuide": "..."}'
                    rows={3}
                    spellCheck={false}
                    className="font-mono text-xs"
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
