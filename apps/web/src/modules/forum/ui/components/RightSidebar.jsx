'use client';

import { ArrowRight, Hash, LogIn, Sparkles } from 'lucide-react';
import Link from '@/components/common/Link';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useAuth } from '@/contexts/AuthContext';
import { useSettings } from '@/contexts/SettingsContext';
import { useOnlineStats } from '@/hooks/useOnlineStats';

/**
 * 右侧栏（未登录引导 / 关于社区 / 热门标签 / 社区数据）
 */
export default function RightSidebar({ stats, hotTags = [] }) {
  const { isAuthenticated, loading: authLoading, openLoginDialog } = useAuth();
  const { getSetting } = useSettings();
  const siteName = getSetting('site_name', 'NodeBBS');
  const siteDescription = getSetting('site_description', '');

  const showGuestCard = !authLoading && !isAuthenticated;
  const visibleTags = Array.isArray(hotTags)
    ? hotTags.filter((t) => t?.slug && t?.name).slice(0, 10)
    : [];

  return (
    <div className="flex flex-col gap-4 w-full">
      {/* 卡片 0：未登录访客极简欢迎引导 */}
      {showGuestCard && (
        <div data-nb="right-sidebar-guest" className="card-base p-4 bg-linear-to-b from-primary/5 to-transparent">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground mb-1.5">
            <Sparkles className="w-4 h-4 text-primary shrink-0" />
            <span className="truncate">加入 {siteName}</span>
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed mb-3.5">
            {siteDescription || '登录或注册账号，即可发布话题、参与讨论、收藏优质内容。'}
          </p>
          <Button
            size="sm"
            className="w-full h-8 text-xs font-medium gap-1.5"
            onClick={openLoginDialog}
          >
            <LogIn className="w-3.5 h-3.5" />
            登录 / 注册
          </Button>
        </div>
      )}

      {/* 卡片 1：关于社区（仅已登录态展示，避免鉴权加载期闪烁及与访客欢迎卡重复简介） */}
      {!authLoading && isAuthenticated && siteDescription && (
        <div data-nb="right-sidebar-about" className="card-base p-4">
          <h3 className="font-semibold text-foreground mb-2 text-sm flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
            关于社区
          </h3>
          <p className="text-xs text-muted-foreground leading-relaxed">
            {siteDescription}
          </p>
        </div>
      )}

      {/* 卡片 2：热门标签 */}
      {visibleTags.length > 0 && (
        <div data-nb="right-sidebar-tags" className="card-base p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-semibold text-foreground text-sm flex items-center gap-2">
              <Hash className="w-3.5 h-3.5 text-primary shrink-0" />
              热门标签
            </h3>
            <Link
              href="/tags"
              className="inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:text-primary transition-colors"
            >
              全部
              <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {visibleTags.map((tag) => (
              <Link
                key={tag.id || tag.slug}
                href={`/tags/${tag.slug}`}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs bg-muted/60 text-foreground/80 hover:bg-primary/10 hover:text-primary transition-colors max-w-full"
              >
                <span className="truncate max-w-28">#{tag.name}</span>
                {tag.topicCount > 0 && (
                  <span className="text-muted-foreground tabular-nums shrink-0">
                    {formatCompact(tag.topicCount)}
                  </span>
                )}
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* 卡片 3：社区数据 + 在线用户 */}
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
  const online = useOnlineStats(stats.online);

  return (
    <div data-nb="right-sidebar-stats" className="card-base p-4">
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
      <div className="mt-3 pt-3 border-t border-border/50">
        <Tooltip>
          <TooltipTrigger asChild>
            <div className="inline-flex items-center gap-2 text-xs text-muted-foreground tabular-nums cursor-default">
              <span className="w-2 h-2 rounded-full bg-chart-2 shrink-0 animate-pulse motion-reduce:animate-none" />
              <span>
                当前 <span className="font-semibold text-foreground">{online.total}</span> 人在线
              </span>
            </div>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={6} className="tabular-nums">
            会员 {online.members} · 游客 {online.guests}
          </TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}
