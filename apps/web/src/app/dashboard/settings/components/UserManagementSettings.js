'use client';

import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { SettingSection, SettingItem } from '@/components/common/SettingLayout';

export function UserManagementSettings({ settings, handleChange, handleInputBlur, saving }) {
  return (
    <div className='space-y-6'>
      <SettingSection title="用户名修改" description="控制用户修改其唯一用户名的频率和权限">
        {settings.allow_username_change && (
          <SettingItem
            title="允许修改用户名"
            description={settings.allow_username_change.description}
          >
            <Switch
              id='allow_username_change'
              checked={settings.allow_username_change.value}
              onCheckedChange={(checked) =>
                handleChange('allow_username_change', checked)
              }
              disabled={saving}
            />
          </SettingItem>
        )}

        {settings.username_change_cooldown_days && (
          <SettingItem
            title="修改冷却期（天）"
            description={settings.username_change_cooldown_days.description}
          >
            <Input
              key={`cooldown-${settings.username_change_cooldown_days.value}`}
              id='username_change_cooldown_days'
              type='number'
              min='0'
              className='w-32'
              defaultValue={settings.username_change_cooldown_days.value}
              onBlur={(e) => handleInputBlur('username_change_cooldown_days', e)}
              disabled={saving}
            />
          </SettingItem>
        )}

        {settings.username_change_limit && (
          <SettingItem
            title="修改次数限制"
            description="0 表示无限制"
          >
            <Input
              key={`limit-${settings.username_change_limit.value}`}
              id='username_change_limit'
              type='number'
              min='0'
              className='w-32'
              defaultValue={settings.username_change_limit.value}
              onBlur={(e) => handleInputBlur('username_change_limit', e)}
              disabled={saving}
            />
          </SettingItem>
        )}

        {settings.username_change_requires_password && (
          <SettingItem
            title="修改用户名需要密码验证"
            description={settings.username_change_requires_password.description}
          >
            <Switch
              id='username_change_requires_password'
              checked={settings.username_change_requires_password.value}
              onCheckedChange={(checked) =>
                handleChange('username_change_requires_password', checked)
              }
              disabled={saving}
            />
          </SettingItem>
        )}
      </SettingSection>

      <SettingSection title="保留用户名" description="禁止注册或改名为这些名称；每行一个，不区分大小写，支持前缀通配符（如 admin* 匹配 admin、admin123）">
        {settings.reserved_usernames && (
          <SettingItem layout="vertical">
            <Textarea
              key={`reserved-${settings.reserved_usernames.value}`}
              id='reserved_usernames'
              className='w-full h-64 resize-y overflow-y-auto field-sizing-fixed font-mono text-sm'
              defaultValue={settings.reserved_usernames.value}
              onBlur={(e) => handleInputBlur('reserved_usernames', e)}
              disabled={saving}
            />
          </SettingItem>
        )}
      </SettingSection>

      <SettingSection title="邮箱修改" description="控制用户换绑联系邮箱的行为">
        {settings.allow_email_change && (
          <SettingItem
            title="允许修改邮箱"
            description={settings.allow_email_change.description}
          >
            <Switch
              id='allow_email_change'
              checked={settings.allow_email_change.value}
              onCheckedChange={(checked) =>
                handleChange('allow_email_change', checked)
              }
              disabled={saving}
            />
          </SettingItem>
        )}

        {settings.email_change_requires_password && (
          <SettingItem
            title="修改邮箱需要密码验证"
            description={settings.email_change_requires_password.description}
          >
            <Switch
              id='email_change_requires_password'
              checked={settings.email_change_requires_password.value}
              onCheckedChange={(checked) =>
                handleChange('email_change_requires_password', checked)
              }
              disabled={saving}
            />
          </SettingItem>
        )}
      </SettingSection>

      <SettingSection title="手机号修改" description="控制用户换绑手机号的行为">
        {settings.allow_phone_change && (
          <SettingItem
            title="允许修改手机号"
            description={settings.allow_phone_change.description}
          >
            <Switch
              id='allow_phone_change'
              checked={settings.allow_phone_change.value}
              onCheckedChange={(checked) =>
                handleChange('allow_phone_change', checked)
              }
              disabled={saving}
            />
          </SettingItem>
        )}

        {settings.phone_change_requires_password && (
          <SettingItem
            title="修改手机号需要密码验证"
            description={settings.phone_change_requires_password.description}
          >
            <Switch
              id='phone_change_requires_password'
              checked={settings.phone_change_requires_password.value}
              onCheckedChange={(checked) =>
                handleChange('phone_change_requires_password', checked)
              }
              disabled={saving}
            />
          </SettingItem>
        )}
      </SettingSection>

      <SettingSection title="三方账号" description="控制用户登录、关联与解绑三方账号的行为">
        {settings.oauth_auto_link_by_email && (
          <SettingItem
            title="同邮箱账号自动合并策略"
            description={settings.oauth_auto_link_by_email.description}
            layout="responsive"
          >
            <Select
              value={settings.oauth_auto_link_by_email.value}
              onValueChange={(value) => handleChange('oauth_auto_link_by_email', value)}
              disabled={saving}
            >
              <SelectTrigger className="w-full sm:w-56">
                <SelectValue>
                  {settings.oauth_auto_link_by_email.value === 'verified_only' && '仅双端已验证邮箱自动合并'}
                  {settings.oauth_auto_link_by_email.value === 'disabled' && '禁止自动合并'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="verified_only">
                  仅双端已验证邮箱自动合并（推荐）
                </SelectItem>
                <SelectItem value="disabled">
                  禁止自动合并（需登录后手动关联）
                </SelectItem>
              </SelectContent>
            </Select>
          </SettingItem>
        )}

        {settings.oauth_unlink_requires_password && (
          <SettingItem
            title="解绑三方账号需要密码验证"
            description={settings.oauth_unlink_requires_password.description}
          >
            <Switch
              id='oauth_unlink_requires_password'
              checked={settings.oauth_unlink_requires_password.value}
              onCheckedChange={(checked) =>
                handleChange('oauth_unlink_requires_password', checked)
              }
              disabled={saving}
            />
          </SettingItem>
        )}
      </SettingSection>

      <SettingSection title="账号注销" description="控制用户自助注销账号的功能和冷静期">
        {settings.account_deletion_enabled && (
          <SettingItem
            title="允许用户注销账号"
            description={settings.account_deletion_enabled.description}
          >
            <Switch
              id='account_deletion_enabled'
              checked={settings.account_deletion_enabled.value}
              onCheckedChange={(checked) =>
                handleChange('account_deletion_enabled', checked)
              }
              disabled={saving}
            />
          </SettingItem>
        )}

        {settings.account_deletion_cooldown_days && (
          <SettingItem
            title="注销冷静期（天）"
            description={settings.account_deletion_cooldown_days.description}
          >
            <Input
              key={`deletion-cooldown-${settings.account_deletion_cooldown_days.value}`}
              id='account_deletion_cooldown_days'
              type='number'
              min='0'
              className='w-32'
              defaultValue={settings.account_deletion_cooldown_days.value}
              onBlur={(e) => handleInputBlur('account_deletion_cooldown_days', e)}
              disabled={saving}
            />
          </SettingItem>
        )}
      </SettingSection>
    </div>
  );
}
