'use client';

import { useState, useEffect } from 'react';
import { PageHeader } from '@/components/common/PageHeader';
import Link from '@/components/common/Link';
import { Users, FolderTree, FileText, MessageSquare, Flag, Shield, Crown } from 'lucide-react';
import { dashboardApi } from '@/lib/api';
import { usePermission } from '@/hooks/usePermission';
import { isExtensionEnabled } from '@/extensions';

export default function AdminDashboard() {
  const { hasPermission } = usePermission();
  const membershipEnabled = isExtensionEnabled('membership');
  const [stats, setStats] = useState({
    totalUsers: 0,
    totalCategories: 0,
    totalTopics: 0,
    totalPosts: 0,
    pendingModerationItems: 0,
    pendingReportCases: 0,
    activeMemberships: 0,
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchStats();
  }, []);

  const fetchStats = async () => {
    try {
      const data = await dashboardApi.getStats();
      setStats({
        totalUsers: data.totalUsers || 0,
        totalCategories: data.totalCategories || 0,
        totalTopics: data.totalTopics || 0,
        totalPosts: data.totalPosts || 0,
        pendingModerationItems: data.pendingModerationItems || 0,
        pendingReportCases: data.pendingReportCases || 0,
        activeMemberships: data.activeMemberships || 0,
      });
    } catch (err) {
      console.error('获取统计数据失败:', err);
    } finally {
      setLoading(false);
    }
  };

  const statCards = [
    {
      title: '总用户数',
      value: stats.totalUsers,
      icon: Users,
      color: 'text-blue-500',
    },
    {
      title: '分类数量',
      value: stats.totalCategories,
      icon: FolderTree,
      color: 'text-green-500',
    },
    {
      title: '话题数量',
      value: stats.totalTopics,
      icon: FileText,
      color: 'text-purple-500',
    },
    {
      title: '回复数量',
      value: stats.totalPosts,
      icon: MessageSquare,
      color: 'text-orange-500',
    },
    ...(membershipEnabled && hasPermission('dashboard.extensions')
      ? [
          {
            title: '活跃会员',
            value: stats.activeMemberships,
            icon: Crown,
            color: 'text-amber-500',
            href: '/dashboard/membership?tab=members',
          },
        ]
      : []),
    ...(hasPermission('dashboard.moderation')
      ? [
          {
            title: '待审核内容',
            value: stats.pendingModerationItems,
            icon: Shield,
            color: stats.pendingModerationItems > 0 ? 'text-amber-500' : 'text-muted-foreground',
            href: '/dashboard/moderation',
          },
        ]
      : []),
    ...(hasPermission('dashboard.reports')
      ? [
          {
            title: '待处理举报',
            value: stats.pendingReportCases,
            icon: Flag,
            color: stats.pendingReportCases > 0 ? 'text-destructive' : 'text-muted-foreground',
            href: '/dashboard/reports',
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="数据概览"
        description="查看论坛的关键统计数据和活动概况"
      />

      {/* Stats grid - GitHub style */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        {statCards.map((stat) => {
          const Icon = stat.icon;
          const cardContent = (
            <div
              className="border border-border rounded-lg p-4 bg-card hover:border-muted-foreground/50 transition-colors h-full"
            >
              <div className="flex items-center justify-between mb-3">
                <span className="text-sm text-muted-foreground font-medium">
                  {stat.title}
                </span>
                <Icon className={`h-5 w-5 ${stat.color}`} />
              </div>
              <div className="text-3xl font-semibold tabular-nums">
                {loading ? '-' : stat.value.toLocaleString()}
              </div>
            </div>
          );

          if (stat.href) {
            return (
              <Link key={stat.title} href={stat.href} className="block">
                {cardContent}
              </Link>
            );
          }

          return <div key={stat.title}>{cardContent}</div>;
        })}
      </div>

      {/* Quick actions */}
      <div className="border border-border rounded-lg bg-card">
        <div className="px-4 py-3 border-b border-border">
          <h3 className="font-semibold">快速操作</h3>
        </div>
        <div className="p-4">
          <p className="text-sm text-muted-foreground">
            使用左侧导航栏访问各个管理功能，管理论坛的分类、用户、标签和内容。
          </p>
        </div>
      </div>
    </div>
  );
}
