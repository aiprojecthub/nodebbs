'use client';

import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { ExternalLink, History, UserX } from 'lucide-react';
import Link from '@/components/common/Link';
import Time from '@/components/common/Time';
import {
  TargetLiveStatusBadge,
  getReportCaseHref,
} from '@/app/dashboard/reports/components/ReportBadges';

/**
 * 底座通用目标快照详情渲染器（覆盖 user / topic / post 及未来绝大多数新业务，零硬编码）
 */
function GenericSnapshotDetail({ reportCase }) {
  const snapshot = reportCase?.targetSnapshot;
  if (!snapshot) {
    return (
      <p className="text-sm text-muted-foreground">
        目标 #{reportCase?.targetId}（无可用取证快照）
      </p>
    );
  }

  return (
    <div className="space-y-2.5">
      {snapshot.title && (
        <p className="font-medium text-sm text-foreground break-words">
          {snapshot.title}
        </p>
      )}

      {Array.isArray(snapshot.meta) && snapshot.meta.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {snapshot.meta.map((item, idx) => (
            <span
              key={`${item.label}-${idx}`}
              className="inline-flex items-center gap-1 rounded border border-border/60 bg-background px-2 py-0.5 text-xs text-muted-foreground"
            >
              <span>{item.label}:</span>
              <span className="text-foreground font-medium">{item.value}</span>
            </span>
          ))}
        </div>
      )}

      {(snapshot.content || snapshot.excerpt) && (
        <div className="max-h-56 overflow-y-auto rounded border border-border/60 bg-background p-2.5 text-sm whitespace-pre-wrap break-words text-foreground/90">
          {snapshot.content || snapshot.excerpt}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        {snapshot.author?.username && (
          <span>
            作者: {snapshot.author.name || snapshot.author.username} (@{snapshot.author.username})
          </span>
        )}
        {snapshot.capturedAt && (
          <span>
            快照时间: <Time date={snapshot.capturedAt} />
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * 被举报目标取证快照区 + 被举报主体累犯画像卡
 */
export function ReportTargetEvidenceSection({
  detail,
  ExtDetail,
  primaryEvidenceSnapshot,
  onFilterByTargetUser,
}) {
  const targetHref = getReportCaseHref(detail);

  return (
    <>
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Label className="text-sm font-semibold">目标取证快照</Label>
            <TargetLiveStatusBadge liveStatus={detail.liveStatus} />
          </div>
          {targetHref && (
            <Link
              href={targetHref}
              target="_blank"
              className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
            >
              查看原内容
              <ExternalLink className="h-3 w-3" />
            </Link>
          )}
        </div>

        <div className="rounded-lg border border-border bg-muted/40 p-3.5">
          {ExtDetail ? (
            <ExtDetail
              reportCase={detail}
              evidenceSnapshot={primaryEvidenceSnapshot}
            />
          ) : (
            <GenericSnapshotDetail reportCase={detail} />
          )}
        </div>
      </section>

      {detail.targetUser && (
        <section className="rounded-lg border border-border bg-card p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">被举报主体：</span>
              <Link
                href={`/users/${detail.targetUser.username}`}
                target="_blank"
                className="font-medium text-primary hover:underline"
              >
                {detail.targetUser.name || detail.targetUser.username} (@{detail.targetUser.username})
              </Link>
              {detail.targetUser.isBanned && (
                <Badge variant="destructive" className="text-[11px] px-1.5 py-0">
                  <UserX className="h-3 w-3 mr-1" />
                  封禁中
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground tabular-nums">
              历史共涉及 <span className="font-medium text-foreground">{detail.targetUser.totalCases}</span> 起案件
              （已核实违规 <span className="font-medium text-destructive">{detail.targetUser.resolvedCases}</span> 起 · 待处理 {detail.targetUser.pendingCases} 起 · 驳回 {detail.targetUser.dismissedCases} 起）
            </p>
          </div>
          {onFilterByTargetUser && detail.targetUser.totalCases > 1 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onFilterByTargetUser(detail.targetUser)}
            >
              <History className="h-3.5 w-3.5 mr-1.5" />
              查看该用户全部案件
            </Button>
          )}
        </section>
      )}
    </>
  );
}
