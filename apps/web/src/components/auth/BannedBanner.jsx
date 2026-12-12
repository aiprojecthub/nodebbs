'use client';

import { useAuth } from '@/contexts/AuthContext';
import { Ban } from 'lucide-react';
import Time from '@/components/common/Time';

/**
 * 封禁提示横幅 - 常驻，不可关闭
 *
 * 被封禁用户可正常登录与浏览，仅写操作被拦截（后端 fastify.authenticate）。
 * 这条横幅是用户唯一能稳定看到「为什么发不了帖」的地方，因此刻意不提供关闭按钮，
 * 与可关闭的 EmailVerificationBanner 不同。
 */
export default function BannedBanner() {
  const { isBanned, banInfo } = useAuth();

  if (!isBanned) {
    return null;
  }

  return (
    <div className='bg-destructive/10 border-b border-destructive/30'>
      <div className='max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3'>
        <div className='flex items-start gap-3'>
          <Ban className='h-5 w-5 text-destructive shrink-0 mt-0.5' />
          <div className='text-sm text-destructive'>
            <p className='font-medium'>
              您的账号已被封禁，目前仅可浏览，无法发布内容。
            </p>
            <p className='mt-1 text-destructive/80'>
              {banInfo?.until ? (
                <>
                  解封时间：
                  <Time date={banInfo.until} format='YYYY-MM-DD HH:mm' />
                </>
              ) : (
                '永久封禁，不会自动解除'
              )}
              {banInfo?.reason ? `　原因：${banInfo.reason}` : null}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
