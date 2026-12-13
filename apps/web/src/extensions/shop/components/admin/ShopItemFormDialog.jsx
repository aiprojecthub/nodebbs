'use client';

import { useState, useEffect, useMemo } from 'react';
import { toast } from 'sonner';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ITEM_TYPES, getItemTypeLabel } from '../../utils/itemTypes';
import { badgesApi } from '@/extensions/badges/api';
import { ledgerApi } from '@/extensions/ledger/api';
import { DEFAULT_CURRENCY_CODE } from '@/extensions/ledger/constants';
import UserAvatar from '@/components/user/UserAvatar';
import { useAuth } from '@/contexts/AuthContext';
import { FormDialog } from '@/components/common/FormDialog';
import { ImageUpload } from '@/components/common/ImageUpload';
import CopyButton from '@/components/common/CopyButton';
import { JsonFormatActions, getJsonStatus } from '@/components/common/JsonFormatActions';

// 头像框元数据示例
const CSS_FRAME_EXAMPLE = JSON.stringify(
  {
    border: '2px solid gold',
    shadow: '0 0 10px gold',
    animation: 'glow',
  },
  null,
  2
);

const IMAGE_FRAME_EXAMPLE = JSON.stringify(
  {
    type: 'image',
    imageUrl: '/uploads/frames/xxx.png',
    scale: 1.35,
    xOffset: '0px',
    yOffset: '0px',
    rotation: 0,
    opacity: 1,
    blendMode: 'normal',
  },
  null,
  2
);

