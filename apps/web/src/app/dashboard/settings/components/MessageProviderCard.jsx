'use client';

import { useState, useCallback, useRef, useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { messageConfigApi } from '@/lib/api';
import { toast } from 'sonner';
import { Loader2, Check, Mail, MessageSquareText, Send } from 'lucide-react';
import { ConfigProviderCard } from '@/app/dashboard/settings/components/ConfigProviderCard';
import { Loading } from '@/components/common/Loading';
import { useProviderSettings } from '@/hooks/dashboard/useProviderSettings';
import { useProviderCard } from '@/hooks/dashboard/useProviderCard';

const CHANNEL_ICONS = {
  email: Mail,
  sms: MessageSquareText,
};

const CHANNEL_LABELS = {
  email: '邮件',
  sms: '短信',
};

/**
 * 基于驱动元数据初始化表单值（密钥字段始终初始化为空，留空表示保留服务端原密文）
 */
function buildInitialFormData(provider) {
  const cfg = provider.config || {};
  const fields = Array.isArray(provider.metadata?.configFields)
    ? provider.metadata.configFields
    : [];
  const data = {};

  for (const field of fields) {
    if (field.secret) {
      data[field.key] = '';
    } else if (field.type === 'templates') {
      data[field.key] =
        cfg[field.key] && typeof cfg[field.key] === 'object'
          ? { ...cfg[field.key] }
          : {};
    } else if (field.type === 'boolean') {
      data[field.key] =
        cfg[field.key] !== undefined ? Boolean(cfg[field.key]) : Boolean(field.defaultValue);
    } else if (field.type === 'number') {
      const raw = cfg[field.key] ?? field.defaultValue ?? '';
      data[field.key] = raw === null || raw === undefined ? '' : String(raw);
    } else {
      data[field.key] = cfg[field.key] ?? field.defaultValue ?? '';
    }
  }

  return data;
}

/**
 * 基于驱动元数据构造 PATCH 保存载荷：
 * - 不提交 isEnabled（由右上角 Switch 独立控制，避免编辑态旧快照覆盖）
 * - 密钥字段留空时不提交，保留服务端已加密密钥
 */
function buildSaveConfigPayload(formData, provider) {
  const fields = Array.isArray(provider.metadata?.configFields)
    ? provider.metadata.configFields
    : [];
  const config = {};

  for (const field of fields) {
    const val = formData[field.key];

    if (field.secret) {
      if (typeof val === 'string' && val.trim() !== '') {
        config[field.key] = val.trim();
      }
      continue;
    }

    if (field.type === 'boolean') {
      config[field.key] = Boolean(val);
      continue;
    }

    if (field.type === 'number') {
      if (val === '' || val === null || val === undefined) {
        config[field.key] = null;
      } else {
        const parsed = Number(val);
        config[field.key] = Number.isNaN(parsed) ? null : parsed;
      }
      continue;
    }

    if (field.type === 'templates') {
      config[field.key] = val && typeof val === 'object' ? val : {};
      continue;
    }

    config[field.key] = typeof val === 'string' ? val.trim() : val;
  }

  return { config };
}

/**
 * 通用消息渠道设置容器（由驱动元数据动态渲染所有服务商卡片）
 */
export function MessageChannelSettings({ channel, description }) {
  const fetchFn = useCallback(
    () => messageConfigApi.getProviders(channel),
    [channel]
  );

  const channelLabel = CHANNEL_LABELS[channel] || channel;

  const {
    providers,
    loading,
    editingProvider,
    setEditingProvider,
    testingProvider,
    setTestingProvider,
    updateProvider,
  } = useProviderSettings({
    fetchFn,
    exclusiveEnable: true,
    errorMessage: `获取${channelLabel}服务配置失败`,
  });

  if (loading) {
    return <Loading text="加载中..." className="min-h-50" />;
  }

  if (providers.length === 0) {
    return (
      <div className="text-center py-8 text-muted-foreground">
        <p>暂无{channelLabel}服务提供商配置</p>
        <p className="text-sm mt-2">请先运行初始化脚本添加提供商</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {description && (
        <div className="text-sm text-muted-foreground mb-4">{description}</div>
      )}

      {providers.map((provider) => (
        <MessageProviderCard
          key={provider.id}
          channel={channel}
          provider={provider}
          onUpdate={updateProvider}
          editingProvider={editingProvider}
          setEditingProvider={setEditingProvider}
          testingProvider={testingProvider}
          setTestingProvider={setTestingProvider}
        />
      ))}
    </div>
  );
}

/**
 * 邮件服务设置（兼容导出）
 */
export function EmailSettings() {
  return (
    <MessageChannelSettings
      channel="email"
      description="配置邮件发送服务，用于发送验证码、账号通知及系统邮件。同渠道仅启用一个默认服务商。"
    />
  );
}

/**
 * 短信服务设置（兼容导出）
 */
export function SmsSettings() {
  return (
    <MessageChannelSettings
      channel="sms"
      description="配置短信发送服务，用于发送登录、找回密码及手机号绑定验证码。测试发送将直接复用已配置的业务模板。"
    />
  );
}

function MessageProviderCard({
  channel,
  provider,
  onUpdate,
  editingProvider,
  setEditingProvider,
  testingProvider,
  setTestingProvider,
}) {
  const metadata = provider.metadata || {};
  const config = provider.config || {};
  const secretStatus = provider.secretStatus || {};
  const configFields = Array.isArray(metadata.configFields)
    ? metadata.configFields
    : [];
  const availableTemplates = Array.isArray(metadata.availableTemplates)
    ? metadata.availableTemplates
    : [];

  // 暂存后端最新返回的脱敏 provider，确保明文密钥永不进入 React state
  const latestServerProviderRef = useRef(null);

  // 测试发送输入状态
  const [testTarget, setTestTarget] = useState('');
  const configuredTemplateNames = useMemo(() => {
    const map = config.templates || {};
    return availableTemplates
      .filter((tpl) => Boolean(map[tpl.name]))
      .map((tpl) => tpl.name);
  }, [availableTemplates, config.templates]);

  const [selectedTestTemplate, setSelectedTestTemplate] = useState(
    () => configuredTemplateNames[0] || availableTemplates[0]?.name || 'SMS_LOGIN'
  );

  const effectiveTestTemplate = useMemo(() => {
    if (
      selectedTestTemplate &&
      availableTemplates.some((t) => t.name === selectedTestTemplate)
    ) {
      return selectedTestTemplate;
    }
    return configuredTemplateNames[0] || availableTemplates[0]?.name || 'SMS_LOGIN';
  }, [selectedTestTemplate, availableTemplates, configuredTemplateNames]);

  const updateApiFn = useCallback(
    async (providerId, payload) => {
      const res = await messageConfigApi.updateProvider(channel, providerId, payload);
      latestServerProviderRef.current = res?.provider || null;
      return res;
    },
    [channel]
  );

  const handleProviderUpdate = useCallback(
    (providerId, updates) => {
      const serverProvider = latestServerProviderRef.current;
      latestServerProviderRef.current = null;
      if (serverProvider) {
        onUpdate(providerId, serverProvider);
        return;
      }
      onUpdate(providerId, updates);
    },
    [onUpdate]
  );

  const testApiFn = useCallback(
    (providerId, payload) => messageConfigApi.testProvider(channel, providerId, payload),
    [channel]
  );

  const {
    formData,
    setFormData,
    saving,
    isEditing,
    isTesting,
    handleEditClick,
    handleCancelClick,
    handleSave,
    handleToggleEnabled,
    handleTest,
  } = useProviderCard({
    provider,
    idField: 'provider',
    updateApiFn,
    onUpdate: handleProviderUpdate,
    getInitialFormData: buildInitialFormData,
    buildSavePayload: buildSaveConfigPayload,
    editingProvider,
    setEditingProvider,
    testApiFn,
    testingProvider,
    setTestingProvider,
  });

  const handleFieldChange = (key, value) => {
    setFormData((prev) => ({ ...prev, [key]: value }));
  };

  const handleTemplateChange = (templateName, value) => {
    setFormData((prev) => ({
      ...prev,
      templates: {
        ...(prev.templates || {}),
        [templateName]: value,
      },
    }));
  };

  const onTestClick = () => {
    const trimmedTarget = testTarget.trim();
    if (channel === 'email') {
      if (!trimmedTarget) {
        toast.error('请输入测试邮箱地址');
        return;
      }
      handleTest({ testEmail: trimmedTarget });
      return;
    }

    if (channel === 'sms') {
      if (!trimmedTarget) {
        toast.error('请输入测试手机号');
        return;
      }
      handleTest({
        testPhone: trimmedTarget,
        template: effectiveTestTemplate,
      });
      return;
    }

    handleTest({ to: trimmedTarget });
  };

  // 基于 metadata.summaryFields 构建折叠态非敏感摘要
  const summaryLines = useMemo(() => {
    const summaryFields = Array.isArray(metadata.summaryFields)
      ? metadata.summaryFields
      : [];
    const lines = [];

    for (const item of summaryFields) {
      const val = config[item.key];
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        lines.push(`${item.label}: ${val}`);
      }
    }

    // 展示密钥是否已配置（脱敏掩码）
    const secretKeys = configFields
      .filter((f) => f.secret)
      .map((f) => ({ key: f.key, label: f.label }));
    for (const sf of secretKeys) {
      const status = secretStatus[sf.key];
      if (status?.configured) {
        lines.push(`${sf.label}: ${status.mask || '已配置'}`);
      }
    }

    // 短信渠道补充已配置模板数量
    if (channel === 'sms' && availableTemplates.length > 0) {
      const count = configuredTemplateNames.length;
      if (count > 0) {
        lines.push(`已映射模板: ${count}/${availableTemplates.length}`);
      }
    }

    return lines;
  }, [
    metadata.summaryFields,
    config,
    configFields,
    secretStatus,
    channel,
    availableTemplates.length,
    configuredTemplateNames.length,
  ]);

  const summaryContent =
    summaryLines.length > 0 ? (
      <div className="flex flex-col gap-1">
        {summaryLines.map((line, idx) => (
          <div key={idx} className={idx > 0 ? 'opacity-80' : ''}>
            {line}
          </div>
        ))}
      </div>
    ) : null;

  const ChannelIcon = CHANNEL_ICONS[channel] || Mail;

  return (
    <ConfigProviderCard
      title={provider.displayName || metadata.defaultDisplayName || provider.provider}
      description={metadata.description}
      icon={ChannelIcon}
      isEnabled={provider.isEnabled}
      isEditing={isEditing}
      onToggleEnabled={handleToggleEnabled}
      onEditClick={handleEditClick}
      onCancelClick={handleCancelClick}
      summary={summaryContent}
    >
      <div className="space-y-4 pt-2">
        {configFields.map((field) => {
          const inputId = `${channel}-${provider.provider}-${field.key}`;

          // 1. 开关字段
          if (field.type === 'boolean') {
            return (
              <div
                key={field.key}
                className="flex items-center justify-between gap-4 rounded-md border border-border/60 p-3"
              >
                <div className="space-y-0.5">
                  <Label htmlFor={inputId}>{field.label}</Label>
                  {field.description && (
                    <p className="text-xs text-muted-foreground">{field.description}</p>
                  )}
                </div>
                <Switch
                  id={inputId}
                  checked={Boolean(formData[field.key])}
                  onCheckedChange={(checked) => handleFieldChange(field.key, checked)}
                />
              </div>
            );
          }

          // 2. 短信模板映射字段
          if (field.type === 'templates') {
            return (
              <div key={field.key} className="space-y-3 pt-4 border-t border-border">
                <div>
                  <Label className="text-sm font-semibold">{field.label}</Label>
                  {field.description && (
                    <p className="text-xs text-muted-foreground mt-1">
                      {field.description}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {availableTemplates.map((tpl) => {
                    const tplInputId = `${inputId}-${tpl.name}`;
                    return (
                      <div key={tpl.name} className="space-y-1.5">
                        <Label
                          htmlFor={tplInputId}
                          className="text-xs text-muted-foreground"
                        >
                          {tpl.description} ({tpl.name})
                        </Label>
                        <Input
                          id={tplInputId}
                          value={formData.templates?.[tpl.name] || ''}
                          onChange={(e) => handleTemplateChange(tpl.name, e.target.value)}
                          placeholder={metadata.templateIdPlaceholder || '填写真实模板 ID'}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          }

          // 3. 下拉选择字段
          if (field.type === 'select' && Array.isArray(field.options)) {
            return (
              <div key={field.key} className="space-y-2">
                <Label htmlFor={inputId}>
                  {field.label}
                  {field.required ? ' *' : ''}
                </Label>
                <Select
                  value={String(formData[field.key] ?? field.defaultValue ?? '')}
                  onValueChange={(val) => handleFieldChange(field.key, val)}
                >
                  <SelectTrigger id={inputId}>
                    <SelectValue placeholder={field.placeholder || '请选择'} />
                  </SelectTrigger>
                  <SelectContent>
                    {field.options.map((opt) => (
                      <SelectItem key={opt.value} value={String(opt.value)}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {field.description && (
                  <p className="text-xs text-muted-foreground">{field.description}</p>
                )}
              </div>
            );
          }

          // 4. 文本 / 邮箱 / 数字 / 脱敏密钥输入框
          const secretInfo = field.secret ? secretStatus[field.key] : null;
          const isConfiguredSecret = Boolean(secretInfo?.configured);

          return (
            <div key={field.key} className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor={inputId}>
                  {field.label}
                  {field.required ? ' *' : ''}
                </Label>
                {field.secret && isConfiguredSecret && (
                  <Badge variant="secondary" className="text-[11px] font-mono">
                    已配置 {secretInfo.mask || '••••••••'}
                  </Badge>
                )}
              </div>
              <Input
                id={inputId}
                type={
                  field.type === 'password'
                    ? 'password'
                    : field.type === 'email'
                      ? 'email'
                      : field.type === 'number'
                        ? 'number'
                        : 'text'
                }
                value={formData[field.key] ?? ''}
                onChange={(e) => handleFieldChange(field.key, e.target.value)}
                placeholder={
                  field.secret && isConfiguredSecret
                    ? '留空保持当前密钥不变，输入新值可覆盖'
                    : field.placeholder || ''
                }
                disabled={Boolean(field.disabled)}
                autoComplete={field.secret ? 'new-password' : 'off'}
              />
              {field.description && (
                <p className="text-xs text-muted-foreground">{field.description}</p>
              )}
            </div>
          );
        })}

        {/* 测试发送区域（先保存后测试） */}
        {metadata.supportsTest !== false && (
          <div className="space-y-3 pt-4 border-t border-border">
            <Label className="text-sm font-semibold">
              {channel === 'email' ? '发送测试邮件' : '发送测试短信'}
            </Label>

            {channel === 'sms' && availableTemplates.length > 0 && (
              <div className="space-y-1.5">
                <Label
                  htmlFor={`${channel}-${provider.provider}-test-tpl`}
                  className="text-xs text-muted-foreground"
                >
                  选择测试模板（复用已配置的业务模板）
                </Label>
                <Select
                  value={effectiveTestTemplate}
                  onValueChange={setSelectedTestTemplate}
                >
                  <SelectTrigger id={`${channel}-${provider.provider}-test-tpl`}>
                    <SelectValue placeholder="选择业务模板" />
                  </SelectTrigger>
                  <SelectContent>
                    {availableTemplates.map((tpl) => {
                      const mappedId = config.templates?.[tpl.name];
                      return (
                        <SelectItem key={tpl.name} value={tpl.name}>
                          {tpl.description} ({tpl.name})
                          {mappedId ? ` · ${mappedId}` : ' · 未配置'}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2">
              <Input
                id={`${channel}-${provider.provider}-testTarget`}
                type={channel === 'email' ? 'email' : 'tel'}
                value={testTarget}
                onChange={(e) => setTestTarget(e.target.value)}
                placeholder={
                  channel === 'email'
                    ? '输入接收测试邮件的邮箱地址'
                    : '输入接收测试短信的手机号'
                }
                className="flex-1"
              />
              <Button
                type="button"
                variant="outline"
                onClick={onTestClick}
                disabled={isTesting || !testTarget.trim()}
              >
                {isTesting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    发送中...
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4" />
                    {channel === 'email' ? '发送测试邮件' : '发送测试短信'}
                  </>
                )}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              测试发送使用已保存的配置；修改配置后请先点击「保存配置」再测试。
            </p>
          </div>
        )}

        {/* 保存按钮 */}
        <div className="flex items-center gap-2 pt-2">
          <Button onClick={handleSave} disabled={saving}>
            {saving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                保存中...
              </>
            ) : (
              <>
                <Check className="h-4 w-4" />
                保存配置
              </>
            )}
          </Button>
        </div>
      </div>
    </ConfigProviderCard>
  );
}
