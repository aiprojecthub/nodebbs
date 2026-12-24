'use client';

import { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import CopyButton from '@/components/common/CopyButton';
import { SettingItem, SettingSection } from '@/components/common/SettingLayout';

export function WebhookSecretSection({
  channel,
  currentChannelMeta,
  savedConfig,
  isUrlChangedFromSaved,
  secretMode,
  newSecret,
  onSecretModeChange,
  onNewSecretChange,
  onGenerateSecret,
}) {
  const [showNewSecret, setShowNewSecret] = useState(false);
  const isSameChannelAsSaved = channel === savedConfig.channel;
  const hasReusableSavedSecret = isSameChannelAsSaved && savedConfig.hasSecret;

  useEffect(() => {
    if (secretMode !== 'replace') {
      setShowNewSecret(false);
    }
  }, [secretMode, channel]);

  if (currentChannelMeta.secretMode === 'none') {
    return null;
  }

  const handleGenerateClick = () => {
    setShowNewSecret(true);
    onGenerateSecret?.();
  };

  return (
    <SettingSection
      title={channel === 'generic' ? '签名密钥' : '渠道凭据与加签'}
      description="使用 AES-256-GCM 静态加密存储且保存后永不回传明文，防止凭据泄露。"
    >
      <SettingItem
        title={currentChannelMeta.secretLabel}
        description={currentChannelMeta.secretDescription}
        layout="vertical"
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 border border-border/60 px-3 py-2">
            <div className="flex items-center gap-2 text-xs">
              <KeyRound className="h-3.5 w-3.5 text-muted-foreground" />
              {secretMode === 'clear' ? (
                <span className="text-amber-600 dark:text-amber-400 font-medium">
                  待清除（点击「保存配置」后生效）
                </span>
              ) : secretMode === 'replace' ? (
                <span className="text-primary font-medium">
                  {newSecret.trim()
                    ? '已填入新值（保存后将加密存储且不再展示明文）'
                    : `请输入 ${currentChannelMeta.secretLabel}`}
                </span>
              ) : hasReusableSavedSecret ? (
                <>
                  <span className="text-muted-foreground">当前已配置：</span>
                  <code className="font-mono text-foreground">
                    {savedConfig.secretMasked || '••••••••'}
                  </code>
                </>
              ) : (
                <span className="text-muted-foreground">
                  {!isSameChannelAsSaved && savedConfig.hasSecret
                    ? '已切换渠道，原渠道密钥不会沿用，请重新填写'
                    : '当前未配置'}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {channel === 'generic' && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={handleGenerateClick}
                >
                  <Sparkles className="mr-1 h-3.5 w-3.5" />
                  生成密钥
                </Button>
              )}
              {secretMode === 'keep' ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => onSecretModeChange('replace')}
                >
                  {hasReusableSavedSecret ? '替换' : '填写'}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => onSecretModeChange('keep')}
                >
                  取消修改
                </Button>
              )}
              {hasReusableSavedSecret &&
                currentChannelMeta.secretMode !== 'required' &&
                secretMode !== 'clear' && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs text-destructive hover:text-destructive"
                    onClick={() => onSecretModeChange('clear')}
                  >
                    清除
                  </Button>
                )}
            </div>
          </div>

          {secretMode === 'keep' && hasReusableSavedSecret && isUrlChangedFromSaved && (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              推送地址已修改，出于安全限制不会复用原地址已保存的密钥；请点击「替换」重新填写密钥
              {currentChannelMeta.secretMode !== 'required' ? '，或点击「清除」清空后再测试/保存' : '后再测试/保存'}。
            </p>
          )}

          {secretMode === 'replace' && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Input
                    id="webhook-secret"
                    type={showNewSecret ? 'text' : 'password'}
                    placeholder={
                      channel === 'generic'
                        ? '输入或点击上方「生成密钥」创建高强度密钥'
                        : `请输入 ${currentChannelMeta.secretLabel}`
                    }
                    value={newSecret}
                    onChange={(e) => onNewSecretChange(e.target.value)}
                    autoComplete="new-password"
                    className="pr-9 font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewSecret((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    aria-label={showNewSecret ? '隐藏密钥' : '显示密钥'}
                  >
                    {showNewSecret ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                {channel === 'generic' && newSecret.trim() && (
                  <CopyButton
                    value={newSecret.trim()}
                    variant="outline"
                    size="sm"
                    className="h-9 px-3 shrink-0"
                  >
                    {({ copied }) => (copied ? '已复制' : '复制密钥')}
                  </CopyButton>
                )}
              </div>
              <p className="text-xs text-amber-600 dark:text-amber-400">
                保存配置后后台将仅展示脱敏掩码，不再回传明文。
              </p>
            </div>
          )}
        </div>
      </SettingItem>
    </SettingSection>
  );
}
