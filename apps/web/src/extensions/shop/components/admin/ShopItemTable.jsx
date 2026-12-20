import { DataTable } from '@/components/common/DataTable';
import { ActionMenu } from '@/components/common/ActionMenu';
import { Badge } from '@/components/ui/badge';
import UserAvatar from '@/components/user/UserAvatar';
import { useAuth } from '@/contexts/AuthContext';

import { Edit, Trash2, KeyRound, Gift, Eye, EyeOff } from 'lucide-react';
import { ItemTypeIcon } from '@/extensions/shop/components/shared/ItemTypeIcon';
import {
  ITEM_TYPES,
  getItemTypeLabel,
  getFulfillmentModeLabel,
  resolveItemFiatPriceFen,
  itemSupportsDuration,
  FULFILLMENT_MODES,
  STOCK_MODES,
} from '@/extensions/shop/utils/itemTypes';
import { useLedger } from '@/extensions/ledger/contexts/LedgerContext';
import { formatCurrencyAmount } from '@/extensions/ledger/utils/formatters';
import { formatFen } from '@/lib/commerce';

/**
 * 管理后台商品列表表格
 */
export function ShopItemTable({
  items,
  loading,
  pagination,
  filter,
  onEdit,
  onDelete,
  onToggleActive,
  togglingItemId = null,
  onManageCodes,
  onGrant,
}) {
  const { user } = useAuth();
  const { currencies } = useLedger();

  const getCurrency = (code) => currencies.find((c) => c.code === code);

  const columns = [
    {
      label: 'ID',
      key: 'id',
      render: (value) => <span className="text-muted-foreground">#{value}</span>,
    },
    {
      label: '类型 / 履约',
      key: 'type',
      render: (value, row) => {
        const mode = row.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY;
        return (
          <div className="space-y-1">
            <div className="flex items-center gap-1.5">
              <ItemTypeIcon type={value} className="h-4 w-4 shrink-0" />
              <span className="text-sm">{getItemTypeLabel(value)}</span>
            </div>
            <Badge
              variant={mode === FULFILLMENT_MODES.ASYNC_MANUAL ? 'outline' : 'secondary'}
              className="text-[11px] font-normal"
            >
              {getFulfillmentModeLabel(mode)}
            </Badge>
          </div>
        );
      },
    },
    {
      label: '商品信息',
      key: 'name',
      render: (value, row) => (
        <div className="flex items-center gap-3">
          {row.type === ITEM_TYPES.AVATAR_FRAME ? (
            <div className="w-12 h-12 shrink-0 flex items-center justify-center rounded bg-muted/20">
              <UserAvatar
                url={user?.avatar}
                name={user?.name || user?.username || row.name}
                size="md"
                frameMetadata={row.metadata}
              />
            </div>
          ) : row.imageUrl ? (
            <div className="relative w-12 h-12 shrink-0 rounded bg-muted/30 overflow-hidden">
              <img
                src={row.imageUrl}
                alt={row.name}
                className="object-contain w-full h-full"
              />
            </div>
          ) : null}
          <div className="min-w-0">
            <div className="font-medium truncate max-w-52">{row.name}</div>
            {row.description && (
              <div className="text-xs text-muted-foreground line-clamp-1 max-w-56">
                {row.description}
              </div>
            )}
            <div className="flex flex-wrap gap-1 mt-1">
              {itemSupportsDuration(row.type) && (
                <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                  {row.durationDays ? `${row.durationDays}天` : '永久'}
                </Badge>
              )}
              {row.maxPurchasePerUser && (
                <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                  限购 {row.maxPurchasePerUser}
                </Badge>
              )}
              {row.isGiftable === false && (
                <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                  不可赠送
                </Badge>
              )}
              {(row.holderCount > 0 || row.orderCount > 0) && (
                <Badge variant="secondary" className="text-[10px] px-1.5 py-0 font-normal">
                  {row.holderCount > 0 ? `持有 ${row.holderCount}` : ''}
                  {row.holderCount > 0 && row.orderCount > 0 ? ' · ' : ''}
                  {row.orderCount > 0 ? `订单 ${row.orderCount}` : ''}
                </Badge>
              )}
            </div>
          </div>
        </div>
      ),
    },
    {
      label: '售价',
      key: 'price',
      render: (value, row) => {
        const curr = getCurrency(row.currencyCode);
        const allowLedger = row.allowLedgerPay !== false;
        const fiatFen = resolveItemFiatPriceFen(row);
        return (
          <div className="space-y-0.5 tabular-nums text-sm">
            {allowLedger && (
              <div className="font-semibold text-yellow-600">
                {formatCurrencyAmount(value, curr?.precision ?? 0)}{' '}
                <span className="text-xs font-normal text-muted-foreground">
                  {curr?.name || row.currencyCode}
                </span>
              </div>
            )}
            {fiatFen > 0 && (
              <div className="text-xs font-medium text-emerald-600">
                ¥{formatFen(fiatFen)}
                {!allowLedger && (
                  <span className="ml-1 text-[10px] text-muted-foreground">仅直购</span>
                )}
              </div>
            )}
          </div>
        );
      },
    },
    {
      label: '库存',
      key: 'stock',
      render: (value) => (
        <span>
          {value === null ? (
            <Badge variant="secondary">不限</Badge>
          ) : (
            <Badge variant={value > 10 ? 'default' : 'destructive'}>
              {value}
            </Badge>
          )}
        </span>
      ),
    },
    {
      label: '状态',
      key: 'isActive',
      render: (value, row) => (
        <div className="flex flex-col gap-1 items-start">
          <Badge variant={value ? 'default' : 'secondary'}>
            {value ? '上架' : '下架'}
          </Badge>
          {value && row.saleStatus === 'upcoming' && (
            <Badge variant="outline" className="text-[10px]">未开售</Badge>
          )}
          {value && row.saleStatus === 'ended' && (
            <Badge variant="outline" className="text-[10px] text-muted-foreground">已停售</Badge>
          )}
        </div>
      ),
    },
    {
      label: '排序',
      key: 'displayOrder',
      render: (value) => (
        <span className="text-muted-foreground tabular-nums">{value || 0}</span>
      ),
    },
    {
      label: '操作',
      key: 'operation',
      align: 'right',
      sticky: 'right',
      render: (value, row) => {
        const isCodePool =
          row.stockMode === STOCK_MODES.CODE_POOL ||
          row.fulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY;
        const canAdminGrant =
          (row.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY) === FULFILLMENT_MODES.INSTANT_INVENTORY ||
          row.fulfillmentMode === FULFILLMENT_MODES.INSTANT_GRANT;
        const canDelete = row.canDelete !== false;
        const actionItems = [
          ...(isCodePool && onManageCodes
            ? [
                {
                  label: '管理卡密池',
                  icon: KeyRound,
                  onClick: () => onManageCodes(row),
                },
              ]
            : []),
          ...(canAdminGrant && onGrant
            ? [
                {
                  label: '手动发放',
                  icon: Gift,
                  onClick: () => onGrant(row),
                },
              ]
            : []),
          ...(onToggleActive
            ? [
                {
                  label: row.isActive ? '下架商品' : '上架商品',
                  icon: row.isActive ? EyeOff : Eye,
                  onClick: () => onToggleActive(row),
                  disabled: togglingItemId === row.id,
                  variant: row.isActive ? 'warning' : 'default',
                },
              ]
            : []),
          {
            label: '编辑',
            icon: Edit,
            onClick: () => onEdit(row),
          },
          { separator: true },
          {
            label: canDelete ? '删除' : '删除（已有发放/订单记录）',
            icon: Trash2,
            onClick: (e) => onDelete(e, row),
            disabled: !canDelete,
            variant: 'destructive',
          },
        ];
        return <ActionMenu mode="dropdown" items={actionItems} />;
      },
    },
  ];

  return (
    <DataTable
      columns={columns}
      data={items}
      loading={loading}
      pagination={pagination}
      filter={filter}
    />
  );
}
