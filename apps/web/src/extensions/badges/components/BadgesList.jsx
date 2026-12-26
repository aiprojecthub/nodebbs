'use client';

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { Medal } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { badgesApi } from '../api';
import BadgeCard from './BadgeCard';
import { BadgeDetailDialog } from './BadgeDetailDialog';

const FILTER_OPTIONS = [
  { key: 'all', label: '全部' },
  { key: 'owned', label: '已获得' },
  { key: 'locked', label: '未解锁' },
];

export default function BadgesList({ userId }) {
  const [allBadges, setAllBadges] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [selectedBadgeId, setSelectedBadgeId] = useState(null);
  const [updatingIds, setUpdatingIds] = useState(new Set());

  useEffect(() => {
    let active = true;
    async function fetchData() {
      try {
        const badgesRes = await badgesApi.getAll({ limit: 100 });
        if (active) {
          setAllBadges(badgesRes.items || []);
        }
      } catch (error) {
        console.error('Failed to fetch badges', error);
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    fetchData();
    return () => {
      active = false;
    };
  }, [userId]);

  // 切换勋章展示状态
  const handleToggleDisplay = useCallback(async (userBadgeId, isDisplayed) => {
    setUpdatingIds((prev) => new Set(prev).add(userBadgeId));

    try {
      const result = await badgesApi.updateDisplay(userBadgeId, { isDisplayed });

      if (result.success) {
        setAllBadges((prev) =>
          prev.map((badge) =>
            badge.userBadgeId === userBadgeId ? { ...badge, isDisplayed } : badge
          )
        );
        toast.success(isDisplayed ? '勋章已设为展示' : '勋章已隐藏');
      }
    } catch (error) {
      console.error('Failed to update badge display', error);
      toast.error('更新展示设置失败');
    } finally {
      setUpdatingIds((prev) => {
        const next = new Set(prev);
        next.delete(userBadgeId);
        return next;
      });
    }
  }, []);

  const ownedCount = useMemo(() => allBadges.filter((b) => b.isOwned).length, [allBadges]);
  const displayedCount = useMemo(
    () => allBadges.filter((b) => b.isOwned && b.isDisplayed !== false).length,
    [allBadges]
  );
  const totalCount = allBadges.length;
  const lockedCount = totalCount - ownedCount;
  const progressPercent = totalCount > 0 ? Math.round((ownedCount / totalCount) * 100) : 0;

  // 排序：已拥有的在前，按 displayOrder 排序
  const filteredBadges = useMemo(() => {
    const sorted = [...allBadges].sort((a, b) => {
      if (a.isOwned && !b.isOwned) return -1;
      if (!a.isOwned && b.isOwned) return 1;
      return (a.displayOrder || 0) - (b.displayOrder || 0);
    });

    if (filter === 'owned') return sorted.filter((b) => b.isOwned);
    if (filter === 'locked') return sorted.filter((b) => !b.isOwned);
    return sorted;
  }, [allBadges, filter]);

  const selectedBadge = useMemo(
    () => allBadges.find((b) => b.id === selectedBadgeId) || null,
    [allBadges, selectedBadgeId]
  );

  const filterCounts = {
    all: totalCount,
    owned: ownedCount,
    locked: lockedCount,
  };

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-24 w-full bg-muted/30 rounded-xl border border-border/50" />
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 md:gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="aspect-[3/4] rounded-xl bg-muted/20 border border-border/50" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 收集进度卡片 + 状态筛选 */}
      <div className="rounded-xl border border-border/60 bg-card p-4 space-y-3.5 shadow-xs">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-baseline gap-2">
            <span className="text-sm font-medium text-foreground">收集进度</span>
            <span className="text-xs text-muted-foreground tabular-nums">{progressPercent}%</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm tabular-nums">
            <div className="flex items-baseline gap-1">
              <span className="text-base font-bold text-primary">{ownedCount}</span>
              <span className="text-muted-foreground">/ {totalCount} 已获得</span>
            </div>
            {ownedCount > 0 && (
              <>
                <div className="w-px h-3.5 bg-border" />
                <div className="text-muted-foreground">
                  展示中：<span className="font-medium text-foreground">{displayedCount}</span>
                </div>
              </>
            )}
          </div>
        </div>

        {/* 细进度条 */}
        <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        {/* 状态筛选胶囊 */}
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => setFilter(opt.key)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer tabular-nums',
                  active
                    ? 'bg-primary text-primary-foreground shadow-2xs'
                    : 'bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground'
                )}
              >
                <span>{opt.label}</span>
                <span className={cn('text-[11px]', active ? 'text-primary-foreground/80' : 'text-muted-foreground/80')}>
                  {filterCounts[opt.key]}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 勋章网格（对齐商城/背包 4 列舒适网格） */}
      {filteredBadges.length === 0 ? (
        <Card className="shadow-none border-border/60">
          <CardContent className="text-center py-12">
            <Medal className="h-10 w-10 text-muted-foreground/40 mx-auto mb-3" />
            <p className="text-sm font-medium text-foreground">
              {filter === 'owned'
                ? '暂未获得任何勋章'
                : filter === 'locked'
                  ? '太棒了，你已解锁全部勋章！'
                  : '暂无勋章'}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              {filter === 'owned'
                ? '参与发帖、签到或互动即可解锁专属成就勋章'
                : filter === 'locked'
                  ? '所有可用勋章均已收入囊中'
                  : '管理员暂未配置可用勋章'}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 md:gap-4">
          {filteredBadges.map((badge) => (
            <BadgeCard
              key={badge.id}
              badge={badge}
              isUnlocked={badge.isOwned}
              isDisplayed={badge.isDisplayed !== false}
              userBadgeId={badge.userBadgeId}
              onToggleDisplay={badge.isOwned ? handleToggleDisplay : undefined}
              onSelect={(b) => setSelectedBadgeId(b.id)}
              isUpdating={updatingIds.has(badge.userBadgeId)}
            />
          ))}
        </div>
      )}

      {/* 勋章详情弹窗 */}
      <BadgeDetailDialog
        open={Boolean(selectedBadge)}
        onOpenChange={(open) => {
          if (!open) setSelectedBadgeId(null);
        }}
        badge={selectedBadge}
        onToggleDisplay={selectedBadge?.isOwned ? handleToggleDisplay : undefined}
        isUpdating={Boolean(selectedBadge?.userBadgeId && updatingIds.has(selectedBadge.userBadgeId))}
      />
    </div>
  );
}
