'use client';

import { useState, useEffect, useCallback } from 'react';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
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
import { DataTable } from '@/components/common/DataTable';
import { FormDialog } from '@/components/common/FormDialog';
import { confirm } from '@/components/common/ConfirmPopover';
import { ledgerApi } from '@/extensions/ledger/api';
import {
  formatCurrencyAmount,
  parseExactCurrencyInput,
  toEditableCurrencyValue,
} from '@/extensions/ledger/utils/formatters';

/**
 * 管理员：法币充值虚拟币套餐管理（归属 ledger 扩展，需配合可选 payment 扩展）
 */
export function LedgerRechargePackages() {
  const [packages, setPackages] = useState([]);
  const [currencies, setCurrencies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingPkg, setEditingPkg] = useState(null);
  const [saving, setSaving] = useState(false);
  const [pkgForm, setPkgForm] = useState({
    name: '',
    description: '',
    priceYuan: '10.00',
    targetCurrencyCode: '',
    creditDisplay: '100',
    bonusCurrencyCode: '',
    bonusDisplay: '0',
    isActive: true,
    displayOrder: 0,
  });

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [pkgList, currList] = await Promise.all([
        ledgerApi.admin.getRechargePackages(),
        ledgerApi.getCurrencies(),
      ]);
      setPackages(pkgList || []);
      setCurrencies(currList || []);
    } catch (error) {
      toast.error(error.message || '获取充值套餐失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const openCreate = () => {
    const defaultCurr = currencies.find((c) => c.code === 'gold') || currencies[0];
    setEditingPkg(null);
    setPkgForm({
      name: '',
      description: '',
      priceYuan: '10.00',
      targetCurrencyCode: defaultCurr?.code || 'credits',
      creditDisplay: '10',
      bonusCurrencyCode: '',
      bonusDisplay: '0',
      isActive: true,
      displayOrder: 0,
    });
    setDialogOpen(true);
  };

  const openEdit = (pkg) => {
    const targetPrec = currencies.find((c) => c.code === pkg.targetCurrencyCode)?.precision ?? 0;
    const bonusCode = pkg.bonusCurrencyCode || pkg.targetCurrencyCode;
    const bonusPrec = currencies.find((c) => c.code === bonusCode)?.precision ?? 0;
    setEditingPkg(pkg);
    setPkgForm({
      name: pkg.name,
      description: pkg.description || '',
      priceYuan: toEditableCurrencyValue(pkg.priceAmount, 2),
      targetCurrencyCode: pkg.targetCurrencyCode,
      creditDisplay: toEditableCurrencyValue(pkg.creditAmount, targetPrec),
      bonusCurrencyCode: pkg.bonusCurrencyCode || '',
      bonusDisplay: toEditableCurrencyValue(pkg.bonusAmount || 0, bonusPrec),
      isActive: pkg.isActive,
      displayOrder: pkg.displayOrder || 0,
    });
    setDialogOpen(true);
  };

  const handleSave = async () => {
    const targetPrec = currencies.find((c) => c.code === pkgForm.targetCurrencyCode)?.precision ?? 0;
    const bonusCode = pkgForm.bonusCurrencyCode || pkgForm.targetCurrencyCode;
    const bonusPrec = currencies.find((c) => c.code === bonusCode)?.precision ?? 0;

    const name = pkgForm.name.trim();
    const priceAmount = parseExactCurrencyInput(pkgForm.priceYuan, 2);
    const creditAmount = parseExactCurrencyInput(pkgForm.creditDisplay, targetPrec);
    const rawBonus = String(pkgForm.bonusDisplay ?? '').trim();
    const bonusAmount = rawBonus === '' ? 0 : parseExactCurrencyInput(rawBonus, bonusPrec);

    if (!name) {
      toast.error('请填写套餐名称');
      return;
    }
    if (priceAmount === null || priceAmount <= 0) {
      toast.error('请填写有效的法币售价（大于 0，最多保留两位小数）');
      return;
    }
    if (!pkgForm.targetCurrencyCode) {
      toast.error('请选择到账货币');
      return;
    }
    if (creditAmount === null || creditAmount <= 0) {
      toast.error(`请填写有效的基础到账数量（最多 ${targetPrec} 位小数）`);
      return;
    }
    if (bonusAmount === null || bonusAmount < 0) {
      toast.error(`请填写有效的赠送数量（非负数，最多 ${bonusPrec} 位小数）`);
      return;
    }

    const payload = {
      name,
      description: pkgForm.description.trim() || null,
      priceAmount,
      targetCurrencyCode: pkgForm.targetCurrencyCode,
      creditAmount,
      bonusCurrencyCode: pkgForm.bonusCurrencyCode || null,
      bonusAmount,
      isActive: pkgForm.isActive,
      displayOrder: Number(pkgForm.displayOrder) || 0,
    };

    setSaving(true);
    try {
      if (editingPkg) {
        await ledgerApi.admin.updateRechargePackage(editingPkg.id, payload);
        toast.success('套餐已更新');
      } else {
        await ledgerApi.admin.createRechargePackage(payload);
        toast.success('套餐已创建');
      }
      setDialogOpen(false);
      fetchData();
    } catch (error) {
      toast.error(error.message || '保存套餐失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (e, pkg) => {
    const confirmed = await confirm(e, {
      title: '确认删除充值套餐',
      description: `删除「${pkg.name}」后将无法恢复，确定继续吗？`,
      confirmText: '确认删除',
      variant: 'destructive',
    });
    if (!confirmed) return;

    try {
      await ledgerApi.admin.deleteRechargePackage(pkg.id);
      toast.success('套餐已删除');
      fetchData();
    } catch (error) {
      toast.error(error.message || '删除套餐失败');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button onClick={openCreate} className="gap-1.5">
          <Plus className="h-4 w-4" />
          新建套餐
        </Button>
      </div>

      <DataTable
        loading={loading}
        data={packages}
        emptyMessage="暂无充值套餐"
        columns={[
          { key: 'name', label: '套餐名称' },
          {
            key: 'priceAmount',
            label: '售价',
            render: (val) => (
              <span className="font-medium tabular-nums">¥{toEditableCurrencyValue(val, 2)}</span>
            ),
          },
          {
            key: 'creditAmount',
            label: '到账数量',
            render: (val, row) => (
              <span className="tabular-nums">
                {formatCurrencyAmount(val, row.targetCurrencyPrecision ?? 0)}{' '}
                {row.targetCurrencyName || row.targetCurrencyCode}
              </span>
            ),
          },
          {
            key: 'bonusAmount',
            label: '赠送',
            render: (val, row) =>
              Number(val) > 0 ? (
                <span className="text-amber-600 tabular-nums">
                  +{formatCurrencyAmount(val, row.bonusCurrencyPrecision ?? row.targetCurrencyPrecision ?? 0)}{' '}
                  {row.bonusCurrencyCode && row.bonusCurrencyCode !== row.targetCurrencyCode
                    ? (row.bonusCurrencyName || row.bonusCurrencyCode)
                    : ''}
                </span>
              ) : (
                '-'
              ),
          },
          {
            key: 'isActive',
            label: '状态',
            render: (val) => (
              <Badge variant={val ? 'default' : 'secondary'}>{val ? '上架' : '下架'}</Badge>
            ),
          },
          {
            key: 'actions',
            label: '操作',
            align: 'right',
            render: (_, row) => (
              <div className="flex justify-end gap-1">
                <Button variant="ghost" size="sm" onClick={() => openEdit(row)}>
                  编辑
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive"
                  onClick={(e) => handleDelete(e, row)}
                >
                  删除
                </Button>
              </div>
            ),
          },
        ]}
      />

      <FormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        title={editingPkg ? '编辑充值套餐' : '新建充值套餐'}
        loading={saving}
        onSubmit={handleSave}
      >
        <div className="space-y-4 py-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>套餐名称 *</Label>
              <Input
                value={pkgForm.name}
                onChange={(e) => setPkgForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="例如：10元金币包"
              />
            </div>
            <div className="space-y-1.5">
              <Label>法币售价（元）*</Label>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                value={pkgForm.priceYuan}
                onChange={(e) => setPkgForm((p) => ({ ...p, priceYuan: e.target.value }))}
                className="tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>到账货币 *</Label>
              <Select
                value={pkgForm.targetCurrencyCode}
                onValueChange={(v) => setPkgForm((p) => ({ ...p, targetCurrencyCode: v }))}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="选择到账货币" />
                </SelectTrigger>
                <SelectContent>
                  {currencies.map((c) => (
                    <SelectItem key={c.code} value={c.code}>
                      {c.name} ({c.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>基础到账数量 *</Label>
              <Input
                type="number"
                min="0"
                step="any"
                value={pkgForm.creditDisplay}
                onChange={(e) => setPkgForm((p) => ({ ...p, creditDisplay: e.target.value }))}
                className="tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>赠送币种（可选，默认同上）</Label>
              <Select
                value={pkgForm.bonusCurrencyCode || '_same'}
                onValueChange={(v) =>
                  setPkgForm((p) => ({ ...p, bonusCurrencyCode: v === '_same' ? '' : v }))
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="_same">同到账货币</SelectItem>
                  {currencies.map((c) => (
                    <SelectItem key={c.code} value={c.code}>
                      {c.name} ({c.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>赠送数量</Label>
              <Input
                type="number"
                min="0"
                step="any"
                value={pkgForm.bonusDisplay}
                onChange={(e) => setPkgForm((p) => ({ ...p, bonusDisplay: e.target.value }))}
                className="tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>套餐描述</Label>
            <Input
              value={pkgForm.description}
              onChange={(e) => setPkgForm((p) => ({ ...p, description: e.target.value }))}
              placeholder="例如：限时加赠 10%"
            />
          </div>

          <div className="flex items-center justify-between pt-2">
            <div className="flex items-center gap-2">
              <Switch
                checked={pkgForm.isActive}
                onCheckedChange={(v) => setPkgForm((p) => ({ ...p, isActive: v }))}
              />
              <Label>立即上架</Label>
            </div>
            <div className="flex items-center gap-2">
              <Label>排序</Label>
              <Input
                type="number"
                className="w-20 tabular-nums"
                value={pkgForm.displayOrder}
                onChange={(e) => setPkgForm((p) => ({ ...p, displayOrder: e.target.value }))}
              />
            </div>
          </div>
        </div>
      </FormDialog>
    </div>
  );
}
