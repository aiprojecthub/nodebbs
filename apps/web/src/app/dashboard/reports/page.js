'use client';

import { DataTable } from '@/components/common/DataTable';
import { ActionMenu } from '@/components/common/ActionMenu';
import { PageHeader } from '@/components/common/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Eye,
  Clock,
  Users,
  ShieldCheck,
  X,
  History,
} from 'lucide-react';
import Link from '@/components/common/Link';
import Time from '@/components/common/Time';
import { useReportManagement } from '@/hooks/dashboard/useReportManagement';
import { ReportDetailDialog } from '@/app/dashboard/reports/components/ReportDetailDialog';
import {
  ReportTypeBadge,
  ReportStatusBadge,
  ReportSeverityBadge,
  TargetLiveStatusBadge,
  getReportCaseHref,
} from '@/app/dashboard/reports/components/ReportBadges';
import { clientExtensionRegistry } from '@/extensions/client';

/**
 * 底座通用目标摘要单元格（完全依赖标准化 targetSnapshot，零业务硬编码）
 */
function GenericTargetPreview({ reportCase }) {
  const snapshot = reportCase.targetSnapshot;
  const href = getReportCaseHref(reportCase);

  if (!snapshot) {
    return (
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <span>目标 #{reportCase.targetId}</span>
        <TargetLiveStatusBadge liveStatus={reportCase.liveStatus} />
      </div>
    );
  }

  const primaryText = snapshot.title || snapshot.excerpt || `目标 #${reportCase.targetId}`;
  const secondaryText =
    snapshot.title && snapshot.excerpt && snapshot.excerpt !== snapshot.title
      ? snapshot.excerpt
      : null;

  return (
    <div className="space-y-0.5 max-w-md">
      <div className="flex items-start gap-1.5">
        {href ? (
          <Link
            href={href}
            target="_blank"
            className="text-primary hover:underline line-clamp-1 text-sm font-medium"
          >
            {primaryText}
          </Link>
        ) : (
          <span className="text-foreground line-clamp-1 text-sm font-medium">
            {primaryText}
          </span>
        )}
        <TargetLiveStatusBadge liveStatus={reportCase.liveStatus} />
      </div>
      {secondaryText && (
        <p className="text-xs text-muted-foreground line-clamp-1">
          {secondaryText}
        </p>
      )}
    </div>
  );
}

