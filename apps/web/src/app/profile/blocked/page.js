'use client';

import { useState, useEffect } from 'react';
import Link from '@/components/common/Link';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/common/PageHeader';
import { ShieldOff, UserX, Loader2, Calendar } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { blockedUsersApi } from '@/lib/api';
import { toast } from 'sonner';
import UserAvatar from '@/components/user/UserAvatar';
import Time from '@/components/common/Time';
import { Loading } from '@/components/common/Loading';
import { Pager } from '@/components/common/Pagination';
import { ConfirmPopover } from '@/components/common/ConfirmPopover';

export default function BlockedUsersPage() {
  const { user } = useAuth();
  const [blockedUsers, setBlockedUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [total, setTotal] = useState(0);
  const [unblockingUserId, setUnblockingUserId] = useState(null);

  useEffect(() => {
    if (user) {
      fetchBlockedUsers();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, page]);

  const fetchBlockedUsers = async () => {
    setLoading(true);
    setError(null);

    try {
      const response = await blockedUsersApi.getList(page, pageSize);
      setBlockedUsers(response.items || []);
      setTotal(response.total || 0);
    } catch (err) {
      console.error('获取拉黑列表失败:', err);
      setError(err.message);
      toast.error(err.message || '获取拉黑列表失败');
    } finally {
      setLoading(false);
    }
  };

  const handleUnblock = async (userId, username) => {
    setUnblockingUserId(userId);

    try {
      await blockedUsersApi.unblock(userId);
      toast.success(`已取消拉黑 ${username}`);
      setBlockedUsers((prev) => prev.filter((u) => u.blockedUserId !== userId));
      setTotal((prev) => Math.max(0, prev - 1));
    } catch (err) {
      console.error('取消拉黑失败:', err);
      toast.error(err.message || '取消拉黑失败');
    } finally {
      setUnblockingUserId(null);
    }
  };

  const handlePageChange = (newPage) => {
    setPage(newPage);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const isInitialLoading = loading && blockedUsers.length === 0;

  return (
    <div>
      <PageHeader
        title="拉黑用户"
        description="管理你拉黑的用户，拉黑后将无法互相发送站内信"
        actions={
          !isInitialLoading && total > 0 ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              共 {total} 位用户
            </span>
          ) : null
        }
      />

      {isInitialLoading ? (
        <Loading text="加载中..." className="min-h-50" />
      ) : error ? (
        <div className="card-base border-destructive/20 py-12 px-4 text-center">
          <div className="h-14 w-14 rounded-full bg-destructive/10 flex items-center justify-center mx-auto mb-3">
            <ShieldOff className="h-7 w-7 text-destructive" />
          </div>
          <h3 className="text-base font-semibold mb-1">加载失败</h3>
          <p className="text-sm text-muted-foreground mb-4">{error}</p>
          <Button onClick={fetchBlockedUsers} variant="outline" size="sm">
            重试
          </Button>
        </div>
      ) : blockedUsers.length > 0 ? (
        <div className="space-y-3">
          <div className="space-y-2.5">
            {blockedUsers.map((blockedUser) => {
              const displayName = blockedUser.blockedName || blockedUser.blockedUsername;
              return (
                <div
                  key={blockedUser.id}
                  className="card-base px-4 py-3.5 hover:border-border/80 transition-colors"
                >
                  <div className="flex items-start sm:items-center gap-3.5">
                    <Link
                      href={`/users/${blockedUser.blockedUsername}`}
                      className="shrink-0"
                    >
                      <UserAvatar
                        url={blockedUser.blockedAvatar}
                        name={displayName}
                        size="md"
                      />
                    </Link>

                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Link
                          href={`/users/${blockedUser.blockedUsername}`}
                          className="font-semibold text-sm text-foreground hover:text-primary transition-colors break-words"
                        >
                          {displayName}
                        </Link>
                        <span className="text-xs text-muted-foreground">
                          @{blockedUser.blockedUsername}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                        <Calendar className="h-3.5 w-3.5 shrink-0 opacity-75" />
                        <span>
                          拉黑于 <Time date={blockedUser.createdAt} fromNow />
                        </span>
                      </div>

                      {blockedUser.reason && (
                        <p className="text-xs text-muted-foreground leading-relaxed break-words">
                          原因：{blockedUser.reason}
                        </p>
                      )}
                    </div>

                    <ConfirmPopover
                      title={`取消拉黑 ${displayName}`}
                      description="取消拉黑后可以恢复正常互动"
                      confirmText="取消拉黑"
                      onConfirm={() => handleUnblock(blockedUser.blockedUserId, displayName)}
                    >
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={unblockingUserId === blockedUser.blockedUserId}
                        className="shrink-0 gap-1.5 h-8 text-xs"
                      >
                        {unblockingUserId === blockedUser.blockedUserId ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            取消中...
                          </>
                        ) : (
                          <>
                            <ShieldOff className="h-3.5 w-3.5" />
                            取消拉黑
                          </>
                        )}
                      </Button>
                    </ConfirmPopover>
                  </div>
                </div>
              );
            })}
          </div>

          {total > pageSize && (
            <div className="pt-2">
              <Pager
                total={total}
                page={page}
                pageSize={pageSize}
                onPageChange={handlePageChange}
              />
            </div>
          )}
        </div>
      ) : (
        <div className="card-base border-dashed py-12 px-4 text-center">
          <div className="h-14 w-14 rounded-full bg-muted/50 flex items-center justify-center mx-auto mb-3">
            <UserX className="h-7 w-7 text-muted-foreground/50" />
          </div>
          <h3 className="text-base font-semibold mb-1">暂无拉黑用户</h3>
          <p className="text-sm text-muted-foreground">你还没有拉黑任何用户</p>
        </div>
      )}
    </div>
  );
}
