'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import { userApi } from '@/lib/api';

function toBanState(source) {
  return {
    isBanned: Boolean(source?.isBanned),
    bannedUntil: source?.bannedUntil ?? null,
    bannedReason: source?.bannedReason ?? null,
  };
}

/**
 * 用户主页管理态与封禁/解封状态管理 Hook
 * - 优先使用 SSR 返回的 isBanned / bannedUntil / bannedReason / canManage
 * - 当页内登录、登出重登或切换管理员账号时，先清空旧管理态再按当前访问者重拉
 * - 仅在后端实际返回 canManage 字段时才标记封禁详情就绪，避免令牌失效/权限撤销后误显「永久封禁」
 *
 * @param {{ user: Object, isSelf: boolean }} params
 */
export function useUserProfileModeration({ user, isSelf }) {
  const router = useRouter();
  const { user: currentUser, isAuthenticated, isBanned: isCurrentUserBanned } = useAuth();
  const { hasPermission } = usePermission();
  const canManageUsersPermission = hasPermission('dashboard.users');
  const currentUserIdRef = useRef(currentUser?.id ?? null);
  currentUserIdRef.current = currentUser?.id ?? null;

  const [banState, setBanState] = useState(() => toBanState(user));
  const [canManage, setCanManage] = useState(() => Boolean(user.canManage));
  const [banDetailsLoaded, setBanDetailsLoaded] = useState(() => user.canManage !== undefined);
  const [banDialogOpen, setBanDialogOpen] = useState(false);
  const [unbanDialogOpen, setUnbanDialogOpen] = useState(false);

  const hydratedViewerIdRef = useRef(
    user.canManage !== undefined ? (currentUser?.id ?? null) : null
  );

  // 路由切换或 router.refresh() 刷新 SSR props 时同步最新状态
  useEffect(() => {
    const hasManagerFields = user.canManage !== undefined;
    setBanState(toBanState(user));
    setCanManage(Boolean(user.canManage));
    setBanDetailsLoaded(hasManagerFields);
    hydratedViewerIdRef.current = hasManagerFields ? currentUserIdRef.current : null;
  }, [user.id, user.isBanned, user.bannedUntil, user.bannedReason, user.canManage]);

  // 处理页内登录 / 登出重登 / 切换管理员账号场景，按当前登录者重拉管理态字段
  useEffect(() => {
    if (!isAuthenticated || !currentUser?.id || isSelf || !canManageUsersPermission || !user?.username) {
      setCanManage(false);
      setBanDetailsLoaded(false);
      hydratedViewerIdRef.current = null;
      return;
    }

    if (hydratedViewerIdRef.current === currentUser.id) return;

    // 切换账号或重新拉取前先重置上一访问者的管理态，避免请求期间或失败时残留旧状态
    setCanManage(false);
    setBanDetailsLoaded(false);
    hydratedViewerIdRef.current = null;

    let cancelled = false;
    userApi
      .getProfile(user.username)
      .then((fresh) => {
        if (cancelled || !fresh) return;
        const hasManagerFields = fresh.canManage !== undefined;
        setBanState(toBanState(fresh));
        setCanManage(Boolean(fresh.canManage));
        setBanDetailsLoaded(hasManagerFields);
        hydratedViewerIdRef.current = hasManagerFields ? currentUser.id : null;
      })
      .catch(() => {
        // 保持 canManage=false、banDetailsLoaded=false，避免未确认权限时误显「永久封禁」
      });

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, currentUser?.id, isSelf, canManageUsersPermission, user?.username]);

  const handleBanned = (_, nextBanInfo) => {
    setBanState(toBanState(nextBanInfo));
    setBanDetailsLoaded(true);
    router.refresh();
  };

  const handleUnbanned = () => {
    setBanState(toBanState(null));
    setBanDetailsLoaded(true);
    router.refresh();
  };

  const canManageTarget = Boolean(canManageUsersPermission && canManage && !isSelf);
  const showBanDetails = Boolean(
    banState.isBanned && canManageUsersPermission && !isSelf && banDetailsLoaded
  );

  return {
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
  };
}
