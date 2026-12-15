'use client';

import { useState, useCallback, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { oauthConfigApi } from '@/lib/api';
import { toast } from 'sonner';
import { Loader2, Check, Globe, Plus, Trash2 } from 'lucide-react';
import { ConfigProviderCard } from './ConfigProviderCard';
import { FormDialog } from '@/components/common/FormDialog';
import { confirm } from '@/components/common/ConfirmPopover';
import { Loading } from '@/components/common/Loading';
import { useProviderSettings } from '@/hooks/dashboard/useProviderSettings';
import { useProviderCard } from '@/hooks/dashboard/useProviderCard';

// 默认自定义驱动选项兜底（以服务端下发的 customTypes 为准）
const FALLBACK_CUSTOM_TYPES = [
  {
    type: 'oidc',
    defaultDisplayName: 'OpenID Connect (OIDC)',
    description: '标准 OIDC 登录（Keycloak / Authentik / Casdoor / Logto / GitLab 等）',
  },
  {
    type: 'oauth2',
    defaultDisplayName: '通用 OAuth 2.0',
    description: '自定义授权、令牌与用户信息端点（Discord / Gitee / 飞书等）',
  },
];

export function OAuthSettings() {
  const [customTypes, setCustomTypes] = useState(FALLBACK_CUSTOM_TYPES);

  const fetchAllProviders = useCallback(async () => {
    const data = await oauthConfigApi.getAllProviders();
    if (Array.isArray(data?.customTypes) && data.customTypes.length > 0) {
      setCustomTypes(data.customTypes);
    }
    return data;
  }, []);

  const {
    providers,
    setProviders,
    loading,
    editingProvider,
    setEditingProvider,
    testingProvider,
    setTestingProvider,
    updateProvider,
    fetchProviders,
  } = useProviderSettings({
    fetchFn: fetchAllProviders,
    exclusiveEnable: false,
    errorMessage: '获取 OAuth 配置失败',
  });

  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newProvider, setNewProvider] = useState({
    provider: '',
    type: 'oidc',
    displayName: '',
    iconUrl: '',
  });

  const handleCreate = async () => {
    if (!newProvider.provider.trim() || !newProvider.displayName.trim()) {
      toast.error('请填写提供商标识和显示名称');
      return;
    }

    try {
      setCreating(true);
      const slug = newProvider.provider.trim().toLowerCase();
      await oauthConfigApi.createProvider({
        provider: slug,
        type: newProvider.type,
        displayName: newProvider.displayName.trim(),
        iconUrl: newProvider.iconUrl.trim() || null,
      });
      toast.success('自定义 OAuth 提供商已创建');
      setShowCreateDialog(false);
      setNewProvider({ provider: '', type: 'oidc', displayName: '', iconUrl: '' });
      await fetchProviders();
      setEditingProvider(slug);
    } catch (error) {
      console.error('Failed to create oauth provider:', error);
      toast.error(error.message || '创建失败');
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (e, providerItem) => {
    const confirmed = await confirm(e, {
      title: `删除 ${providerItem.displayName || providerItem.provider}`,
      description: '删除后该提供商配置将丢失；已有用户关联记录不受影响但无法继续通过此渠道登录。',
      confirmText: '删除',
      variant: 'destructive',
    });
    if (!confirmed) return;

    try {
      await oauthConfigApi.deleteProvider(providerItem.provider);
      toast.success('OAuth 提供商已删除');
      setProviders((prev) => prev.filter((p) => p.provider !== providerItem.provider));
      if (editingProvider === providerItem.provider) {
        setEditingProvider(null);
      }
    } catch (error) {
      console.error('Failed to delete oauth provider:', error);
      toast.error(error.message || '删除失败');
    }
  };

  if (loading) {
    return <Loading text="加载中..." className="min-h-50" />;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4 mb-4">
        <div className="text-sm text-muted-foreground">
          配置第三方 OAuth / OIDC 登录提供商。支持内置平台以及自定义 OIDC（如 Keycloak、Authing、Casdoor、GitLab）与通用 OAuth 2.0。
        </div>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0"
          onClick={() => setShowCreateDialog(true)}
        >
          <Plus className="h-4 w-4" />
          添加
        </Button>
      </div>

      {providers.map((provider) => (
        <OAuthProviderCard
          key={provider.id}
          provider={provider}
          onUpdate={updateProvider}
          onDelete={handleDelete}
          editingProvider={editingProvider}
          setEditingProvider={setEditingProvider}
          testingProvider={testingProvider}
          setTestingProvider={setTestingProvider}
        />
      ))}

      <FormDialog
        open={showCreateDialog}
        onOpenChange={setShowCreateDialog}
        title="添加自定义 OAuth / OIDC 提供商"
        description="创建后请在展开的配置卡片中填写 Client ID、密钥与端点信息。"
        submitText="创建"
        loading={creating}
        disabled={!newProvider.provider.trim() || !newProvider.displayName.trim()}
        onSubmit={handleCreate}
      >
        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="new-oauth-type">协议类型 *</Label>
            <Select
              value={newProvider.type}
              onValueChange={(value) =>
                setNewProvider((prev) => ({ ...prev, type: value }))
              }
            >
              <SelectTrigger id="new-oauth-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {customTypes.map((ct) => (
                  <SelectItem key={ct.type} value={ct.type}>
                    {ct.defaultDisplayName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {customTypes.find((ct) => ct.type === newProvider.type)?.description && (
              <p className="text-xs text-muted-foreground">
                {customTypes.find((ct) => ct.type === newProvider.type).description}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="new-oauth-slug">唯一标识 (Slug) *</Label>
            <Input
              id="new-oauth-slug"
              value={newProvider.provider}
              onChange={(e) =>
                setNewProvider((prev) => ({ ...prev, provider: e.target.value }))
              }
              placeholder="例如: company-sso / gitlab / discord"
            />
            <p className="text-xs text-muted-foreground">
              仅限小写字母、数字、连字符和下划线，将用于回调路径 /auth/&#123;slug&#125;/callback
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="new-oauth-name">显示名称 *</Label>
            <Input
              id="new-oauth-name"
              value={newProvider.displayName}
              onChange={(e) =>
                setNewProvider((prev) => ({ ...prev, displayName: e.target.value }))
              }
              placeholder="例如: 公司统一登录 / GitLab"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="new-oauth-icon">自定义图标 URL（可选）</Label>
            <Input
              id="new-oauth-icon"
              value={newProvider.iconUrl}
              onChange={(e) =>
                setNewProvider((prev) => ({ ...prev, iconUrl: e.target.value }))
              }
              placeholder="https://example.com/logo.svg"
            />
          </div>
        </div>
      </FormDialog>
    </div>
  );
}

// 解析 additionalConfig
const parseAdditionalConfig = (config) => {
  try {
    return config ? JSON.parse(config) : {};
  } catch {
    return {};
  }
};

function OAuthProviderCard({
  provider,
  onUpdate,
  onDelete,
  editingProvider,
  setEditingProvider,
  testingProvider,
  setTestingProvider,
}) {
  const metadata = provider.metadata || {};
  const configFields = Array.isArray(metadata.configFields)
    ? metadata.configFields
    : [];
  const clientIdLabel = metadata.clientIdLabel || 'Client ID';
  const clientSecretLabel = metadata.clientSecretLabel || 'Client Secret';
  const isTextareaSecret = metadata.clientSecretInputType === 'textarea';
  const requiresCallbackUrl = metadata.requiresCallbackUrl !== false;
  const requiresScope = metadata.requiresScope !== false;
  const isFormPostCallback = metadata.callbackMode === 'backend_form_post';

  // 暂存后端最新返回的脱敏 provider，避免明文 clientSecret 进入 React state
  const latestServerProviderRef = useRef(null);

  const getInitialFormData = useCallback((p) => {
    const additional = parseAdditionalConfig(p.additionalConfig);
    const fields = Array.isArray(p.metadata?.configFields)
      ? p.metadata.configFields
      : [];
    const extraValues = {};
    for (const field of fields) {
      const raw = additional[field.key];
      if (field.type === 'json' && raw && typeof raw === 'object') {
        extraValues[field.key] = JSON.stringify(raw, null, 2);
      } else {
        extraValues[field.key] = raw ?? field.defaultValue ?? '';
      }
    }
    return {
      displayName: p.displayName || '',
      iconUrl: p.iconUrl || '',
      clientId: p.clientId || '',
      // 后端脱敏不下发明文密钥，表单留空表示保持原密钥不变
      clientSecret: '',
      callbackUrl: p.callbackUrl || '',
      scope: p.scope || '',
      extra: extraValues,
    };
  }, []);

  const buildSavePayload = useCallback((formData, p) => {
    // 刻意不提交 isEnabled：启用状态由卡片右上角 Switch 独立维护，
    // 避免在编辑态切换开关后再点「保存配置」时用旧快照将其静默覆盖
    const payload = {
      displayName: formData.displayName.trim() || p.displayName,
      iconUrl: formData.iconUrl.trim() || null,
      clientId: formData.clientId,
      callbackUrl: formData.callbackUrl,
      scope: formData.scope,
    };

    // 仅当管理员输入了新密钥时才提交，留空保留服务端原加密密钥
    if (formData.clientSecret.trim() !== '') {
      payload.clientSecret = formData.clientSecret;
    }

    const fields = Array.isArray(p.metadata?.configFields)
      ? p.metadata.configFields
      : [];
    if (fields.length > 0) {
      const additionalObj = {};
      for (const field of fields) {
        const val = formData.extra?.[field.key];
        if (val !== undefined && val !== '') {
          additionalObj[field.key] = val;
        }
      }
      payload.additionalConfig = JSON.stringify(additionalObj);
    }

    return payload;
  }, []);

  const updateApiFn = useCallback(async (id, payload) => {
    const res = await oauthConfigApi.updateProvider(id, payload);
    latestServerProviderRef.current = res?.provider || null;
    return res;
  }, []);

  const handleProviderUpdate = useCallback(
    (id, updates) => {
      const serverProvider = latestServerProviderRef.current;
      latestServerProviderRef.current = null;
      if (serverProvider) {
        onUpdate(id, serverProvider);
        return;
      }
      const { clientSecret, ...safeUpdates } = updates;
      onUpdate(id, {
        ...safeUpdates,
        ...(clientSecret ? { hasClientSecret: true } : {}),
      });
    },
    [onUpdate]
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
    getInitialFormData,
    buildSavePayload,
    editingProvider,
    setEditingProvider,
    testApiFn: (providerId) => oauthConfigApi.testProvider(providerId),
    testingProvider,
    setTestingProvider,
  });

  const updateExtraField = (key, value) => {
    setFormData((prev) => ({
      ...prev,
      extra: {
        ...(prev.extra || {}),
        [key]: value,
      },
    }));
  };

  // 准备 summary 内容
  const summaryContent = provider.clientId ? (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2 flex-wrap">
        <span>
          {clientIdLabel}:{' '}
          {provider.clientId.length > 24
            ? `${provider.clientId.substring(0, 24)}...`
            : provider.clientId}
        </span>
        {provider.isBuiltin === false && (
          <Badge variant="outline" className="text-[10px] h-4 px-1.5 uppercase">
            {provider.type}
          </Badge>
        )}
      </div>
      {provider.hasClientSecret && provider.clientSecretMask && (
        <div className="opacity-80">密钥状态: {provider.clientSecretMask}</div>
      )}
      {provider.callbackUrl && (
        <div className="opacity-80">回调 URL: {provider.callbackUrl}</div>
      )}
    </div>
  ) : null;

  const missingRequiredExtra = configFields.some(
    (field) => field.required && !String(formData.extra?.[field.key] ?? '').trim()
  );

  const canSave =
    Boolean(formData.clientId.trim()) &&
    Boolean(formData.clientSecret.trim() || provider.hasClientSecret) &&
    !missingRequiredExtra;

  const originPlaceholder =
    typeof window !== 'undefined' ? window.location.origin : 'https://your-domain.com';
  const defaultCallbackPlaceholder = isFormPostCallback
    ? `${originPlaceholder}/api/oauth/${provider.provider}/callback`
    : `${originPlaceholder}/auth/${provider.provider}/callback`;

  return (
    <ConfigProviderCard
      title={provider.displayName || provider.provider}
      description={metadata.description}
      icon={Globe}
      isEnabled={provider.isEnabled}
      isEditing={isEditing}
      onToggleEnabled={handleToggleEnabled}
      onEditClick={handleEditClick}
      onCancelClick={handleCancelClick}
      summary={summaryContent}
    >
      <div className="space-y-4 pt-2">
        {provider.isBuiltin === false && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor={`${provider.provider}-displayName`}>显示名称</Label>
              <Input
                id={`${provider.provider}-displayName`}
                value={formData.displayName}
                onChange={(e) =>
                  setFormData({ ...formData, displayName: e.target.value })
                }
                placeholder="登录按钮展示名称"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${provider.provider}-iconUrl`}>图标 URL（可选）</Label>
              <Input
                id={`${provider.provider}-iconUrl`}
                value={formData.iconUrl}
                onChange={(e) =>
                  setFormData({ ...formData, iconUrl: e.target.value })
                }
                placeholder="https://example.com/logo.svg"
              />
            </div>
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor={`${provider.provider}-clientId`}>
            {clientIdLabel} *
          </Label>
          <Input
            id={`${provider.provider}-clientId`}
            value={formData.clientId}
            onChange={(e) => setFormData({ ...formData, clientId: e.target.value })}
            placeholder={`输入 ${clientIdLabel}`}
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={`${provider.provider}-clientSecret`}>
              {clientSecretLabel}
              {!provider.hasClientSecret && ' *'}
            </Label>
            {provider.hasClientSecret && (
              <Badge variant="secondary" className="text-xs font-normal">
                已加密存储{provider.clientSecretMask ? ` (${provider.clientSecretMask})` : ''}
              </Badge>
            )}
          </div>
          {isTextareaSecret ? (
            <Textarea
              id={`${provider.provider}-clientSecret`}
              value={formData.clientSecret}
              onChange={(e) => setFormData({ ...formData, clientSecret: e.target.value })}
              placeholder={
                provider.hasClientSecret
                  ? '已配置私钥，留空则保持原私钥不变；如需更换请粘贴新内容'
                  : '-----BEGIN PRIVATE KEY----- ...'
              }
              rows={4}
              className="font-mono text-xs"
            />
          ) : (
            <Input
              id={`${provider.provider}-clientSecret`}
              type="password"
              value={formData.clientSecret}
              onChange={(e) => setFormData({ ...formData, clientSecret: e.target.value })}
              placeholder={
                provider.hasClientSecret
                  ? '已配置，留空则保持原密钥不变'
                  : `输入 ${clientSecretLabel}`
              }
              autoComplete="new-password"
            />
          )}
        </div>

        {/* 由后端驱动元数据动态渲染的扩展字段（如 Apple TeamID/KeyID、OIDC Issuer、OAuth2 端点与映射） */}
        {configFields.map((field) => {
          const fieldId = `${provider.provider}-extra-${field.key}`;
          const value = formData.extra?.[field.key] ?? '';

          return (
            <div key={field.key} className="space-y-2">
              <Label htmlFor={fieldId}>
                {field.label}
                {field.required && ' *'}
              </Label>

              {field.type === 'select' && Array.isArray(field.options) ? (
                <Select
                  value={String(value || field.defaultValue || '')}
                  onValueChange={(v) => updateExtraField(field.key, v)}
                >
                  <SelectTrigger id={fieldId}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {field.options.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : field.type === 'json' ? (
                <Textarea
                  id={fieldId}
                  value={value}
                  onChange={(e) => updateExtraField(field.key, e.target.value)}
                  placeholder={field.placeholder || ''}
                  rows={3}
                  className="font-mono text-xs"
                />
              ) : (
                <Input
                  id={fieldId}
                  type={field.type === 'url' ? 'url' : 'text'}
                  value={value}
                  onChange={(e) => updateExtraField(field.key, e.target.value)}
                  placeholder={field.placeholder || ''}
                />
              )}

              {field.helpText && (
                <p className="text-xs text-muted-foreground">{field.helpText}</p>
              )}
            </div>
          );
        })}

        {requiresCallbackUrl && (
          <div className="space-y-2">
            <Label htmlFor={`${provider.provider}-callbackUrl`}>回调 URL *</Label>
            <Input
              id={`${provider.provider}-callbackUrl`}
              value={formData.callbackUrl}
              onChange={(e) => setFormData({ ...formData, callbackUrl: e.target.value })}
              placeholder={defaultCallbackPlaceholder}
            />
            <p className="text-xs text-muted-foreground">
              在 OAuth 提供商后台配置此回调地址：{defaultCallbackPlaceholder}
            </p>
          </div>
        )}

        {requiresScope && (
          <div className="space-y-2">
            <Label htmlFor={`${provider.provider}-scope`}>权限范围 (Scope)</Label>
            <Textarea
              id={`${provider.provider}-scope`}
              value={formData.scope}
              onChange={(e) => setFormData({ ...formData, scope: e.target.value })}
              placeholder={
                metadata.defaultScope?.length
                  ? `JSON 数组格式，默认: ${JSON.stringify(metadata.defaultScope)}`
                  : 'JSON 数组格式，例如: ["openid", "profile", "email"]'
              }
              rows={2}
            />
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-2">
          <div className="flex items-center gap-2">
            <Button onClick={handleSave} disabled={saving || !canSave}>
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
            <Button
              variant="outline"
              onClick={handleTest}
              disabled={isTesting || !provider.clientId}
            >
              {isTesting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  测试中...
                </>
              ) : (
                '测试配置'
              )}
            </Button>
          </div>

          {provider.isBuiltin === false && (
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive hover:bg-destructive/10"
              disabled={provider.isEnabled}
              title={provider.isEnabled ? '请先停用该提供商后再删除' : '删除此自定义提供商'}
              onClick={(e) => onDelete?.(e, provider)}
            >
              <Trash2 className="h-4 w-4" />
              删除
            </Button>
          )}
        </div>
      </div>
    </ConfigProviderCard>
  );
}
