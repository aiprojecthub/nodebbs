'use client';

import { useState, useEffect } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Clock, Search, X, Settings } from 'lucide-react';
import Link from '@/components/common/Link';
import { PageHeader } from '@/components/common/PageHeader';
import { PendingContent } from './components/PendingContent';
import { moderationApi } from '@/lib/api';
import { toast } from 'sonner';

export default function ContentModerationPage() {
  const [activeTab, setActiveTab] = useState('all');
  const [status, setStatus] = useState('pending');
  const [operation, setOperation] = useState('all');
  const [triggerSource, setTriggerSource] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [submitterFilter, setSubmitterFilter] = useState(null); // { id, username, name }

  const [stat, setStat] = useState({
    total: 0,
    byType: {},
    byStatus: { pending: 0, approved: 0, rejected: 0, cancelled: 0 },
    types: [],
    hasScreeners: false,
    rejectReasons: [],
    capabilities: { canManageConfig: false },
  });

  useEffect(() => {
    loadStat();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadStat = async () => {
    try {
      const data = await moderationApi.getQueueStat();
      setStat({
        total: data.total || 0,
        byType: data.byType || {},
        byStatus: data.byStatus || { pending: 0, approved: 0, rejected: 0, cancelled: 0 },
        types: data.types || [],
        hasScreeners: Boolean(data.hasScreeners),
        rejectReasons: data.rejectReasons || [],
        capabilities: data.capabilities || { canManageConfig: false },
      });
    } catch (error) {
      console.error('Failed to load moderation stat:', error);
      toast.error('加载审核统计失败');
    }
  };

  const types = stat.types;

  return (
    <div className="space-y-6">
      <PageHeader
        title="内容审核"
        description="统一审核管辖范围内的新发布内容、已过审修订与风控拦截项"
        actions={
          stat.capabilities?.canManageConfig ? (
            <Button variant="outline" size="sm" asChild className="gap-1.5">
              <Link href="/dashboard/settings?tab=content-moderation">
                <Settings className="h-4 w-4" />
                审核策略设置
              </Link>
            </Button>
          ) : null
        }
      />

      {/* 待审核汇总（紧凑单行：总计 + 非空类型） */}
      <div className="flex items-center gap-2 flex-wrap text-sm text-muted-foreground">
        <span className="flex items-center gap-1.5 font-medium text-foreground">
          <Clock className="h-4 w-4 text-amber-500" />
          待审核 {stat.total}
        </span>
        {types
          .filter((t) => (stat.byType?.[t.type] || 0) > 0)
          .map((t) => (
            <span key={t.type}>
              · {t.label} {stat.byType[t.type]}
            </span>
          ))}
        {stat.byStatus && (
          <span className="ml-auto text-xs text-muted-foreground">
            已通过 {stat.byStatus.approved || 0} · 已驳回 {stat.byStatus.rejected || 0} · 已取消{' '}
            {stat.byStatus.cancelled || 0}
          </span>
        )}
      </div>

      {/* 类型 Tabs + 多维筛选栏 */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <TabsList className="flex-wrap h-auto">
              <TabsTrigger value="all">
                全部
                {stat.total > 0 && (
                  <span className="ml-1.5 text-xs text-muted-foreground tabular-nums">
                    {stat.total}
                  </span>
                )}
              </TabsTrigger>
              {types.map((t) => {
                const pendingCnt = stat.byType?.[t.type] || 0;
                return (
                  <TabsTrigger key={t.type} value={t.type}>
                    {t.label}
                    {pendingCnt > 0 && (
                      <span className="ml-1.5 text-xs text-amber-600 dark:text-amber-400 tabular-nums">
                        {pendingCnt}
                      </span>
                    )}
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="搜索内容、用户名或原因..."
                className="pl-9 pr-8 h-9"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => setSearchInput('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="w-28 h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="pending">待审核</SelectItem>
                <SelectItem value="approved">已通过</SelectItem>
                <SelectItem value="rejected">已驳回</SelectItem>
                <SelectItem value="cancelled">已取消</SelectItem>
                <SelectItem value="all">全部状态</SelectItem>
              </SelectContent>
            </Select>

            <Select value={operation} onValueChange={setOperation}>
              <SelectTrigger className="w-28 h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部动作</SelectItem>
                <SelectItem value="create">新发布</SelectItem>
                <SelectItem value="edit">内容修订</SelectItem>
                <SelectItem value="resubmit">驳回重提</SelectItem>
              </SelectContent>
            </Select>

            {stat.hasScreeners && (
              <Select value={triggerSource} onValueChange={setTriggerSource}>
                <SelectTrigger className="w-32 h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部来源</SelectItem>
                  <SelectItem value="manual">人工先审</SelectItem>
                  <SelectItem value="auto_screener">风控命中</SelectItem>
                  <SelectItem value="resubmit">驳回重提</SelectItem>
                </SelectContent>
              </Select>
            )}

            {submitterFilter && (
              <Badge variant="secondary" className="gap-1 py-1 px-2.5 text-xs">
                <span>提交者：{submitterFilter.name || submitterFilter.username}</span>
                <button
                  type="button"
                  onClick={() => setSubmitterFilter(null)}
                  className="hover:text-foreground cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            )}
          </div>
        </div>

        <TabsContent value={activeTab} className="space-y-4 mt-4">
          <PendingContent
            type={activeTab}
            status={status}
            operation={operation}
            triggerSource={triggerSource}
            search={debouncedSearch}
            submittedBy={submitterFilter?.id ?? null}
            rejectReasons={stat.rejectReasons}
            onFilterBySubmitter={(submitter) => setSubmitterFilter(submitter)}
            onModerationComplete={loadStat}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
