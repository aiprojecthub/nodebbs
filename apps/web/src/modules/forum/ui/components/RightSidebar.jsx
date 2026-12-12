'use client';

import { useSettings } from '@/contexts/SettingsContext';

/**
 * 右侧栏（内容卡片）
 */
export default function RightSidebar({ stats }) {
  const { getSetting } = useSettings();
  const siteDescription = getSetting('site_description', '');

  return (
    <div className="flex flex-col gap-4 w-full">
      {/* 卡片1：关于社区 */}
      {siteDescription && (
        <div className="card-base p-4">
          <h3 className="font-semibold text-foreground mb-2 text-sm flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
            关于社区
          </h3>
          <p className="text-xs text-muted-foreground leading-relaxed">
            {siteDescription}
          </p>
        </div>
      )}

      {/* 卡片2：统计信息 + 在线用户 */}
      {stats ? <StatsPanel stats={stats} /> : null}
    </div>
  );
}

function formatCompact(num) {
  const n = Number(num) || 0;
  if (n >= 100000) return `${(n / 10000).toFixed(0)}w`;
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}w`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(n);
}

function StatsPanel({ stats }) {
  const totalTopics = stats.totalTopics ?? 0;
  const totalPosts = stats.totalPosts ?? 0;
  const totalUsers = stats.totalUsers ?? 0;

  return (
    <div className="card-base p-4">
      <h3 className="font-semibold text-foreground mb-3 text-sm flex items-center gap-2">
        <span className="w-1.5 h-1.5 rounded-full bg-chart-1 shrink-0" />
        社区数据
      </h3>
      {/* 统计数字 */}
      <div className="grid grid-cols-3 gap-2 tabular-nums">
        <div className="text-center" title={String(totalTopics)}>
          <div className="text-base font-bold text-foreground">{formatCompact(totalTopics)}</div>
          <div className="text-xs text-muted-foreground mt-0.5">话题</div>
        </div>
        <div className="text-center" title={String(totalPosts)}>
          <div className="text-base font-bold text-foreground">{formatCompact(totalPosts)}</div>
          <div className="text-xs text-muted-foreground mt-0.5">回复</div>
        </div>
        <div className="text-center" title={String(totalUsers)}>
          <div className="text-base font-bold text-foreground">{formatCompact(totalUsers)}</div>
          <div className="text-xs text-muted-foreground mt-0.5">用户</div>
        </div>
      </div>

      {/* 在线状态 */}
      <div className="mt-3 pt-3 border-t border-border/50 flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
        <span className="w-2 h-2 rounded-full bg-chart-2 shrink-0 animate-pulse motion-reduce:animate-none" />
        当前 <span className="font-semibold text-foreground">{stats.online?.total ?? 0}</span> 人在线
      </div>
    </div>
  );
}