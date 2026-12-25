'use client';

import { useState, useEffect, useCallback } from 'react';
import { Upload, Ban, CheckCircle2, Trash2, KeyRound, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { FormDialog } from '@/components/common/FormDialog';
import { DataTable } from '@/components/common/DataTable';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { confirm } from '@/components/common/ConfirmPopover';
import CopyButton from '@/components/common/CopyButton';
import Time from '@/components/common/Time';
import { shopApi } from '@/extensions/shop/api';

const CODE_STATUS_META = {
  available: { label: '可用', variant: 'default' },
  claimed: { label: '已发放', variant: 'secondary' },
  disabled: { label: '已禁用', variant: 'outline' },
};

/**
 * 管理后台：轻量卡密池管理对话框（一码一用，批量导入、启停与删除未发卡密）
 */
export function ShopCodePoolDialog({ open, onOpenChange, item, onChanged }) {
  const [activeTab, setActiveTab] = useState('list');
  const [statusFilter, setStatusFilter] = useState('all');
  const [codes, setCodes] = useState([]);
  const [summary, setSummary] = useState(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);

  const [rawText, setRawText] = useState('');
  const [note, setNote] = useState('');
  const [importing, setImporting] = useState(false);

  const limit = 15;

  const fetchCodes = useCallback(async (targetPage = 1, targetStatus = statusFilter) => {
    if (!item?.id) return;
    setLoading(true);
    try {
      const res = await shopApi.admin.getItemCodes(item.id, {
        page: targetPage,
        limit,
        ...(targetStatus && targetStatus !== 'all' ? { status: targetStatus } : {}),
      });
      setCodes(res.items || []);
      setTotal(res.total || 0);
      setSummary(res.summary || null);
    } catch (error) {
      toast.error(error.message || '加载卡密池失败');
    } finally {
      setLoading(false);
    }
  }, [item?.id, statusFilter]);

  useEffect(() => {
    if (open && item?.id) {
      setPage(1);
      fetchCodes(1, statusFilter);
    }
  }, [open, item?.id, statusFilter, fetchCodes]);

  const handleImport = async () => {
    if (!rawText.trim()) {
      toast.error('请输入要导入的卡密内容');
      return;
    }
    setImporting(true);
    try {
      const res = await shopApi.admin.importItemCodes(item.id, {
        rawText,
        note: note.trim() || null,
      });
      toast.success(
        `导入完成：新增 ${res.importedCount ?? 0} 条${res.duplicateCount ? `，跳过重复 ${res.duplicateCount} 条` : ''}`
      );
      setRawText('');
      setNote('');
      setActiveTab('list');
      setPage(1);
      await fetchCodes(1);
      onChanged?.();
    } catch (error) {
      toast.error(error.message || '导入失败');
    } finally {
      setImporting(false);
    }
  };

  const handleToggleStatus = async (row) => {
    const nextStatus = row.status === 'disabled' ? 'available' : 'disabled';
    try {
      await shopApi.admin.updateCodeStatus(row.id, nextStatus);
      toast.success(nextStatus === 'disabled' ? '已禁用卡密' : '已重新启用卡密');
      await fetchCodes(page);
      onChanged?.();
    } catch (error) {
      toast.error(error.message || '操作失败');
    }
  };

  const handleDelete = async (e, row) => {
    const ok = await confirm(e, {
      title: '删除未发放卡密',
      description: `确认永久删除卡密「${row.code}」吗？删除后无法恢复。`,
      confirmText: '确认删除',
      variant: 'destructive',
    });
    if (!ok) return;
    try {
      await shopApi.admin.deleteCode(row.id);
      toast.success('已删除未发放卡密');
      await fetchCodes(page, statusFilter);
      onChanged?.();
    } catch (error) {
      toast.error(error.message || '删除失败');
    }
  };

  const columns = [
    {
      key: 'code',
      label: '卡密 / 邀请码',
      render: (val, row) => (
        <div className="space-y-0.5 max-w-64">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-xs truncate" title={val}>{val}</span>
            <CopyButton value={val} variant="ghost" size="sm" className="h-5 px-1.5 text-[10px]">
              {({ copied }) => (copied ? '已复制' : '复制')}
            </CopyButton>
          </div>
          {row.secret && (
            <div className="font-mono text-[11px] text-muted-foreground truncate" title={row.secret}>
              附加: {row.secret}
            </div>
          )}
          {row.note && <div className="text-[11px] text-muted-foreground">{row.note}</div>}
        </div>
      ),
    },
    {
      key: 'status',
      label: '状态',
      render: (val) => {
        const meta = CODE_STATUS_META[val] || { label: val, variant: 'outline' };
        return <Badge variant={meta.variant}>{meta.label}</Badge>;
      },
    },
    {
      key: 'orderNo',
      label: '关联订单',
      render: (val, row) =>
        val ? (
          <div className="space-y-0.5">
            <div className="font-mono text-xs">{val}</div>
            {row.claimedAt && (
              <div className="text-[11px] text-muted-foreground">
                <Time date={row.claimedAt} fromNow />
              </div>
            )}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        ),
    },
    {
      key: 'actions',
      label: '操作',
      align: 'right',
      render: (_, row) =>
        row.status === 'claimed' ? null : (
          <div className="flex items-center justify-end gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs gap-1"
              onClick={() => handleToggleStatus(row)}
            >
              {row.status === 'disabled' ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  启用
                </>
              ) : (
                <>
                  <Ban className="h-3.5 w-3.5" />
                  禁用
                </>
              )}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs text-destructive hover:text-destructive"
              onClick={(e) => handleDelete(e, row)}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        ),
    },
  ];

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      maxWidth="sm:max-w-3xl"
      title={`卡密池管理 · ${item?.name || ''}`}
      description="一码一用，支持批量导入外站邀请码、第三方激活码或兑换码，购买后自动发码到订单"
      footer={
        <div className="flex justify-end p-6 pt-3">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </div>
      }
    >
      <div className="space-y-4 py-1">
        {summary && (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
            <div className="rounded-lg border border-border bg-muted/30 p-2.5">
              <div className="text-[11px] text-muted-foreground">当前可售</div>
              <div className="text-lg font-bold tabular-nums">{summary.usable}</div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-2.5">
              <div className="text-[11px] text-muted-foreground">可用条数</div>
              <div className="text-lg font-bold tabular-nums">{summary.available}</div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-2.5">
              <div className="text-[11px] text-muted-foreground">待支付预占</div>
              <div className="text-lg font-bold tabular-nums">{summary.pendingReserved ?? 0}</div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-2.5">
              <div className="text-[11px] text-muted-foreground">已发放</div>
              <div className="text-lg font-bold tabular-nums">{summary.claimed}</div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-2.5">
              <div className="text-[11px] text-muted-foreground">已禁用</div>
              <div className="text-lg font-bold tabular-nums">{summary.disabled ?? 0}</div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-2.5">
              <div className="text-[11px] text-muted-foreground">总导入</div>
              <div className="text-lg font-bold tabular-nums">{summary.total}</div>
            </div>
          </div>
        )}

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <TabsList>
              <TabsTrigger value="list" className="gap-1.5">
                <KeyRound className="h-3.5 w-3.5" />
                卡密列表
              </TabsTrigger>
              <TabsTrigger value="import" className="gap-1.5">
                <Upload className="h-3.5 w-3.5" />
                批量导入
              </TabsTrigger>
            </TabsList>

            {activeTab === 'list' && (
              <div className="flex items-center gap-2">
                <Select
                  value={statusFilter}
                  onValueChange={(v) => {
                    setStatusFilter(v);
                    setPage(1);
                  }}
                >
                  <SelectTrigger className="h-8 w-28 text-xs">
                    <SelectValue placeholder="全部状态" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部状态</SelectItem>
                    <SelectItem value="available">可用</SelectItem>
                    <SelectItem value="claimed">已发放</SelectItem>
                    <SelectItem value="disabled">已禁用</SelectItem>
                  </SelectContent>
                </Select>
                <Button variant="outline" size="sm" onClick={() => fetchCodes(page, statusFilter)}>
                  <RefreshCw className="h-3.5 w-3.5 mr-1" />
                  刷新
                </Button>
              </div>
            )}
          </div>

          <TabsContent value="list" className="mt-3">
            <DataTable
              columns={columns}
              data={codes}
              loading={loading}
              pagination={{
                page,
                limit,
                total,
                onPageChange: (p) => {
                  setPage(p);
                  fetchCodes(p);
                },
              }}
              emptyMessage="卡密池为空，请切换至「批量导入」添加卡密或邀请码"
            />
          </TabsContent>

          <TabsContent value="import" className="mt-3 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="codePoolRawText">卡密内容（每行一条，最多 1000 条）</Label>
              <Textarea
                id="codePoolRawText"
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder={'每行输入一个邀请码或卡密，如需附带密码/链接请用四个横杠分隔：\nINVITE-AAAA-1111\nCARD-BBBB-2222----PIN9988'}
                rows={7}
                spellCheck={false}
                className="font-mono text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="codePoolNote">备注（选填）</Label>
              <Input
                id="codePoolNote"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="如：4月外站合作码"
                maxLength={200}
              />
            </div>

            <div className="flex justify-end">
              <Button onClick={handleImport} disabled={importing || !rawText.trim()}>
                <Upload className="h-4 w-4 mr-1.5" />
                {importing ? '导入中...' : '确认导入到卡密池'}
              </Button>
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </FormDialog>
  );
}
