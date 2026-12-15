'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useDebounce } from '@uidotdev/usehooks';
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
import { messageConfigApi } from '@/lib/api';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import {
  RefreshCw,
  CheckCircle2,
  XCircle,
  Mail,
  MessageSquareText,
  Clock,
} from 'lucide-react';
import { Loading } from '@/components/common/Loading';
import { Pager } from '@/components/common/Pagination';
import Time from '@/components/common/Time';

const CHANNEL_LABELS = {
  email: '邮件',
  sms: '短信',
};

const PROVIDER_OPTIONS_BY_CHANNEL = {
  all: [
    { value: 'smtp', label: 'SMTP' },
    { value: 'sendgrid', label: 'SendGrid' },
    { value: 'resend', label: 'Resend' },
    { value: 'aliyun', label: '阿里云 (邮件/短信)' },
    { value: 'tencent', label: '腾讯云短信' },
  ],
  email: [
    { value: 'smtp', label: 'SMTP' },
    { value: 'sendgrid', label: 'SendGrid' },
    { value: 'resend', label: 'Resend' },
    { value: 'aliyun', label: '阿里云邮件推送' },
  ],
  sms: [
    { value: 'aliyun', label: '阿里云短信' },
    { value: 'tencent', label: '腾讯云短信' },
  ],
};

const SCENE_LABELS = {
  admin_test: '后台测试',
  email_register: '邮箱注册',
  email_verify: '邮箱验证',
  email_login: '邮箱登录',
  email_password_reset: '邮箱重置密码',
  email_bind: '绑定邮箱',
  email_change_old: '更换邮箱(旧)',
  email_change_new: '更换邮箱(新)',
  phone_login: '手机登录',
  phone_password_reset: '手机重置密码',
  phone_bind: '绑定手机',
  phone_change_old: '更换手机(旧)',
  phone_change_new: '更换手机(新)',
  sensitive_operation: '敏感操作',
};

