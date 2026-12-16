'use client';

import { useState, useCallback, useRef, useMemo } from 'react';
import { toast } from 'sonner';
import {
  Loader2,
  Check,
  HardDrive,
  Database,
  Server,
  Plus,
  Trash2,
  ShieldCheck,
} from 'lucide-react';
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
import { FormDialog } from '@/components/common/FormDialog';
import { confirm } from '@/components/common/ConfirmPopover';
import { Loading } from '@/components/common/Loading';
import { storageConfigApi } from '@/lib/api';
import { useProviderSettings } from '@/hooks/dashboard/useProviderSettings';
import { useProviderCard } from '@/hooks/dashboard/useProviderCard';
import { ConfigProviderCard } from './ConfigProviderCard';

const TYPE_ICONS = {
  local: HardDrive,
  s3: Database,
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

    const trimmed = typeof val === 'string' ? val.trim() : val;
    config[field.key] = trimmed === '' ? null : trimmed;
  }

  return { config };
}

export function StorageSettings({ settings, handleChange, saving: settingSaving }) {
  const [providerTypes, setProviderTypes] = useState([]);

  const fetchProvidersWithMeta = useCallback(async () => {
    const data = await storageConfigApi.getAllProviders();
    if (Array.isArray(data.providerTypes)) {
      setProviderTypes(data.providerTypes);
    }
    return data;
  }, []);

  const {
    providers,
    setProviders,
    loading,
    editingProvider: editingSlug,
    setEditingProvider: setEditingSlug,
    testingProvider: testingSlug,
    setTestingProvider: setTestingSlug,
    updateProvider,
    fetchProviders,
  } = useProviderSettings({
    fetchFn: fetchProvidersWithMeta,
    idField: 'slug',
    exclusiveEnable: true,
    errorMessage: '获取存储服务配置失败',
  });

  const creatableTypes = useMemo(
    () => providerTypes.filter((t) => t.canCreateMultiple),
    [providerTypes]
  );

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newProvider, setNewProvider] = useState({
    slug: '',
    type: 's3',
    displayName: '',
    presetId: '',
    config: {},
  });

  const selectedTypeMeta = useMemo(
    () => creatableTypes.find((t) => t.type === newProvider.type) || creatableTypes[0] || null,
    [creatableTypes, newProvider.type]
  );

  const handleOpenCreateForm = () => {
    const defaultType = creatableTypes[0]?.type || 's3';
    setNewProvider({
      slug: '',
      type: defaultType,
      displayName: '',
      presetId: '',
      config: {},
    });
    setShowCreateForm(true);
  };

  const handleApplyPreset = (preset) => {
    const presets = Array.isArray(selectedTypeMeta?.presets) ? selectedTypeMeta.presets : [];
    setNewProvider((prev) => {
      const prevPreset = presets.find((p) => p.id === prev.presetId);
      const shouldReplaceSlug =
        !prev.slug || (prevPreset && prev.slug === prevPreset.suggestedSlug);
      const shouldReplaceName =
        !prev.displayName || (prevPreset && prev.displayName === prevPreset.displayName);

      return {
        ...prev,
        presetId: preset.id,
        slug: shouldReplaceSlug ? preset.suggestedSlug : prev.slug,
        displayName: shouldReplaceName ? preset.displayName : prev.displayName,
        config: { ...(preset.defaults || {}) },
      };
    });
  };

  const handleCreate = async () => {
    if (!newProvider.slug || !newProvider.displayName) {
      toast.error('请填写标识和显示名称');
      return;
    }

    try {
      setCreating(true);
      await storageConfigApi.createProvider({
        slug: newProvider.slug.trim(),
        type: newProvider.type,
        displayName: newProvider.displayName.trim(),
        config: newProvider.config,
      });
      toast.success('存储服务商已创建');
      const createdSlug = newProvider.slug.trim();
      setShowCreateForm(false);
      setNewProvider({ slug: '', type: 's3', displayName: '', presetId: '', config: {} });
      await fetchProviders();
      setEditingSlug(createdSlug);
    } catch (error) {
      console.error('Failed to create storage provider:', error);
      toast.error(error.message || '创建失败');
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (e, slug) => {
    const confirmed = await confirm(e, {
      title: '删除存储服务商',
      description: '确定删除此存储服务商配置吗？删除后将无法恢复。',
      confirmText: '删除',
      variant: 'destructive',
    });
    if (!confirmed) return;

    try {
      await storageConfigApi.deleteProvider(slug);
      toast.success('存储服务商已删除');
      setProviders((prev) => prev.filter((p) => p.slug !== slug));
      if (editingSlug === slug) {
        setEditingSlug(null);
      }
    } catch (error) {
      console.error('Failed to delete storage provider:', error);
      toast.error(error.message || '删除失败');
    }
  };

  if (loading) {
    return <Loading text="加载中..." className="min-h-50" />;
  }

  const stripExifSetting = settings?.upload_strip_exif;
  const stripExifEnabled =
    stripExifSetting !== undefined ? Boolean(stripExifSetting.value) : true;

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4 mb-2">
        <div className="text-sm text-muted-foreground">
          配置文件存储服务，用于保存用户上传的图片、附件等文件。切换服务商后，已上传的文件仍保留在原始存储位置并按原服务商回源。
        </div>
        {creatableTypes.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={handleOpenCreateForm}
          >
            <Plus className="h-4 w-4" />
            添加
          </Button>
        )}
      </div>

      {/* 全局上传媒体策略（与具体存储服务商解耦） */}
      {settings && handleChange && (
        <div className="rounded-lg border border-border bg-card p-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <div className="space-y-0.5">
                <Label htmlFor="global-upload-strip-exif" className="text-sm font-medium">
                  服务端上传自动剥离 EXIF 元数据
                </Label>
                <p className="text-xs text-muted-foreground">
                  开启后，经服务端中转上传的图片将自动按 EXIF 校正方向并剥离 GPS 定位与设备信息（对象存储客户端直传模式不经过服务端，此选项不生效）
                </p>
              </div>
            </div>
            <Switch
              id="global-upload-strip-exif"
              checked={stripExifEnabled}
              disabled={settingSaving}
              onCheckedChange={(checked) => handleChange('upload_strip_exif', checked)}
            />
          </div>
        </div>
      )}

      {providers.map((provider) => (
        <StorageProviderCard
          key={provider.id}
          provider={provider}
          onUpdate={updateProvider}
          onDelete={handleDelete}
          editingSlug={editingSlug}
          setEditingSlug={setEditingSlug}
          testingSlug={testingSlug}
          setTestingSlug={setTestingSlug}
        />
      ))}

      <FormDialog
        open={showCreateForm}
        onOpenChange={(open) => {
          setShowCreateForm(open);
          if (!open) {
            setNewProvider({ slug: '', type: 's3', displayName: '', presetId: '', config: {} });
          }
        }}
        title="添加存储服务商"
        description="创建一个新的存储服务商实例，创建后可在卡片中配置详细参数。"
        submitText="创建"
        onSubmit={handleCreate}
        loading={creating}
        disabled={!newProvider.slug || !newProvider.displayName}
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="new-provider-type">存储类型</Label>
            <Select
              value={newProvider.type}
              onValueChange={(value) =>
                setNewProvider((prev) => ({ ...prev, type: value, presetId: '', config: {} }))
              }
            >
              <SelectTrigger id="new-provider-type">
                <SelectValue placeholder="选择类型" />
              </SelectTrigger>
              <SelectContent>
                {creatableTypes.map((t) => (
                  <SelectItem key={t.type} value={t.type}>
                    {t.defaultDisplayName || t.type}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selectedTypeMeta?.description && (
              <p className="text-xs text-muted-foreground">{selectedTypeMeta.description}</p>
            )}
          </div>

          {Array.isArray(selectedTypeMeta?.presets) && selectedTypeMeta.presets.length > 0 && (
            <div className="space-y-2">
              <Label>厂商快捷预设（可选）</Label>
              <div className="flex flex-wrap gap-1.5">
                {selectedTypeMeta.presets.map((preset) => (
                  <Button
                    key={preset.id}
                    type="button"
                    size="sm"
                    variant={newProvider.presetId === preset.id ? 'default' : 'outline'}
                    className="h-7 text-xs"
                    onClick={() => handleApplyPreset(preset)}
                  >
                    {preset.label}
                  </Button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="new-provider-slug">标识 (slug)</Label>
            <Input
              id="new-provider-slug"
              value={newProvider.slug}
              onChange={(e) => setNewProvider({ ...newProvider, slug: e.target.value })}
              placeholder="如 aliyun-oss、cloudflare-r2、minio"
            />
            <p className="text-xs text-muted-foreground">
              仅限小写字母、数字和连字符，创建后不可修改
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="new-provider-name">显示名称</Label>
            <Input
              id="new-provider-name"
              value={newProvider.displayName}
              onChange={(e) => setNewProvider({ ...newProvider, displayName: e.target.value })}
              placeholder="如 阿里云 OSS、Cloudflare R2"
            />
          </div>
        </div>
      </FormDialog>
    </div>
  );
}

function StorageProviderCard({
  provider,
  onUpdate,
  onDelete,
  editingSlug,
  setEditingSlug,
  testingSlug,
  setTestingSlug,
}) {
  const metadata = provider.metadata || {};
  const config = provider.config || {};
  const secretStatus = provider.secretStatus || {};
  const configFields = Array.isArray(metadata.configFields) ? metadata.configFields : [];
  const fileCount = provider.fileCount ?? 0;
  const Icon = TYPE_ICONS[provider.type] || Server;

  // 暂存后端返回的最新脱敏 provider，确保明文密钥永不进入 React state
  const latestServerProviderRef = useRef(null);

  const updateApiFn = useCallback(async (slug, payload) => {
    const res = await storageConfigApi.updateProvider(slug, payload);
    latestServerProviderRef.current = res?.provider || null;
    return res;
  }, []);

  const handleProviderUpdate = useCallback(
    (slug, updates) => {
      const serverProvider = latestServerProviderRef.current;
      latestServerProviderRef.current = null;
      if (serverProvider) {
        onUpdate(slug, serverProvider);
        return;
      }
      onUpdate(slug, updates);
    },
    [onUpdate]
  );

  const testApiFn = useCallback((slug) => storageConfigApi.testProvider(slug), []);

  const {
    formData,
    setFormData,
    saving,
    toggling,
    isEditing,
    isTesting,
    handleEditClick,
    handleCancelClick,
    handleSave,
    handleToggleEnabled,
    handleTest,
  } = useProviderCard({
    provider,
    idField: 'slug',
    updateApiFn,
    onUpdate: handleProviderUpdate,
    getInitialFormData: buildInitialFormData,
    buildSavePayload: buildSaveConfigPayload,
    editingProvider: editingSlug,
    setEditingProvider: setEditingSlug,
    testApiFn,
    testingProvider: testingSlug,
    setTestingProvider: setTestingSlug,
  });

  const isDirty = useMemo(() => {
    const initial = buildInitialFormData(provider);
    return configFields.some((field) => {
      const cur = formData[field.key];
      const orig = initial[field.key];
      if (field.type === 'boolean') {
        return Boolean(cur) !== Boolean(orig);
      }
      return String(cur ?? '') !== String(orig ?? '');
    });
  }, [formData, provider, configFields]);

  const handleFieldChange = (key, value) => {
    setFormData((prev) => ({ ...prev, [key]: value }));
  };

  const summaryLines = useMemo(() => {
    const lines = [];
    const summaryFields = Array.isArray(metadata.summaryFields) ? metadata.summaryFields : [];
    for (const sf of summaryFields) {
      const val = config[sf.key];
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        lines.push(`${sf.label}: ${val}`);
      }
    }

    const secretFields = configFields.filter((f) => f.secret);
    for (const sf of secretFields) {
      const status = secretStatus[sf.key];
      if (status?.configured) {
        lines.push(`${sf.label}: ${status.mask || '已配置'}`);
      }
    }

    if (fileCount > 0) {
      lines.push(`关联文件: ${fileCount} 个`);
    }

    return lines;
  }, [metadata.summaryFields, config, configFields, secretStatus, fileCount]);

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

  const canDelete = metadata.canDelete === true && provider.type !== 'local';
  const deleteDisabled = provider.isEnabled || fileCount > 0;
  const deleteTitle = provider.isEnabled
    ? '请先切换到其他存储服务商后再删除'
    : fileCount > 0
      ? `该服务商下仍有 ${fileCount} 个历史文件引用，不可删除`
      : '删除此存储服务商';

  // 将连续的 halfWidth 字段两两分组渲染，其余整行展示
  const fieldRows = useMemo(() => {
    const rows = [];
    let i = 0;
    while (i < configFields.length) {
      const current = configFields[i];
      const next = configFields[i + 1];
      if (current.halfWidth && next?.halfWidth) {
        rows.push([current, next]);
        i += 2;
      } else {
        rows.push([current]);
        i += 1;
      }
    }
    return rows;
  }, [configFields]);

  const renderField = (field) => {
    const inputId = `${provider.slug}-${field.key}`;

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
              : field.type === 'number'
                ? 'number'
                : 'text'
          }
          value={formData[field.key] ?? ''}
          onChange={(e) => handleFieldChange(field.key, e.target.value)}
          placeholder={
            field.secret && isConfiguredSecret
              ? '已加密保存，留空表示保持不变'
              : field.placeholder || ''
          }
          autoComplete={field.secret ? 'new-password' : 'off'}
        />
        {field.description && (
          <p className="text-xs text-muted-foreground">{field.description}</p>
        )}
      </div>
    );
  };

  return (
    <ConfigProviderCard
      title={provider.displayName || metadata.defaultDisplayName || provider.slug}
      description={
        provider.type === 'local'
          ? metadata.description
          : `${provider.slug}${metadata.defaultDisplayName ? ` · ${metadata.defaultDisplayName}` : ''}`
      }
      icon={Icon}
      isEnabled={provider.isEnabled}
      isEditing={isEditing}
      switchDisabled={saving || toggling}
      onToggleEnabled={handleToggleEnabled}
      onEditClick={configFields.length > 0 ? handleEditClick : undefined}
      onCancelClick={configFields.length > 0 ? handleCancelClick : undefined}
      summary={summaryContent}
    >
      <div className="space-y-4 pt-2">
        {fieldRows.map((row, idx) =>
          row.length === 2 ? (
            <div key={idx} className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {row.map((field) => renderField(field))}
            </div>
          ) : (
            renderField(row[0])
          )
        )}

        {/* 操作按钮 */}
        <div className="flex items-center gap-2 pt-2 border-t border-border">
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

          {metadata.supportsTest && (
            <Button
              variant="outline"
              onClick={() => handleTest()}
              disabled={isTesting || saving || isDirty}
              title={isDirty ? '请先保存修改后再测试连接' : undefined}
            >
              {isTesting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  测试中...
                </>
              ) : isDirty ? (
                '保存后可测试'
              ) : (
                '测试连接'
              )}
            </Button>
          )}

          {canDelete && (
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto text-destructive hover:text-destructive hover:bg-destructive/10"
              onClick={(e) => onDelete(e, provider.slug)}
              disabled={deleteDisabled}
              title={deleteTitle}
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
