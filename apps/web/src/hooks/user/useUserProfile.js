'use client';

import { useMemo } from 'react';
import { useAuth } from '@/contexts/AuthContext';

/**
 * 用户个人资料交互 Hook
 * 管理用户主页内容访问权限
 */
export function useUserProfile({ user }) {
  const { user: currentUser, isAuthenticated, openLoginDialog, loading: authLoading } = useAuth();

  /**
   * 检查是否可以查看用户内容
   */
  const canViewContent = useMemo(() => {
    const visibility = user?.contentVisibility || 'everyone';

    if (currentUser && currentUser.id === user?.id) {
      return true;
    }

    switch (visibility) {
      case 'everyone':
        return true;
      case 'authenticated':
        return isAuthenticated;
      case 'private':
        return false;
      default:
        return true;
    }
  }, [user?.contentVisibility, user?.id, currentUser, isAuthenticated]);

  /**
   * 获取访问限制信息
   */
  const accessMessage = useMemo(() => {
    const visibility = user?.contentVisibility || 'everyone';

    switch (visibility) {
      case 'authenticated':
        return {
          title: '需要登录',
          description: '该用户设置了仅登录用户可查看其内容',
          showLoginButton: true,
        };
      case 'private':
        return {
          title: '内容已隐藏',
          description: '该用户设置了仅自己可查看其内容',
          showLoginButton: false,
        };
      default:
        return null;
    }
  }, [user?.contentVisibility]);

  const needsAuthCheck = user?.contentVisibility && user.contentVisibility !== 'everyone';

  return {
    username: user?.username,
    canViewContent,
    accessMessage,
    needsAuthCheck,
    authLoading,
    openLoginDialog,
  };
}
