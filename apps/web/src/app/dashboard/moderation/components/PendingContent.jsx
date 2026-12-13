'use client';

import { useState, useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { moderationApi } from '@/lib/api';
import { toast } from 'sonner';
import { CheckCircle, XCircle, Clock, Loader2 } from 'lucide-react';
import Link from '@/components/common/Link';
import Time from '@/components/common/Time';
import { Loading } from '@/components/common/Loading';
import { getPostHref } from '@/utils/topicHref';
import { Pager } from '@/components/common/Pagination';

/**
 * 统一审核队列列表。
 * 支持切换筛选自动回第 1 页、单行防连点 loading、驳回原因弹窗。
 */
export function PendingContent({ type = 'all', status = 'pending', onModerationComplete }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [busyId, setBusyId] = useState(null);
  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState('');

  const prevFilterRef = useRef({ type, status });
  const reqSeqRef = useRef(0);

  useEffect(() => {
    const filterChanged =
      prevFilterRef.current.type !== type || prevFilterRef.current.status !== status;
    if (filterChanged) {
      prevFilterRef.current = { type, status };
      if (page !== 1) {
        setPage(1);
        return;
      }
    }
    loadQueue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, status, page, pageSize]);

  const loadQueue = async () => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    try {
      const data = await moderationApi.getQueue(type, status, page, pageSize);
      if (seq !== reqSeqRef.current) return;
      setItems(data.items || []);
      setTotal(data.total || 0);
    } catch (error) {
      if (seq !== reqSeqRef.current) return;
      console.error('Failed to load moderation queue:', error);
      toast.error('加载待审核内容失败');
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  };

  const afterAction = () => {
    loadQueue();
    if (onModerationComplete) onModerationComplete();
  };

  const handleApprove = async (item) => {
    if (busyId === item.id) return;
    setBusyId(item.id);
    try {
      await moderationApi.approveItem(item.id);
      toast.success(`${item.typeLabel || '内容'}已批准`);
      afterAction();
    } catch (error) {
      console.error('Failed to approve:', error);
      toast.error(error.message || '批准失败');
    } finally {
      setBusyId(null);
    }
  };

  const openRejectDialog = (item) => {
    setRejectTarget(item);
    setRejectReason('');
  };

  const handleConfirmReject = async () => {
    if (!rejectTarget || busyId === rejectTarget.id) return;
    setBusyId(rejectTarget.id);
    try {
      await moderationApi.rejectItem(rejectTarget.id, rejectReason.trim() || undefined);
      toast.success(`${rejectTarget.typeLabel || '内容'}已拒绝`);
      setRejectTarget(null);
      setRejectReason('');
      afterAction();
    } catch (error) {
      console.error('Failed to reject:', error);
      toast.error(error.message || '拒绝失败');
    } finally {
      setBusyId(null);
    }
  };

  const handlePageChange = (newPage) => setPage(newPage);
  const handlePageSizeChange = (newPageSize) => {
    setPageSize(newPageSize);
    setPage(1);
  };

  if (loading && items.length === 0) {
    return <Loading text="加载中..." className="py-12" />;
  }

  const renderBody = (item) => {
    const d = item.detail || {};
    const layout = d.layout || item.targetType;
    if (layout === 'topic') {
      return (
        <div>
          <h3 className="text-lg font-semibold mb-2 wrap-break-word">{d.title || `话题 #${item.targetId}`}</h3>
          {d.preview && (
            <p className="text-sm text-muted-foreground mb-2 line-clamp-3 wrap-break-word">{d.preview}</p>
          )}
          <Link href={`/topic/${item.targetId}`} className="text-sm text-primary hover:underline">
            查看详情 →
          </Link>
        </div>
      );
    }
    if (layout === 'post') {
      return (
        <div>
          <p className="text-sm text-muted-foreground mb-2">
            回复话题:{' '}
            <Link
              href={d.href || getPostHref(d.topicId, d.postNumber)}
              className="text-primary hover:underline"
            >
              {d.topicTitle || `#${d.topicId}`}
            </Link>
          </p>
          {d.preview && <p className="text-sm line-clamp-3 wrap-break-word">{d.preview}</p>}
        </div>
      );
    }
    if (layout === 'text-diff') {
      return (
        <div className="space-y-1">
          <div className="text-sm">
            <span className="text-muted-foreground">原值：</span>
            <span className="line-through text-muted-foreground wrap-break-word">{d.oldValue || '（空）'}</span>
          </div>
          <div className="text-sm">
            <span className="text-muted-foreground">新值：</span>
            <span className="font-medium wrap-break-word">{d.newValue || '（空）'}</span>
          </div>
          {d.username && (
            <Link href={`/users/${d.username}`} className="text-sm text-primary hover:underline">
              查看用户 →
            </Link>
          )}
        </div>
      );
    }
    if (layout === 'image-diff') {
      return (
        <div className="space-y-2">
          <div className="flex items-center gap-6">
            <div className="text-center">
              <p className="text-xs text-muted-foreground mb-1">原头像</p>
              {d.oldValue ? (
                <img
                  src={d.oldValue}
                  alt="原头像"
                  className="h-16 w-16 rounded-full object-cover border"
                />
              ) : (
                <div className="h-16 w-16 rounded-full border flex items-center justify-center text-xs text-muted-foreground">
                  无
                </div>
              )}
            </div>
            <span className="text-muted-foreground">→</span>
            <div className="text-center">
              <p className="text-xs text-muted-foreground mb-1">新头像</p>
              <img
                src={d.newValue}
                alt="新头像"
                className="h-16 w-16 rounded-full object-cover border"
              />
            </div>
          </div>
          {d.username && (
            <Link href={`/users/${d.username}`} className="text-sm text-primary hover:underline">
              查看用户 →
            </Link>
          )}
        </div>
      );
    }
    if (layout === 'message') {
      return (
        <div className="space-y-1">
          <p className="text-sm wrap-break-word">{d.newValue || d.preview}</p>
          {d.href && (
            <Link href={d.href} className="text-sm text-primary hover:underline">
              查看帖子 →
            </Link>
          )}
        </div>
      );
    }
    return (
      <div>
        <p className="text-sm line-clamp-3 wrap-break-word">{d.preview || d.title || `#${item.targetId}`}</p>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {items.length === 0 ? (
        <div className="card-base p-12">
          <div className="text-center text-muted-foreground">
            <Clock className="h-12 w-12 mx-auto mb-4 opacity-50" />
            <p>暂无内容</p>
          </div>
        </div>
      ) : (
        <>
          <div className="space-y-4">
            {items.map((item) => {
              const isBusy = busyId === item.id;
              return (
                <div
                  key={item.id}
                  className="card-base p-6 hover:border-muted-foreground/50 transition-colors"
                >
                  <div className="space-y-4">
                    <div className="flex items-start justify-between">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center flex-wrap gap-2 mb-2">
                          <Badge variant={item.targetType === 'topic' ? 'default' : 'secondary'}>
                            {item.typeLabel || item.targetType}
                          </Badge>
                          {item.status && item.status !== 'pending' && (
                            <span
                              className={`text-xs font-medium ${
                                item.status === 'approved' ? 'text-chart-2' : 'text-destructive'
                              }`}
                            >
                              {item.status === 'approved' ? '已通过' : '已驳回'}
                            </span>
                          )}
                          <span className="text-xs text-muted-foreground">
                            由 {item.submitterUsername || '未知'} 发布于 <Time date={item.createdAt} />
                          </span>
                        </div>
                        {renderBody(item)}
                      </div>
                    </div>

                    {item.status === 'pending' ? (
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          onClick={() => handleApprove(item)}
                          disabled={isBusy}
                          className="gap-1.5"
                        >
                          {isBusy ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <CheckCircle className="h-4 w-4" />
                          )}
                          批准
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => openRejectDialog(item)}
                          disabled={isBusy}
                          className="gap-1.5"
                        >
                          <XCircle className="h-4 w-4" />
                          拒绝
                        </Button>
                      </div>
                    ) : (
                      <div className="text-xs text-muted-foreground">
                        {item.status === 'approved' ? '已通过' : '已驳回'}
                        {item.reviewedAt && (
                          <>
                            {' · '}
                            <Time date={item.reviewedAt} />
                          </>
                        )}
                        {item.reason && ` · 原因：${item.reason}`}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {total > 0 && (
            <Pager
              total={total}
              page={page}
              pageSize={pageSize}
              onPageChange={handlePageChange}
              onPageSizeChange={handlePageSizeChange}
              pageSizeOptions={[10, 20, 50]}
            />
          )}
        </>
      )}

      {/* 拒绝原因弹窗 */}
      <Dialog open={!!rejectTarget} onOpenChange={(open) => !open && setRejectTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>拒绝{rejectTarget?.typeLabel || '内容'}</DialogTitle>
            <DialogDescription>
              可填写拒绝原因（选填），将记录在审核历史中并向提交者展示。
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="例如：内容包含广告推广 / 违反社区规范..."
            rows={3}
            maxLength={500}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectTarget(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={handleConfirmReject}
              disabled={busyId === rejectTarget?.id}
            >
              {busyId === rejectTarget?.id && <Loader2 className="h-4 w-4 animate-spin" />}
              确认拒绝
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
