'use client';

import { useState, useEffect, useCallback } from 'react';
import { RefreshCw, Ban, Crown } from 'lucide-react';
import { toast } from 'sonner';
import { DataTable } from '@/components/common/DataTable';
import { FormDialog } from '@/components/common/FormDialog';
import { UserSearchSelect } from '@/components/common/UserSearchSelect';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import Time from '@/components/common/Time';
import { membershipApi } from '@/extensions/membership/api';
import { MEMBER_STATUS_META } from '@/extensions/membership/constants';

/**
 * 会员管理后台：会员持有记录 Tab（修复授予后在非第 1 页双请求 Bug）
 */
export function MembershipMembersTab({ plans = [], refreshKey = 0, onChanged }) {
  const [members, setMembers] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('all');
  const [planFilter, setPlanFilter] = useState('all');
  const [userFilter, setUserFilter] = useState(null);
  const [loading, setLoading] = useState(true);
  const [revokeTarget, setRevokeTarget] = useState(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revoking, setRevoking] = useState(false);

  const limit = 20;

  const fetchMembers = useCallback(
    async (
      targetPage = page,
      status = statusFilter,
      planId = planFilter,
      userId = userFilter?.id || null
    ) => {
      setLoading(true);
      try {
        const res = await membershipApi.admin.getMembers({
          page: targetPage,
          limit,
          ...(status && status !== 'all' ? { status } : {}),
          ...(planId && planId !== 'all' ? { planId: Number(planId) } : {}),
          ...(userId ? { userId } : {}),
        });
        setMembers(res?.items || []);
        setTotal(res?.total || 0);
      } catch (error) {
        toast.error(error.message || '加载会员列表失败');
      } finally {
        setLoading(false);
      }
    },
    [page, statusFilter, planFilter, userFilter]
  );

  useEffect(() => {
    fetchMembers(page, statusFilter, planFilter, userFilter?.id || null);
  }, [page, statusFilter, planFilter, userFilter, refreshKey, fetchMembers]);

  const handleConfirmRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      await membershipApi.admin.revokeMember(revokeTarget.id, revokeReason.trim());
      toast.success('已撤销会员并同步角色权限');
      setRevokeTarget(null);
      setRevokeReason('');
      await fetchMembers(page, statusFilter);
      onChanged?.();
    } catch (error) {
      toast.error(error.message || '撤销失败');
    } finally {
      setRevoking(false);
    }
  };

  const columns = [
    {
      key: 'user',
      label: '用户',
      render: (_, row) => (
        <div className="text-sm">
          <div className="font-medium">
            {row.user?.name || row.user?.username || `#${row.userId}`}
          </div>
          {row.user?.username && (
            <div className="text-xs text-muted-foreground">@{row.user.username}</div>
          )}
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
      label: '有效期 / 撤销说明',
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
        if (row.status === 'revoked') {
          return (
            <div className="space-y-0.5 text-xs">
              {row.revokedAt && (
                <div className="text-muted-foreground">
                  撤销于 <Time date={row.revokedAt} />
                </div>
              )}
              {row.revokedReason && (
                <div
                  className="max-w-[220px] truncate text-[11px] text-destructive/90"
                  title={`撤销原因：${row.revokedReason}`}
                >
                  原因：{row.revokedReason}
                </div>
              )}
              {!row.revokedAt && !row.revokedReason && (
                <span className="text-muted-foreground">-</span>
              )}
            </div>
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
        row.status === 'active' ? (
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs gap-1 text-destructive hover:text-destructive"
            onClick={() => {
              setRevokeTarget(row);
              setRevokeReason('');
            }}
          >
            <Ban className="h-3.5 w-3.5" />
            撤销
          </Button>
        ) : null,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={statusFilter}
            onValueChange={(v) => {
              setStatusFilter(v);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-32">
              <SelectValue placeholder="会员状态" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部状态</SelectItem>
              <SelectItem value="active">生效中</SelectItem>
              <SelectItem value="expired">已到期</SelectItem>
              <SelectItem value="revoked">已撤销</SelectItem>
            </SelectContent>
          </Select>

          {plans.length > 0 && (
            <Select
              value={planFilter}
              onValueChange={(v) => {
                setPlanFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger className="w-40">
                <SelectValue placeholder="全部等级" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部等级</SelectItem>
                {plans.map((p) => (
                  <SelectItem key={p.id} value={String(p.id)}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <div className="w-56">
            <UserSearchSelect
              mode="admin"
              value={userFilter}
              onChange={(u) => {
                setUserFilter(u);
                setPage(1);
              }}
              placeholder="按用户筛选..."
            />
          </div>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => fetchMembers(page, statusFilter, planFilter, userFilter?.id || null)}
        >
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

      <FormDialog
        open={!!revokeTarget}
        onOpenChange={(open) => !open && setRevokeTarget(null)}
        title="撤销会员资格"
        description={
          revokeTarget
            ? `确认撤销用户「${revokeTarget.user?.name || revokeTarget.user?.username || `#${revokeTarget.userId}`}」的「${revokeTarget.planName}」全部剩余权益吗？将同步回收对应 RBAC 角色权限，并在前后台记录表中留痕（不影响已支付订单的财务状态）。`
            : ''
        }
        submitText="确认撤销"
        submitClassName="bg-destructive text-white hover:bg-destructive/90"
        loading={revoking}
        onSubmit={handleConfirmRevoke}
      >
        <div className="space-y-2 py-2">
          <Label htmlFor="memberRevokeReason">撤销原因（选填，将展示给用户）</Label>
          <Input
            id="memberRevokeReason"
            value={revokeReason}
            onChange={(e) => setRevokeReason(e.target.value)}
            placeholder="例如：违反社区规范 / 误操作回收（留空默认“管理员手动撤销”）"
            maxLength={200}
          />
        </div>
      </FormDialog>
    </div>
  );
}
