'use client';

import { useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useSettings } from '@/contexts/SettingsContext';
import { Button } from '@/components/ui/button';
import { Mail, X } from 'lucide-react';
import { EmailVerificationDialog } from './EmailVerificationDialog';

/**
 * 邮箱验证提示横幅 - 使用验证码方式
 * 当系统要求邮箱验证且用户未验证邮箱时显示
 */
export default function EmailVerificationBanner() {
  const { user, checkAuth } = useAuth();
  const { getSetting, loading: settingsLoading } = useSettings();
  const [isVisible, setIsVisible] = useState(true);
  const [showDialog, setShowDialog] = useState(false);

  const emailVerificationRequired = getSetting('email_verification_required', false);

  // 如果正在加载、用户未登录、已验证邮箱、没有邮箱、系统未要求验证或横幅已关闭，不显示
  if (settingsLoading || !user || !user.email || user.isEmailVerified || !emailVerificationRequired || !isVisible) {
    return null;
  }

  // 验证成功后的回调
  const handleVerified = async () => {
    await checkAuth(); // 刷新用户信息
    setIsVisible(false); // 隐藏横幅
  };

  return (
    <>
      <div className='bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-800/60'>
        <div className='max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5'>
          <div className='flex flex-wrap items-center justify-between gap-3'>
            <div className='flex items-center gap-2.5 flex-1 min-w-0'>
              <Mail className='h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0' />
              <p className='text-sm text-amber-900 dark:text-amber-200'>
                您的邮箱 ({user.email}) 尚未验证。请验证邮箱以使用完整功能。
              </p>
            </div>
            <div className='flex items-center gap-2 shrink-0'>
              <Button
                size='sm'
                variant='outline'
                onClick={() => setShowDialog(true)}
                className='border-amber-300 dark:border-amber-700 hover:bg-amber-100 dark:hover:bg-amber-900/40'
              >
                <Mail className='h-4 w-4 mr-1' />
                验证邮箱
              </Button>
              <Button
                size='sm'
                variant='ghost'
                aria-label='关闭邮箱验证提醒'
                onClick={() => setIsVisible(false)}
                className='hover:bg-amber-100 dark:hover:bg-amber-900/40'
              >
                <X className='h-4 w-4' />
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* 邮箱验证对话框 */}
      <EmailVerificationDialog
        open={showDialog}
        onOpenChange={setShowDialog}
        user={user}
        onVerified={handleVerified}
      />
    </>
  );
}
