'use client';

import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { SettingSection, SettingItem } from '@/components/common/SettingLayout';

export function AuthenticationSettings({
  settings,
  handleChange,
  handleInputBlur,
  saving,
}) {
  return (
    <div className="space-y-6">
      <SettingSection>
        {settings.qr_login_enabled && (
          <>
            <SettingItem
              title="扫码登录功能"
              description="允许用户使用手机App扫描二维码登录"
            >
              <Switch
                id="qr_login_enabled"
                checked={settings.qr_login_enabled.value}
                onCheckedChange={(checked) =>
                  handleChange('qr_login_enabled', checked)
                }
                disabled={saving}
              />
            </SettingItem>

            {settings.qr_login_enabled.value && settings.qr_login_timeout && (
              <SettingItem
                title="二维码有效期（秒）"
                description="二维码登录请求的有效期，建议设置为 60-600 秒"
                className="pl-8 sm:pl-10"
              >
                <Input
                  id="qr_login_timeout"
                  type="number"
                  min="60"
                  max="600"
                  className="w-24"
                  value={settings.qr_login_timeout.value}
                  onChange={(e) =>
                    handleChange('qr_login_timeout', e.target.value)
                  }
                  disabled={saving}
                />
              </SettingItem>
            )}

            {settings.qr_login_enabled.value && settings.qr_login_url_prefix && (
              <SettingItem
                title="二维码链接前缀"
                description="生成二维码时自动追加 requestId 参数；支持自定义 Scheme（如 nodebbs://qr-login）或 Universal Link（如 https://example.com/qr-login）"
                layout="vertical"
                className="pl-8 sm:pl-10"
              >
                <Input
                  id="qr_login_url_prefix"
                  key={settings.qr_login_url_prefix.value}
                  defaultValue={settings.qr_login_url_prefix.value}
                  onBlur={(e) => handleInputBlur('qr_login_url_prefix', e)}
                  placeholder="nodebbs://qr-login"
                  className="w-full max-w-md font-mono text-sm"
                  disabled={saving}
                />
              </SettingItem>
            )}
          </>
        )}

        {settings.phone_login_enabled && (
          <SettingItem
            title="手机号登录功能"
            description="允许用户使用手机号+验证码或密码登录（需先配置短信服务）"
          >
            <Switch
              id="phone_login_enabled"
              checked={settings.phone_login_enabled.value}
              onCheckedChange={(checked) =>
                handleChange('phone_login_enabled', checked)
              }
              disabled={saving}
            />
          </SettingItem>
        )}
      </SettingSection>
    </div>
  );
}
