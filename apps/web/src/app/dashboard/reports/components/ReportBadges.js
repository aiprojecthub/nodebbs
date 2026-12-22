import { Badge } from '@/components/ui/badge';
import { AlertTriangle, CheckCircle, XCircle, Flame, ShieldAlert } from 'lucide-react';
import { clientExtensionRegistry } from '@/extensions/client';
import { cn } from '@/lib/utils';

/**
 * 目标类型徽章（完全由后端下发的 label / badgeVariant 或扩展注册表驱动，零业务硬编码）
 */
export function ReportTypeBadge({ type, label, variant }) {
  const extTarget = clientExtensionRegistry.getReportTarget(type);
  const resolvedLabel = label || extTarget?.label || type;
  const resolvedVariant = variant || extTarget?.badgeVariant || 'secondary';

  return (
    <Badge variant={resolvedVariant} className="text-xs">
      {resolvedLabel}
    </Badge>
  );
}

/**
 * 案件处理状态徽章
 */
export function ReportStatusBadge({ status }) {
  switch (status) {
    case 'pending':
      return (
        <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-200 dark:border-amber-800 text-xs">
          <AlertTriangle className="h-3 w-3 mr-1" />
          待处理
        </Badge>
      );
    case 'resolved':
      return (
        <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 text-xs">
          <CheckCircle className="h-3 w-3 mr-1" />
          已处理
        </Badge>
      );
    case 'dismissed':
      return (
        <Badge className="bg-muted text-muted-foreground border-border text-xs">
          <XCircle className="h-3 w-3 mr-1" />
          已驳回
        </Badge>
      );
    default:
      return (
        <Badge variant="secondary" className="text-xs">
          {status}
        </Badge>
      );
  }
}

const SEVERITY_CONFIG = {
  critical: {
    label: '严重',
    className:
      'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300 border-red-200 dark:border-red-800',
    icon: ShieldAlert,
  },
  high: {
    label: '高危',
    className:
      'bg-orange-100 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300 border-orange-200 dark:border-orange-800',
    icon: Flame,
  },
  medium: {
    label: '中危',
    className:
      'bg-yellow-100 text-yellow-800 dark:bg-yellow-950/60 dark:text-yellow-300 border-yellow-200 dark:border-yellow-800',
    icon: null,
  },
  low: {
    label: '一般',
    className: 'bg-muted text-muted-foreground border-border',
    icon: null,
  },
};

/**
 * 最高原因严重度徽章
 */
export function ReportSeverityBadge({ severity }) {
  const cfg = SEVERITY_CONFIG[severity] || SEVERITY_CONFIG.low;
  const Icon = cfg.icon;
  return (
    <Badge variant="outline" className={cn('text-xs', cfg.className)}>
      {Icon && <Icon className="h-3 w-3 mr-1" />}
      {cfg.label}
    </Badge>
  );
}

/**
 * 目标当前实时状态标签（已删除 / 已锁定 / 已撤回 / 已封禁）
 */
export function TargetLiveStatusBadge({ liveStatus }) {
  if (!liveStatus?.statusLabel) return null;
  return (
    <Badge variant="outline" className="text-[11px] px-1.5 py-0 text-muted-foreground">
      {liveStatus.statusLabel}
    </Badge>
  );
}

/**
 * 从标准化 targetSnapshot / liveStatus 解析跳转链接（零硬编码）
 */
export function getReportCaseHref(reportCase) {
  if (!reportCase) return null;
  if (reportCase.liveStatus?.href) return reportCase.liveStatus.href;
  if (reportCase.liveStatus?.isDeleted) return null;
  return reportCase.targetSnapshot?.href || null;
}
