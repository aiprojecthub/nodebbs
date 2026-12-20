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
import CopyButton from '@/components/common/CopyButton';
import Time from '@/components/common/Time';
import { shopApi } from '@/extensions/shop/api';

const CODE_STATUS_META = {
  available: { label: '可用', variant: 'default' },
  exhausted: { label: '已领完', variant: 'secondary' },
  disabled: { label: '已禁用', variant: 'outline' },
};

/**
 * 管理后台：卡密/码类商品卡密池管理对话框
 * 支持查看池内库存统计、批量导入（一码一用 / 一码多用 / 无限共享）、启停与删除未领卡密
 */
export function ShopCodePoolDialog({ open, onOpenChange, item, onChanged }) {
  const [activeTab, setActiveTab] = useState('list');
  const [codes, setCodes] = useState([]);
  const [summary, setSummary] = useState(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);

  // 导入表单状态
  const [rawText, setRawText] = useState('');
  const [maxClaims, setMaxClaims] = useState('1');
  const [expiresAt, setExpiresAt] = useState('');
  const [note, setNote] = useState('');
  const [importing, setImporting] = useState(false);

  const limit = 15;

  const fetchCodes = useCallback(async (targetPage = 1) => {
    if (!item?.id) return;
    setLoading(true);
    try {
      const res = await shopApi.admin.getItemCodes(item.id, { page: targetPage, limit });
      setCodes(res.items || []);
      setTotal(res.total || 0);
      setSummary(res.summary || null);
    } catch (error) {
      toast.error(error.message || '加载卡密池失败');
    } finally {
      setLoading(false);
    }
  }, [item?.id]);

  // 仅在弹窗打开或切换商品时重置到第 1 页并加载，避免翻页时循环重置回第 1 页
  useEffect(() => {
    if (open && item?.id) {
      setPage(1);
      fetchCodes(1);
    }
  }, [open, item?.id, fetchCodes]);

  const handleImport = async () => {
    if (!rawText.trim()) {
      toast.error('请输入要导入的卡密内容');
      return;
    }
    setImporting(true);
    try {
      const payload = {
        rawText,
        maxClaims: maxClaims === '' ? null : Number(maxClaims),
        expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
        note: note.trim() || null,
      };
      const res = await shopApi.admin.importItemCodes(item.id, payload);
      toast.success(res.message || '导入成功');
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

  const handleDelete = async (row) => {
    try {
      await shopApi.admin.deleteCode(row.id);
      toast.success('已删除未领取卡密');
      await fetchCodes(page);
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
        <div className="space-y-0.5 max-w-60">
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
      key: 'claimedCount',
      label: '领取进度',
      render: (val, row) => (
        <span className="text-xs tabular-nums">
          {val} / {row.maxClaims === null ? '∞' : row.maxClaims}
        </span>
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
      key: 'expiresAt',
      label: '有效期',
      render: (val) =>
        val ? <Time date={val} /> : <span className="text-xs text-muted-foreground">永不过期</span>,
    },
    {
      key: 'actions',
      label: '操作',
      align: 'right',
      render: (_, row) => (
        <div className="flex items-center justify-end gap-1">
          {row.status !== 'exhausted' && (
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
          )}
          {row.claimedCount === 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs text-destructive hover:text-destructive"
              onClick={() => handleDelete(row)}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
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
      description="支持批量导入外站邀请码、第三方卡密或管理员生成的本站邀请码（支持一码一用、一码多用或无限共享）"
      footer={
        <div className="flex justify-end p-6 pt-3">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </div>
      }
    >
      <div className="space-y-4 py-1">
        {/* 汇总指标 */}
        {summary && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-lg border border-border bg-muted/30 p-2.5">
              <div className="text-[11px] text-muted-foreground">剩余可售份数</div>
              <div className="text-lg font-bold tabular-nums">
                {summary.hasUnlimited ? '不限' : summary.remainingClaims}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-2.5">
              <div className="text-[11px] text-muted-foreground">可用码条数</div>
              <div className="text-lg font-bold tabular-nums">{summary.availableRows}</div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-2.5">
              <div className="text-[11px] text-muted-foreground">累计已发放份数</div>
              <div className="text-lg font-bold tabular-nums">{summary.totalClaimed}</div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-2.5">
              <div className="text-[11px] text-muted-foreground">总导入条数</div>
              <div className="text-lg font-bold tabular-nums">{summary.totalRows}</div>
            </div>
          </div>
        )}

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <div className="flex items-center justify-between gap-2">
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
              <Button variant="outline" size="sm" onClick={() => fetchCodes(page)}>
                <RefreshCw className="h-3.5 w-3.5 mr-1" />
                刷新
              </Button>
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

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="codePoolMaxClaims">单条可领次数</Label>
                <Input
                  id="codePoolMaxClaims"
                  type="number"
                  min="1"
                  value={maxClaims}
                  onChange={(e) => setMaxClaims(e.target.value)}
                  placeholder="留空表示不限次数"
                  className="tabular-nums"
                />
                <p className="text-[11px] text-muted-foreground">
                  1 = 一码一用；&gt;1 = 一码多用；留空 = 无限共享码
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="codePoolExpiresAt">卡密有效期（选填）</Label>
                <Input
                  id="codePoolExpiresAt"
                  type="datetime-local"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="codePoolNote">批次备注（选填）</Label>
                <Input
                  id="codePoolNote"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="如：4月外站合作码"
                  maxLength={200}
                />
              </div>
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
