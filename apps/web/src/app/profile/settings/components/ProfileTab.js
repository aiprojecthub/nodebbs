'use client';

import { useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import UserAvatar from '@/components/user/UserAvatar';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  User,
  Calendar,
  Save,
  Loader2,
  Edit,
} from 'lucide-react';
import Time from '@/components/common/Time';
import { useProfileInfo } from '@/hooks/profile/useProfileInfo';
import { useUsernameChange } from '@/hooks/profile/useUsernameChange';
import { useSettings } from '@/contexts/SettingsContext';
import { UsernameChangeDialog } from './UsernameChangeDialog';
import { AvatarUpload } from './AvatarUpload';
import { LinkedAccountsCard } from './LinkedAccountsCard';
import { usePermission } from '@/hooks/usePermission';
import { ExtensionSlot } from '@/extensions/ExtensionSlot';

/**
 * 个人资料 Tab
 * 内部管理表单状态，消费 useProfileInfo Hook
 *
 * @param {Function} [onGoToSecurity] - 跳转到安全设置 Tab（无密码用户设置密码的引导）
 */
export function ProfileTab({ onGoToSecurity }) {
  const { settings } = useSettings();
  const { hasPermission, isAdmin } = usePermission();

  // 使用独立 Hooks
  const {
    user,
    formData,
    pending,
    updateField,
    resetForm,
    updateAvatar, // New function
    handleSubmit,
    loading,
  } = useProfileInfo();

  const usernameChange = useUsernameChange();

  // 检查是否有头像上传权限
  const canUploadAvatar = useMemo(() => {
    if (isAdmin) return true;
    return hasPermission('upload.avatars');
  }, [isAdmin, hasPermission]);

  if (!user) return null;

  return (
    <>
      <form onSubmit={handleSubmit} className='space-y-6'>
        {/* 个人资料 */}
        <div className='card-base overflow-hidden'>
          <div className='px-4 py-3 bg-muted/60 border-b border-border'>
            <h3 className='text-sm font-medium text-card-foreground'>
              个人资料
            </h3>
          </div>
          <div className='p-4 sm:p-6 space-y-6'>
            {/* 头像 */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-4">
              <UserAvatar
                url={formData.avatar}
                name={user.name || user.username}
                size="xl"
                frameMetadata={user.avatarFrame?.itemMetadata}
              />
              <div className="flex-1 min-w-0">
                {canUploadAvatar ? (
                  <>
                    <Label className="text-sm font-medium text-card-foreground block mb-2">
                      头像
                    </Label>
                    <AvatarUpload
                      onUpload={updateAvatar}
                    />
                    {pending?.avatar && (
                      <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">头像审核中，通过后生效</p>
                    )}
                  </>
                ) : null}
                <ExtensionSlot name="profile.avatar.actions" />
              </div>
            </div>

            {/* 用户名 */}
            <div className='max-w-md'>
              <Label htmlFor='settings-username' className='text-sm font-medium text-card-foreground block mb-2'>
                用户名
              </Label>
              <div className='flex items-center gap-2'>
                <Input
                  id='settings-username'
                  type='text'
                  value={user.username}
                  disabled
                  className='bg-muted flex-1'
                />
                {(settings.allow_username_change?.value || user.needsUsernameSetup) && (
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    onClick={usernameChange.openDialog}
                    disabled={!user.needsUsernameSetup && !usernameChange.usernameInfo?.canChange}
                  >
                    <Edit className='h-4 w-4' />
                    {user.needsUsernameSetup ? '设置用户名' : '修改'}
                  </Button>
                )}
              </div>
              {user.needsUsernameSetup ? (
                <p className='text-xs text-muted-foreground mt-1'>
                  系统为你生成了临时用户名，请设置你的专属用户名
                </p>
              ) : settings.allow_username_change?.value ? (
                <p className='text-xs text-muted-foreground mt-1'>
                  {usernameChange.usernameInfo?.canChange ? (
                    <>
                      {usernameChange.usernameInfo.remainingChanges >= 0
                        ? `剩余修改次数：${usernameChange.usernameInfo.remainingChanges}次`
                        : '可修改'}
                      {usernameChange.usernameInfo.cooldownDays > 0 &&
                        ` · 冷却期：${usernameChange.usernameInfo.cooldownDays}天`}
                    </>
                  ) : usernameChange.usernameInfo?.nextAvailable ? (
                    `下次可修改时间：${usernameChange.usernameInfo.nextAvailable.toLocaleDateString('zh-CN')}`
                  ) : (
                    '已达到修改次数上限'
                  )}
                </p>
              ) : (
                <p className='text-xs text-muted-foreground mt-1'>
                  用户名不可修改
                </p>
              )}
            </div>

            {/* 昵称 */}
            <div className='max-w-md'>
              <div className='flex items-center justify-between mb-2'>
                <Label htmlFor='settings-name' className='text-sm font-medium text-card-foreground'>
                  昵称 <span className='text-destructive'>*</span>
                </Label>
                <span className='text-xs text-muted-foreground tabular-nums'>
                  {(formData.name || '').length} / 30
                </span>
              </div>
              <Input
                id='settings-name'
                type='text'
                value={formData.name}
                onChange={(e) => updateField('name', e.target.value)}
                placeholder='请输入昵称'
                maxLength={30}
                required
              />
              {pending?.name && (
                <p className='text-xs text-amber-600 dark:text-amber-400 mt-1'>
                  审核中：<span className='font-medium'>{pending.name.value}</span>（通过后对外显示）
                </p>
              )}
            </div>

            {/* 个人简介 */}
            <div className='max-w-xl'>
              <Label htmlFor='settings-bio' className='text-sm font-medium text-card-foreground block mb-2'>
                个人简介
              </Label>
              <Textarea
                id='settings-bio'
                value={formData.bio}
                onChange={(e) => updateField('bio', e.target.value)}
                rows={3}
                placeholder='介绍一下你自己...'
                className='resize-none'
              />
              {pending?.bio && (
                <p className='text-xs text-amber-600 dark:text-amber-400 mt-1'>简介修改审核中，通过后生效</p>
              )}
            </div>
          </div>
        </div>

        {/* 保存按钮 */}
        <div className='flex items-center justify-end space-x-3'>
          <Button type='button' variant='outline' onClick={resetForm}>
            重置
          </Button>
          <Button type='submit' disabled={loading}>
            {loading ? (
              <>
                <Loader2 className='h-4 w-4 animate-spin' />
                保存中...
              </>
            ) : (
              <>
                <Save className='h-4 w-4' />
                保存设置
              </>
            )}
          </Button>
        </div>
      </form>

      {/* 账户信息 */}
      <div className='bg-card border border-border rounded-lg overflow-hidden mt-6'>
        <div className='px-4 py-3 bg-muted border-b border-border'>
          <h3 className='text-sm font-medium text-card-foreground'>
            账户信息
          </h3>
        </div>
        <div className='p-6 space-y-4'>
          <div className='flex items-center justify-between'>
            <div className='flex items-center space-x-2 text-sm text-muted-foreground'>
              <Calendar className='h-4 w-4' />
              <span>加入时间</span>
            </div>
            <span className='text-sm text-card-foreground'>
              <Time date={user.createdAt} />
            </span>
          </div>
          <div className='flex items-center justify-between'>
            <div className='flex items-center space-x-2 text-sm text-muted-foreground'>
              <User className='h-4 w-4' />
              <span>用户ID</span>
            </div>
            <Badge variant='secondary'>#{user.id}</Badge>
          </div>
          <div className='flex items-center justify-between'>
            <div className='flex items-center space-x-2 text-sm text-muted-foreground'>
              <User className='h-4 w-4' />
              <span>用户角色</span>
            </div>
            <Badge variant='outline'>
              {user.displayRole?.name || (user.isAdmin ? '管理员' : '用户')}
            </Badge>
          </div>
        </div>
      </div>

      {/* 关联账号 */}
      <LinkedAccountsCard onGoToSecurity={onGoToSecurity} />

      {/* 用户名修改对话框 */}
      <UsernameChangeDialog
        open={usernameChange.showDialog}
        onOpenChange={usernameChange.setShowDialog}
        usernameChange={usernameChange}
      />
    </>
  );
}