/**
 * 创建/编辑商品的表单对话框
 * @param {Object} props
 * @param {boolean} props.open - 对话框打开状态
 * @param {Function} props.onOpenChange - 打开状态改变时的回调
 * @param {'create'|'edit'} props.mode - 表单模式
 * @param {Object} props.initialData - 编辑模式下的初始表单数据
 * @param {Function} props.onSubmit - 表单提交时的回调
 * @param {boolean} props.submitting - 提交进行中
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
    consumeType: 'non_consumable',
    name: '',
    description: '',
    price: 0,
    imageUrl: '',
    stock: null,
    maxOwn: null,
    displayOrder: 0,
    isActive: true,
    metadata: '',
    currencyCode: DEFAULT_CURRENCY_CODE,
  });

  const { user } = useAuth();
  const [currencies, setCurrencies] = useState([]);
  const [badges, setBadges] = useState([]);
  const [loadingBadges, setLoadingBadges] = useState(false);

  // 当类型为勋章时获取勋章列表
  useEffect(() => {
    if (open && formData.type === 'badge') {
      fetchBadges();
    }
  }, [open, formData.type]);

  const fetchBadges = async () => {
    try {
      setLoadingBadges(true);
      const data = await badgesApi.getAll();
      setBadges(data.items || []);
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

  // 获取可用货币列表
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

  useEffect(() => {
    if (mode === 'edit' && initialData) {
      setFormData({
        type: initialData.type,
        consumeType: initialData.consumeType || 'non_consumable',
        name: initialData.name,
        description: initialData.description || '',
        price: initialData.price,
        currencyCode: initialData.currencyCode || DEFAULT_CURRENCY_CODE,
        imageUrl: initialData.imageUrl || '',
        stock: initialData.stock,
        maxOwn: initialData.maxOwn,
        displayOrder: initialData.displayOrder || 0,
        isActive: initialData.isActive,
        metadata: initialData.metadata || '',
      });
    } else if (mode === 'create') {
      setFormData({
        type: ITEM_TYPES.AVATAR_FRAME,
        consumeType: 'non_consumable',
        name: '',
        description: '',
        price: 0,
        currencyCode: DEFAULT_CURRENCY_CODE,
        imageUrl: '',
        stock: null,
        maxOwn: null,
        displayOrder: 0,
        isActive: true,
        metadata: '',
      });
    }
  }, [mode, initialData, open]);

  // 解析已关联的勋章 ID
  const selectedBadgeId = useMemo(() => {
    try {
      const meta = formData.metadata ? JSON.parse(formData.metadata) : {};
      return meta.badgeId ? String(meta.badgeId) : undefined;
    } catch {
      return undefined;
    }
  }, [formData.metadata]);

  // 元数据 JSON 实时校验状态（编辑期避免将非法 JSON 透传给头像框预览）
  const metadataJsonStatus = useMemo(
    () => getJsonStatus(formData.metadata),
    [formData.metadata]
  );
  const previewMetadata = metadataJsonStatus === 'valid' ? formData.metadata : null;

  const handleSubmit = () => {
    if (!formData.name.trim()) {
      return;
    }
    if (metadataJsonStatus === 'invalid') {
      toast.error('元数据 JSON 格式有误，请修正后再保存');
      return;
    }
    onSubmit(formData);
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={mode === 'create' ? '新建商品' : '编辑商品'}
      description={mode === 'create' ? '创建一个新的商城商品' : '修改商品信息'}
      maxWidth="sm:max-w-2xl"
      submitText={mode === 'create' ? '创建' : '更新'}
      loading={submitting}
      onSubmit={handleSubmit}
      disabled={!formData.name.trim()}
    >
      <div className="space-y-6 py-2">
        {/* 区块一：基本信息 */}
        <div className="space-y-4">
          <h4 className="text-sm font-medium text-muted-foreground border-b border-border/60 pb-1.5">
            基本信息
          </h4>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="shopItemType">商品类型 *</Label>
              <Select
                value={formData.type}
                onValueChange={(value) =>
                  setFormData((prev) => ({ ...prev, type: value }))
                }
              >
                <SelectTrigger id="shopItemType" className="w-full">
                  <SelectValue placeholder="选择商品类型" />
                </SelectTrigger>
                <SelectContent>
                  {Object.values(ITEM_TYPES).map((type) => (
                    <SelectItem key={type} value={type}>
                      {getItemTypeLabel(type)}
                    </SelectItem>
                  ))}
                  {!Object.values(ITEM_TYPES).includes('badge') && (
                    <SelectItem value="badge">勋章</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="shopItemName">商品名称 *</Label>
              <Input
                id="shopItemName"
                value={formData.name}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, name: e.target.value }))
                }
                placeholder="输入商品名称"
              />
            </div>
          </div>

          {/* 勋章选择器（仅限勋章类型） */}
          {formData.type === 'badge' && (
            <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3.5">
              <Label htmlFor="shopItemBadge">关联勋章</Label>
              <Select value={selectedBadgeId} onValueChange={handleBadgeSelect}>
                <SelectTrigger id="shopItemBadge" className="w-full bg-background">
                  <SelectValue placeholder="选择一个现有勋章..." />
                </SelectTrigger>
                <SelectContent>
                  {loadingBadges ? (
                    <div className="p-2 text-center text-sm text-muted-foreground">
                      加载中...
                    </div>
                  ) : badges.length > 0 ? (
                    badges.map((badge) => (
                      <SelectItem key={badge.id} value={badge.id.toString()}>
                        <div className="flex items-center gap-2">
                          <img
                            src={badge.iconUrl}
                            className="w-4 h-4 object-contain"
                            alt=""
                          />
                          <span>{badge.name}</span>
                        </div>
                      </SelectItem>
                    ))
                  ) : (
                    <div className="p-2 text-center text-sm text-muted-foreground">
                      暂无可用勋章
                    </div>
                  )}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                选择勋章会自动填充名称、描述、图片与关联元数据
              </p>
            </div>
          )}

          {/* 描述 */}
          <div className="space-y-2">
            <Label htmlFor="shopItemDescription">商品描述</Label>
            <Textarea
              id="shopItemDescription"
              value={formData.description}
              onChange={(e) =>
                setFormData((prev) => ({
                  ...prev,
                  description: e.target.value,
                }))
              }
              placeholder="输入商品描述"
              rows={2}
              className="resize-none"
            />
          </div>
        </div>

        {/* 区块二：售价与库存 */}
        <div className="space-y-4">
          <h4 className="text-sm font-medium text-muted-foreground border-b border-border/60 pb-1.5">
            售价与库存
          </h4>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="space-y-2">
              <Label htmlFor="shopItemPrice">价格</Label>
              <Input
                id="shopItemPrice"
                type="number"
                min="0"
                value={formData.price}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, price: e.target.value }))
                }
                placeholder="0"
                className="tabular-nums"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="shopItemCurrency">货币</Label>
              <Select
                value={formData.currencyCode}
                onValueChange={(value) =>
                  setFormData((prev) => ({ ...prev, currencyCode: value }))
                }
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

            <div className="space-y-2">
              <Label htmlFor="shopItemStock">库存</Label>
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

            <div className="space-y-2">
              <Label htmlFor="shopItemDisplayOrder">显示排序</Label>
              <Input
                id="shopItemDisplayOrder"
                type="number"
                value={formData.displayOrder}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    displayOrder: e.target.value,
                  }))
                }
                placeholder="0"
                className="tabular-nums"
              />
            </div>
          </div>
        </div>

        {/* 区块三：素材与扩展配置 */}
        <div className="space-y-4">
          <h4 className="text-sm font-medium text-muted-foreground border-b border-border/60 pb-1.5">
            素材与扩展配置
          </h4>

          {/* 图片上传 */}
          <div className="space-y-2">
            <Label htmlFor="shopItemImageUrl">商品图片</Label>
            <ImageUpload
              value={formData.imageUrl}
              onChange={(url) =>
                setFormData((prev) => ({ ...prev, imageUrl: url }))
              }
              category={
                formData.type === ITEM_TYPES.AVATAR_FRAME ? 'frames' : 'items'
              }
              placeholder="点击或拖拽上传商品图片"
            />
            <Input
              id="shopItemImageUrl"
              value={formData.imageUrl}
              onChange={(e) =>
                setFormData((prev) => ({ ...prev, imageUrl: e.target.value }))
              }
              placeholder="或手动输入图片 URL"
              className="text-xs h-8"
              spellCheck={false}
            />
          </div>

          {/* 头像框实时预览（紧邻下方元数据配置，便于边改边看） */}
          {formData.type === ITEM_TYPES.AVATAR_FRAME && (
            <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-muted/20 px-4 py-3">
              <div className="space-y-0.5">
                <span className="text-sm font-medium text-foreground">
                  头像框实时预览
                </span>
                <p className="text-xs text-muted-foreground">
                  根据下方「元数据」JSON 实时渲染效果
                </p>
              </div>
              <div className="flex items-center gap-4 shrink-0">
                <div className="flex flex-col items-center gap-1">
                  <UserAvatar
                    name={user?.name || user?.username || 'Preview'}
                    size="lg"
                    url={user?.avatar}
                    frameMetadata={previewMetadata}
                  />
                  <span className="text-xs text-muted-foreground">大图</span>
                </div>
                <div className="flex flex-col items-center gap-1">
                  <UserAvatar
                    name={user?.name || user?.username || 'Preview'}
                    size="md"
                    url={user?.avatar}
                    frameMetadata={previewMetadata}
                  />
                  <span className="text-xs text-muted-foreground">中图</span>
                </div>
              </div>
            </div>
          )}

          {/* 元数据 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <Label htmlFor="shopItemMetadata">元数据（JSON 格式）</Label>
              <JsonFormatActions
                value={formData.metadata}
                onFormat={(formatted) =>
                  setFormData((prev) => ({ ...prev, metadata: formatted }))
                }
              />
            </div>

            <Textarea
              id="shopItemMetadata"
              value={formData.metadata}
              onChange={(e) =>
                setFormData((prev) => ({ ...prev, metadata: e.target.value }))
              }
              placeholder="输入 JSON 格式的元数据..."
              rows={4}
              spellCheck={false}
              className="font-mono text-xs resize-y"
            />

            {formData.type === ITEM_TYPES.AVATAR_FRAME && (
              <div className="flex items-center gap-2 flex-wrap">
                <CopyButton
                  value={CSS_FRAME_EXAMPLE}
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs gap-1.5"
                >
                  {({ copied }) => (copied ? '已复制' : '复制 CSS 样式示例')}
                </CopyButton>
                <CopyButton
                  value={IMAGE_FRAME_EXAMPLE}
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs gap-1.5"
                >
                  {({ copied }) => (copied ? '已复制' : '复制图片头像框示例')}
                </CopyButton>
              </div>
            )}
          </div>

          {/* 是否上架 */}
          <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3.5 py-3">
            <div className="space-y-0.5">
              <Label
                htmlFor="shopItemIsActive"
                className="text-sm font-medium cursor-pointer"
              >
                是否上架
              </Label>
              <p className="text-xs text-muted-foreground">
                下架后用户将无法在商城看到或购买此商品
              </p>
            </div>
            <Switch
              id="shopItemIsActive"
              checked={formData.isActive}
              onCheckedChange={(checked) =>
                setFormData((prev) => ({ ...prev, isActive: checked }))
              }
            />
          </div>
        </div>
      </div>
    </FormDialog>
  );
}