export default function ReportsManagement() {
  const {
    items: cases,
    loading,
    search,
    setSearch,
    filters,
    setFilter,
    page,
    total,
    limit,
    setPage,
    stat,
    reasonLabelMap,
    // 累犯筛选
    targetUserFilterLabel,
    filterByTargetUser,
    clearTargetUserFilter,
    // 一站式案件详情与处置
    detailDialogOpen,
    handleDetailOpenChange,
    caseDetail,
    detailLoading,
    submitting,
    openCaseDetail,
    handleResolveCase,
    handleReopenCase,
  } = useReportManagement();

  const columns = [
    {
      key: 'id',
      label: '案件',
      width: 'w-20',
      render: (value) => (
        <span className="font-mono text-xs text-muted-foreground">#{value}</span>
      ),
    },
    {
      key: 'reportType',
      label: '类型',
      width: 'w-28',
      render: (_, row) => (
        <ReportTypeBadge
          type={row.reportType}
          label={row.reportTypeLabel}
          variant={row.badgeVariant}
        />
      ),
    },
    {
      key: 'target',
      label: '目标内容',
      render: (_, row) => {
        const ExtPreview = clientExtensionRegistry.getReportTarget(row.reportType)?.preview;
        if (ExtPreview) {
          return (
            <div className="max-w-md space-y-0.5">
              <ExtPreview reportCase={row} />
              <TargetLiveStatusBadge liveStatus={row.liveStatus} />
            </div>
          );
        }
        return <GenericTargetPreview reportCase={row} />;
      },
    },
    {
      key: 'targetUser',
      label: '被举报主体',
      width: 'w-44',
      render: (_, row) => {
        const user = row.targetUser;
        if (!user) {
          return <span className="text-xs text-muted-foreground">-</span>;
        }
        return (
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-sm">
              <Link
                href={`/users/${user.username}`}
                target="_blank"
                className="text-foreground hover:text-primary hover:underline truncate max-w-32"
              >
                {user.name || user.username}
              </Link>
              {user.isBanned && (
                <Badge variant="destructive" className="text-[10px] px-1 py-0">
                  封禁
                </Badge>
              )}
            </div>
            {user.totalCases > 1 && (
              <button
                type="button"
                onClick={() => filterByTargetUser(user)}
                className="inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                title="点击查看该用户涉及的全部举报案件"
              >
                <History className="h-3 w-3" />
                <span>
                  累计 {user.totalCases} 案（违规 {user.resolvedCases}）
                </span>
              </button>
            )}
          </div>
        );
      },
    },
    {
      key: 'summary',
      label: '举报概览',
      width: 'w-56',
      render: (_, row) => {
        const entries = Object.entries(row.reasonSummary || {})
          .sort((a, b) => Number(b[1]) - Number(a[1]))
          .slice(0, 2);

        return (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <ReportSeverityBadge severity={row.maxSeverity} />
              <Badge variant="outline" className="text-xs tabular-nums">
                <Users className="h-3 w-3 mr-1" />
                {row.reportCount} 人
              </Badge>
            </div>
            {entries.length > 0 && (
              <div className="flex items-center gap-1 flex-wrap">
                {entries.map(([key, cnt]) => (
                  <span
                    key={key}
                    className="inline-flex items-center rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"
                  >
                    {reasonLabelMap[key] || key}
                    {Number(cnt) > 1 ? ` ×${cnt}` : ''}
                  </span>
                ))}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'status',
      label: '状态',
      width: 'w-28',
      render: (_, row) => (
        <div className="space-y-1">
          <ReportStatusBadge status={row.status} />
          {row.status === 'resolved' &&
            Array.isArray(row.resolutionActions) &&
            row.resolutionActions.length > 0 && (
              <p className="text-[11px] text-muted-foreground line-clamp-1">
                {row.resolutionActions.map((a) => a.label).join(' + ')}
              </p>
            )}
        </div>
      ),
    },
    {
      key: 'latestReportedAt',
      label: '最近举报',
      width: 'w-[130px]',
      render: (value) => (
        <span className="text-xs text-muted-foreground">
          <Time date={value} />
        </span>
      ),
    },
    {
      key: 'actions',
      label: '操作',
      align: 'right',
      sticky: 'right',
      render: (_, row) => (
        <ActionMenu
          items={[
            {
              label: row.status === 'pending' ? '查看并处理' : '查看详情',
              icon: row.status === 'pending' ? ShieldCheck : Eye,
              onClick: () => openCaseDetail(row),
            },
            ...(row.targetUser
              ? [
                  { separator: true },
                  {
                    label: '筛选该用户案件',
                    icon: History,
                    onClick: () => filterByTargetUser(row.targetUser),
                  },
                ]
              : []),
          ]}
        />
      ),
    },
  ];

  const tableFilters = [
    {
      value: filters.reportType,
      onChange: (value) => setFilter('reportType', value),
      options: [
        { value: 'all', label: '全部类型' },
        ...(stat.types || []).map((t) => ({
          value: t.type,
          label: t.pendingCount > 0 ? `${t.label} (${t.pendingCount})` : t.label,
        })),
      ],
      width: 'w-full sm:w-[140px]',
    },
    {
      value: filters.status,
      onChange: (value) => setFilter('status', value),
      options: [
        { value: 'pending', label: `待处理 (${stat.byStatus?.pending || 0})` },
        { value: 'resolved', label: '已处理' },
        { value: 'dismissed', label: '已驳回' },
        { value: 'all', label: '全部状态' },
      ],
      width: 'w-full sm:w-[140px]',
    },
    {
      value: filters.reasonCategory,
      onChange: (value) => setFilter('reasonCategory', value),
      options: [
        { value: 'all', label: '全部原因' },
        ...(stat.reasonCategories || []).map((r) => ({
          value: r.key,
          label: r.label,
        })),
      ],
      width: 'w-full sm:w-[140px]',
    },
    {
      value: filters.sort,
      onChange: (value) => setFilter('sort', value),
      options: [
        { value: 'priority', label: '按优先级' },
        { value: 'latest', label: '按最新举报' },
        { value: 'count', label: '按举报人数' },
      ],
      width: 'w-full sm:w-[130px]',
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="举报管理"
        description="按目标自动聚合举报案件，查看固化取证快照并一站式执行组合处置"
      />

      {/* 紧凑待处理统计条（与内容审核页保持一致的轻量风格） */}
      <div className="flex items-center gap-2 flex-wrap text-sm text-muted-foreground">
        <span className="flex items-center gap-1.5 font-medium text-foreground">
          <Clock className="h-4 w-4 text-amber-500" />
          待处理案件 {stat.pendingTotal}
        </span>
        {(stat.types || [])
          .filter((t) => t.pendingCount > 0)
          .map((t) => (
            <button
              key={t.type}
              type="button"
              onClick={() => {
                setFilter('reportType', t.type);
                setFilter('status', 'pending');
              }}
              className="hover:text-foreground transition-colors cursor-pointer"
            >
              · {t.label} {t.pendingCount}
            </button>
          ))}
      </div>

      {/* 按被举报人筛选提示条（累犯视图） */}
      {filters.targetUserId && filters.targetUserId !== 'all' && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 px-3.5 py-2 text-xs">
          <span className="text-amber-900 dark:text-amber-200">
            正在筛选被举报主体：
            <strong className="ml-1">{targetUserFilterLabel || `#${filters.targetUserId}`}</strong>
            的全部历史案件
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs"
            onClick={clearTargetUserFilter}
          >
            <X className="h-3.5 w-3.5 mr-1" />
            清除筛选
          </Button>
        </div>
      )}

      <DataTable
        columns={columns}
        data={cases}
        loading={loading}
        filters={tableFilters}
        search={{
          value: search,
          onChange: (value) => setSearch(value),
          placeholder: '搜索快照内容、举报说明、用户名...',
        }}
        pagination={{
          page,
          total,
          limit,
          onPageChange: setPage,
        }}
        emptyMessage="暂无符合条件的举报案件"
      />

      <ReportDetailDialog
        open={detailDialogOpen}
        onOpenChange={handleDetailOpenChange}
        detail={caseDetail}
        loading={detailLoading}
        submitting={submitting}
        onResolve={handleResolveCase}
        onReopen={handleReopenCase}
        onFilterByTargetUser={filterByTargetUser}
      />
    </div>
  );
}
