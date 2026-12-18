'use client';

import { useMemo, useEffect, useState } from 'react';
import Link from '@/components/common/Link';
import { Ban, MapPin, Settings, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import Time from '@/components/common/Time';
import UserAvatar from '@/components/user/UserAvatar';
import { UserRoleBadge, UserBadgesList } from '@/components/user/UserIdentityBadges';
import SendMessageButton from '@/components/user/SendMessageButton';
import UserMoreMenu from '@/components/user/UserMoreMenu';
import { BanUserDialog, UnbanUserDialog } from '@/components/user/BanUserDialog';
import { useAuth } from '@/contexts/AuthContext';
import { useUserProfileModeration } from '@/hooks/user/useUserProfileModeration';
import { blockedUsersApi } from '@/lib/api';

/**
 * 用户主页身份头部（整宽 hero）
 * - 查看本人主页时展示「编辑资料」快捷入口
 * - 查看他人主页时合并一次 blockedUsersApi.check，避免 SendMessageButton 与 UserMoreMenu 重复请求
 * - 所有访客可见「已封禁」徽章；拥有 dashboard.users 权限的管理员可见封禁详情与快捷解封/封禁操作
 */
export default function UserProfileHeader({ user }) {
  const { user: currentUser, isAuthenticated } = useAuth();
  const isSelf = Boolean(currentUser?.id && currentUser.id === user.id);

  const [blockStatus, setBlockStatus] = useState({
    checked: false,
    isBlocked: false,
    blockedByMe: false,
  });

  const {
    banState,
    canManageTarget,
    showBanDetails,
    isCurrentUserBanned,
    banDialogOpen,
    setBanDialogOpen,
    unbanDialogOpen,
    setUnbanDialogOpen,
    handleBanned,
    handleUnbanned,
  } = useUserProfileModeration({ user, isSelf });

  useEffect(() => {
    if (!isAuthenticated || !currentUser || isSelf || !user?.id) {
      setBlockStatus({ checked: true, isBlocked: false, blockedByMe: false });
      return;
    }

    let cancelled = false;
    blockedUsersApi
      .check(user.id)
      .then((res) => {
        if (!cancelled) {
          setBlockStatus({
            checked: true,
            isBlocked: Boolean(res?.isBlocked),
            blockedByMe: Boolean(res?.blockedByMe),
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setBlockStatus({ checked: true, isBlocked: false, blockedByMe: false });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, currentUser, isSelf, user?.id]);

  const badges = useMemo(() => user.badges || [], [user.badges]);

  const stats = [
    { label: '话题', value: user.topicCount || 0 },
    { label: '回复', value: user.postCount || 0 },
  ];

  return (
    <header className="border-b border-border pb-7 mb-7">
      <div className="flex flex-col items-center text-center gap-5 sm:flex-row sm:items-start sm:text-left sm:gap-6">
        {/* 头像 */}
        <UserAvatar
          url={user.avatar}
          name={user.name || user.username}
          size="xl"
          className="w-24 h-24 shrink-0"
          frameMetadata={user.avatarFrame?.itemMetadata}
        />

        {/* 信息区 */}
        <div className="flex-1 min-w-0 w-full space-y-3">
          {/* 名称 / 角色 + 操作 */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 sm:justify-start">
                <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight wrap-break-word">
                  {user.name || user.username}
                </h1>
                <UserRoleBadge user={user} max={Infinity} />
                {banState.isBanned && (
                  <Badge variant="destructive">
                    <Ban className="h-3 w-3" />
                    已封禁
                  </Badge>
                )}
              </div>
              <p className="text-sm text-muted-foreground">@{user.username}</p>
            </div>

            {/* 操作区 */}
            <div className="flex items-center justify-center gap-2 shrink-0">
              {isSelf ? (
                <Link href="/profile/settings">
                  <Button variant="outline" size="sm" className="h-9 gap-1.5">
                    <Settings className="h-4 w-4" />
                    编辑资料
                  </Button>
                </Link>
              ) : (
                <>
                  <SendMessageButton
                    recipientId={user.id}
                    recipientName={user.name || user.username}
                    recipientUsername={user.username}
                    recipientAvatar={user.avatar}
                    recipientAvatarFrame={user.avatarFrame?.itemMetadata}
                    recipientMessagePermission={user.messagePermission}
                    variant="outline"
                    className=""
                    externalBlockStatus={blockStatus}
                  />
                  <UserMoreMenu
                    userId={user.id}
                    username={user.name || user.username}
                    className="shrink-0 text-muted-foreground hover:text-foreground"
                    externalBlockStatus={blockStatus}
                    isTargetBanned={banState.isBanned}
                    canManage={canManageTarget}
                    onBanClick={() => setBanDialogOpen(true)}
                    onUnbanClick={() => setUnbanDialogOpen(true)}
                    onBlockChange={(blockedByMe) =>
                      setBlockStatus((prev) => ({
                        ...prev,
                        isBlocked: blockedByMe || prev.isBlocked,
                        blockedByMe,
                      }))
                    }
                  />
                </>
              )}
            </div>
          </div>

          {/* 管理员可见的封禁详情条（带快捷解封入口） */}
          {showBanDetails && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-left text-xs text-destructive">
              <div className="flex items-start gap-2 min-w-0">
                <Ban className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                <span className="wrap-break-word">
                  {banState.bannedUntil ? (
                    <>
                      封禁至 <Time date={banState.bannedUntil} format="YYYY-MM-DD HH:mm" />
                    </>
                  ) : (
                    '永久封禁'
                  )}
                  {banState.bannedReason ? ` · 原因：${banState.bannedReason}` : null}
                </span>
              </div>
              {canManageTarget && (
                <Button
                  variant="outline"
                  size="xs"
                  disabled={isCurrentUserBanned}
                  onClick={() => setUnbanDialogOpen(true)}
                  className="shrink-0 border-destructive/30 bg-background text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  解除封禁
                </Button>
              )}
            </div>
          )}

          {/* 勋章 */}
          {badges.length > 0 && (
            <UserBadgesList
              badges={badges}
              size="lg"
              className="justify-center pt-1 sm:justify-start"
            />
          )}

          {/* 位置 */}
          {user.location && (
            <div className="flex items-center justify-center gap-1 text-sm text-muted-foreground sm:justify-start">
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              <span className="wrap-break-word">{user.location}</span>
            </div>
          )}

          {/* 统计簇 + 加入时间 */}
          <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 pt-1 text-sm sm:justify-start tabular-nums">
            {stats.map((s) => (
              <span key={s.label} className="flex items-center gap-1.5">
                <span className="font-semibold text-foreground">{s.value}</span>
                <span className="text-muted-foreground">{s.label}</span>
              </span>
            ))}
            <span className="flex items-center gap-1.5 text-muted-foreground">
              加入于 <Time date={user.createdAt} format="YYYY-MM-DD" />
            </span>
          </div>

          {/* 简介 */}
          {user.bio && (
            <p className="max-w-2xl mx-auto whitespace-pre-line wrap-break-word text-sm leading-relaxed text-foreground/80 sm:mx-0">
              {user.bio}
            </p>
          )}
        </div>
      </div>

      {canManageTarget && (
        <>
          <BanUserDialog
            open={banDialogOpen}
            onOpenChange={setBanDialogOpen}
            user={user}
            onBanned={handleBanned}
          />
          <UnbanUserDialog
            open={unbanDialogOpen}
            onOpenChange={setUnbanDialogOpen}
            user={user}
            onUnbanned={handleUnbanned}
          />
        </>
      )}
    </header>
  );
}