export function MessageLogsPanel() {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [channel, setChannel] = useState('all');
  const [provider, setProvider] = useState('all');
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 400);

  // 防止慢响应覆盖新结果
  const requestIdRef = useRef(0);
  // 防止在非第 1 页输入搜索词时先以旧关键词发一次再以新关键词发第二次
  const prevDebouncedSearchRef = useRef(debouncedSearch);

  const providerOptions = useMemo(
    () => PROVIDER_OPTIONS_BY_CHANNEL[channel] || PROVIDER_OPTIONS_BY_CHANNEL.all,
    [channel]
  );

  const loadLogs = useCallback(async () => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    try {
      const data = await messageConfigApi.getLogs({
        channel,
        provider,
        status,
        search: debouncedSearch,
        page,
        limit: pageSize,
      });
      if (reqId !== requestIdRef.current) return;
      setLogs(data.items || []);
      setTotal(data.total || 0);
    } catch (error) {
      if (reqId !== requestIdRef.current) return;
      console.error('Failed to load message logs:', error);
      toast.error(error?.message || '加载发送日志失败');
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [channel, provider, status, debouncedSearch, page, pageSize]);

  useEffect(() => {
    if (prevDebouncedSearchRef.current !== debouncedSearch) {
      prevDebouncedSearchRef.current = debouncedSearch;
      if (page !== 1) {
        setPage(1);
        return;
      }
    }
    loadLogs();
  }, [debouncedSearch, page, loadLogs]);

  const handleChannelChange = (val) => {
    setChannel(val);
    setProvider('all');
    setPage(1);
  };

  const handleProviderChange = (val) => {
    setProvider(val);
    setPage(1);
  };

  const handleStatusChange = (val) => {
    setStatus(val);
    setPage(1);
  };

  const handleSearchChange = (e) => {
    setSearch(e.target.value);
  };

  return (
    <div className="space-y-4">
      <div className="text-sm text-muted-foreground">
        记录系统邮件与短信的投递状态、耗时与失败详情（收件人已自动脱敏，默认保留 30 天）。
      </div>

      {/* 筛选栏 */}
      <div className="flex flex-col sm:flex-row gap-3">
        <Input
          value={search}
          onChange={handleSearchChange}
          placeholder="搜索收件人、服务商、模板、主题、场景或错误信息..."
          className="flex-1"
        />

        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
          <Select value={channel} onValueChange={handleChannelChange}>
            <SelectTrigger className="w-28">
              <SelectValue placeholder="全部渠道" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部渠道</SelectItem>
              <SelectItem value="email">邮件</SelectItem>
              <SelectItem value="sms">短信</SelectItem>
            </SelectContent>
          </Select>

          <Select value={provider} onValueChange={handleProviderChange}>
            <SelectTrigger className="w-36">
              <SelectValue placeholder="全部服务商" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部服务商</SelectItem>
              {providerOptions.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={status} onValueChange={handleStatusChange}>
            <SelectTrigger className="w-28">
              <SelectValue placeholder="全部状态" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部状态</SelectItem>
              <SelectItem value="sent">发送成功</SelectItem>
              <SelectItem value="failed">发送失败</SelectItem>
            </SelectContent>
          </Select>

          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={loadLogs}
            disabled={loading}
            title="刷新"
          >
            <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
          </Button>
        </div>
      </div>

      {/* 日志列表 */}
      {loading ? (
        <Loading text="加载发送日志..." className="min-h-50" />
      ) : logs.length === 0 ? (
        <div className="border border-dashed border-border rounded-lg py-12 text-center text-sm text-muted-foreground">
          暂无符合条件的发送记录
        </div>
      ) : (
        <div className="space-y-2.5">
          {logs.map((log) => {
            const isSent = log.status === 'sent';
            const ChannelIcon = log.channel === 'sms' ? MessageSquareText : Mail;
            const sceneLabel = log.scene ? SCENE_LABELS[log.scene] || log.scene : null;

            return (
              <div
                key={log.id}
                className="border border-border/70 rounded-lg p-3.5 bg-card hover:border-muted-foreground/30 transition-colors"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div
                      className={cn(
                        'mt-0.5 p-1.5 rounded-md shrink-0',
                        isSent
                          ? 'bg-green-500/10 text-green-600 dark:text-green-400'
                          : 'bg-destructive/10 text-destructive'
                      )}
                    >
                      {isSent ? (
                        <CheckCircle2 className="h-4 w-4" />
                      ) : (
                        <XCircle className="h-4 w-4" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge variant="outline" className="gap-1 text-xs font-normal">
                          <ChannelIcon className="h-3 w-3" />
                          {CHANNEL_LABELS[log.channel] || log.channel}
                        </Badge>
                        <Badge variant="secondary" className="text-xs font-mono font-normal">
                          {log.provider}
                        </Badge>
                        {sceneLabel && (
                          <Badge variant="secondary" className="text-xs font-normal">
                            {sceneLabel}
                          </Badge>
                        )}
                        <span className="text-sm font-mono text-foreground truncate">
                          {log.recipient}
                        </span>
                      </div>

                      <div className="flex items-center gap-3 flex-wrap text-xs text-muted-foreground">
                        {log.subject && (
                          <span className="truncate max-w-md">主题: {log.subject}</span>
                        )}
                        {log.template && (
                          <span className="font-mono">模板: {log.template}</span>
                        )}
                        {log.messageId && (
                          <span className="font-mono opacity-80 truncate max-w-xs">
                            ID: {log.messageId}
                          </span>
                        )}
                      </div>

                      {!isSent && log.errorMessage && (
                        <div className="text-xs text-destructive bg-destructive/5 border border-destructive/20 rounded-md px-2.5 py-1.5 break-all">
                          {log.errorCode ? `[${log.errorCode}] ` : ''}
                          {log.errorMessage}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1 shrink-0 text-xs text-muted-foreground">
                    <Time date={log.createdAt} />
                    {typeof log.durationMs === 'number' && (
                      <span className="inline-flex items-center gap-1 font-mono opacity-80">
                        <Clock className="h-3 w-3" />
                        {log.durationMs}ms
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 分页 */}
      {total > 0 && (
        <Pager
          total={total}
          page={page}
          pageSize={pageSize}
          onPageChange={(nextPage) => setPage(nextPage)}
          onPageSizeChange={(nextSize) => {
            setPageSize(nextSize);
            setPage(1);
          }}
          pageSizeOptions={[10, 20, 50]}
        />
      )}
    </div>
  );
}
