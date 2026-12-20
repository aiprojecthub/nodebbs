'use client';

import { useState, useEffect, useCallback } from 'react';
import { RefreshCw, Ban, Crown } from 'lucide-react';
import { toast } from 'sonner';
import { DataTable } from '@/components/common/DataTable';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { confirm } from '@/components/common/ConfirmPopover';
import Time from '@/components/common/Time';
import { membershipApi } from '@/extensions/membership/api';
import { MEMBER_STATUS_META } from '@/extensions/membership/constants';
import { formatRemainingDays } from '@/lib/commerce';

/**
 * 会员管理后台：会员持有记录 Tab（修复授予后在非第 1 页双请求 Bug）
 */
export function MembershipMembersTab({ refreshKey = 0, onChanged }) {
  const [members, setMembers] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);

  const limit = 20;

  const fetchMembers = useCallback(
    async (targetPage = page, status = statusFilter) => {
      setLoading(true);
      try {
        const res = await membershipApi.admin.getMembers({
          page: targetPage,
          limit,
          ...(status && status !== 'all' ? { status } : {}),
        });
        setMembers(res?.items || []);
        setTotal(res?.total || 0);
      } catch (error) {
        toast.error(error.message || '加载会员列表失败');
      } finally {
        setLoading(false);
      }
    },
    [page, statusFilter]
  );

  useEffect(() => {
    fetchMembers(page, statusFilter);
  }, [page, statusFilter, refreshKey, fetchMembers]);

  const handleRevoke = async (e, row) => {
    const ok = await confirm(e, {
      title: '撤销会员记录',
      description: `确认撤销用户「${row.userName || row.username}」的「${row.planName}」吗？若为当前生效会员，将自动顺延队列并同步回收 RBAC 角色。`,
      confirmText: '确认撤销',
      variant: 'destructive',
    });
    if (!ok) return;

    try {
      await membershipApi.admin.revokeMember(row.id, '管理员手动撤销');
      toast.success('已撤销会员并同步角色权限');
      await fetchMembers(page, statusFilter);
      onChanged?.();
    } catch (error) {
      toast.error(error.message || '撤销失败');
    }
  };

  const columns = [
    {
      key: 'user',
      label: '用户',
      render: (_, row) => (
        <div className="text-sm">
          <div className="font-medium">{row.userName || row.username || `#${row.userId}`}</div>
          {row.username && <div className="text-xs text-muted-foreground">@{row.username}</div>}
        </div>
      ),
    },
    {
      key: 'planName',
      label: '会员等级',
      render: (val, row) => (
        <span className="inline-flex items-center gap-1.5 text-sm font-medium">
          <Crown className="h-3.5 w-3.5" style={{ color: row.planColor || '#f59e0b' }} />
          {val}
        </span>
      ),
    },
    {
      key: 'status',
      label: '状态',
      render: (val) => {
        const meta = MEMBER_STATUS_META[val] || { label: val, variant: 'outline' };
        return <Badge variant={meta.variant}>{meta.label}</Badge>;
      },
    },
    {
      key: 'expiry',
      label: '有效期 / 剩余',
      render: (_, row) => {
        if (row.status === 'active') {
          return row.expiresAt ? (
            <span className="text-xs">
              <Time date={row.expiresAt} />
            </span>
          ) : (
            <Badge variant="outline" className="text-xs">
              终身有效
            </Badge>
          );
        }
        if (row.status === 'paused' || row.status === 'queued') {
          return (
            <span className="text-xs text-muted-foreground">
              保留 {formatRemainingDays(row.remainingSeconds)}
            </span>
          );
        }
        return <span className="text-xs text-muted-foreground">-</span>;
      },
    },
    {
      key: 'source',
      label: '来源',
      render: (val) => (
        <span className="text-xs text-muted-foreground">
          {val === 'admin_grant' ? '后台授予' : '自主开通'}
        </span>
      ),
    },
    {
      key: 'createdAt',
      label: '创建时间',
      render: (val) => <Time date={val} fromNow />,
    },
    {
      key: 'actions',
      label: '操作',
      align: 'right',
      render: (_, row) =>
        ['active', 'paused', 'queued'].includes(row.status) ? (
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs gap-1 text-destructive hover:text-destructive"
            onClick={(e) => handleRevoke(e, row)}
          >
            <Ban className="h-3.5 w-3.5" />
            撤销
          </Button>
        ) : null,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Select
          value={statusFilter}
          onValueChange={(v) => {
            setStatusFilter(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-36">
            <SelectValue placeholder="会员状态" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部状态</SelectItem>
            <SelectItem value="active">生效中</SelectItem>
            <SelectItem value="paused">挂起保留</SelectItem>
            <SelectItem value="queued">顺延排队</SelectItem>
            <SelectItem value="expired">已到期</SelectItem>
            <SelectItem value="revoked">已撤销</SelectItem>
          </SelectContent>
        </Select>

        <Button variant="outline" size="sm" onClick={() => fetchMembers(page, statusFilter)}>
          <RefreshCw className="h-3.5 w-3.5 mr-1" />
          刷新
        </Button>
      </div>

      <DataTable
        columns={columns}
        data={members}
        loading={loading}
        pagination={{ page, limit, total, onPageChange: setPage }}
        emptyMessage="暂无用户会员记录"
      />
    </div>
  );
}
