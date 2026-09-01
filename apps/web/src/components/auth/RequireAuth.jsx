'use client';

import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Ban, Lock, Loader2 } from 'lucide-react';
import { Loading } from '../common/Loading';

/**
 * 认证守卫组件
 * 用于保护需要登录才能访问的页面
 *
 * @param {boolean} [blockBanned] - 同时拦截被封禁用户。仅用于「写」页面（如发帖），
 *   账号安全类页面（如 /profile）不要开启，被封禁用户仍需能改密码、换绑邮箱。
 */
export default function RequireAuth({ children, blockBanned = false }) {
  const { user, isAuthenticated, loading, openLoginDialog, isBanned } = useAuth();

  // 加载状态
  if (loading) {
    return <Loading variant='overlay' />;
  }

  // 未登录状态
  if (!isAuthenticated || !user) {
    return (
      <div className='p-12 text-center'>
        <Lock className='h-12 w-12 text-muted-foreground/50 mx-auto mb-4' />
        <h3 className='text-lg font-semibold text-foreground mb-2'>需要登录</h3>
        <p className='text-sm text-muted-foreground mb-6'>
          请先登录以访问此页面
        </p>
        <Button onClick={openLoginDialog}>立即登录</Button>
      </div>
    );
  }

  // 被封禁状态（仅在页面显式声明 blockBanned 时拦截）
  // 只说「不能做什么」：解封时间与原因由顶部常驻的 BannedBanner 统一承载，此处不重复
  if (blockBanned && isBanned) {
    return (
      <div className='p-12 text-center'>
        <Ban className='h-12 w-12 text-destructive/50 mx-auto mb-4' />
        <h3 className='text-lg font-semibold text-foreground mb-2'>账号已被封禁</h3>
        <p className='text-sm text-muted-foreground'>
          封禁期间无法发布内容，你仍可正常浏览。
        </p>
      </div>
    );
  }

  // 已登录，显示内容
  return <>{children}</>;
}
