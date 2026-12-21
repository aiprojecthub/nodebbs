'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import CopyButton from '@/components/common/CopyButton';
import { SettingItem, SettingSection } from '@/components/common/SettingLayout';
import { WebhookLogsPanel } from '@/app/dashboard/settings/components/WebhookLogsPanel';
import { useSettings } from '@/contexts/SettingsContext';
import { webhookConfigApi } from '@/lib/api';
import { cn } from '@/lib/utils';

const DEFAULT_CHANNEL = 'generic';
const DEFAULT_RETRY_COUNT = 3;
const DEFAULT_TIMEOUT_MS = 5000;

const FALLBACK_CHANNEL_META = {
  id: 'generic',
  label: '标准通用 Webhook',
  category: '通用',
  description: '发送标准事件 JSON 并附带 X-Webhook-* 请求头与 HMAC-SHA256 防重放签名',
  defaultUrl: '',
  urlRequired: true,
  urlLabel: 'Webhook URL',
  urlPlaceholder: 'https://your-service.example.com/webhooks/nodebbs',
  secretMode: 'optional',
  secretLabel: 'HMAC-SHA256 签名密钥（可选）',
  secretDescription: '设置后会在 X-Webhook-Signature 请求头中附带 sha256=... 防重放签名',
  extraFields: [],
};

const VERIFY_SAMPLE_CODE = `import crypto from 'node:crypto';

/**
 * NodeBBS Webhook 验签示例（防篡改 + 5 分钟防重放）
 * rawBody 必须是未经 JSON.parse 重新序列化的原始 UTF-8 请求体字符串
 */
export function verifyNodeBBSWebhook(headers, rawBody, secret, toleranceSec = 300) {
  const timestamp = headers['x-webhook-timestamp'];
  const signature = headers['x-webhook-signature'];
  const deliveryId = headers['x-webhook-delivery'];

  if (!timestamp || !signature) return { ok: false, reason: 'missing_headers' };

  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - Number(timestamp)) > toleranceSec) {
    return { ok: false, reason: 'timestamp_expired' };
  }

  const expected =
    'sha256=' +
    crypto
      .createHmac('sha256', secret)
      .update(\`\${timestamp}.\${rawBody}\`)
      .digest('hex');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { ok: false, reason: 'invalid_signature' };
  }

  return { ok: true, deliveryId };
}`;

const SAMPLE_PAYLOAD_JSON = `{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "event": "topic.created",
  "timestamp": "2026-12-21T15:05:14.000Z",
  "data": {
    "id": 42,
    "userId": 7,
    "title": "示例话题标题",
    "slug": "example-topic",
    "categoryId": 1,
    "createdAt": "2026-12-21T15:05:14.000Z"
  }
}`;

function generateRandomSecret() {
  const bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  return `whsec_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** 清理空字符串键，避免输入框填写再清空后产生 `{ key: '' } !== {}` 假脏状态 */
function cleanChannelConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const cleaned = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string' && v.trim() !== '') {
      cleaned[k] = v.trim();
    }
  }
  return cleaned;
}

function normalizeSavedWebhookConfig(raw) {
  const cfg = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const retryCount =
    typeof cfg.retryCount === 'number' && Number.isInteger(cfg.retryCount)
      ? cfg.retryCount
      : DEFAULT_RETRY_COUNT;
  const timeout =
    typeof cfg.timeout === 'number' && Number.isFinite(cfg.timeout)
      ? Math.round(cfg.timeout)
      : DEFAULT_TIMEOUT_MS;

  return {
    channel: typeof cfg.channel === 'string' && cfg.channel ? cfg.channel : DEFAULT_CHANNEL,
    channelConfig: cleanChannelConfig(cfg.channelConfig),
    enabled: Boolean(cfg.enabled),
    url: typeof cfg.url === 'string' ? cfg.url : '',
    hasSecret: Boolean(cfg.hasSecret),
    secretMasked: typeof cfg.secretMasked === 'string' ? cfg.secretMasked : null,
    events: Array.isArray(cfg.events) ? cfg.events : [],
    retryCount,
    timeout,
  };
}

function isValidHttpUrlPrefix(value) {
  if (!value) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function WebhookSettings() {
  const { settings, updateSetting, refreshSettings } = useSettings();
  const [activeTab, setActiveTab] = useState('config');

  const savedConfig = useMemo(
    () => normalizeSavedWebhookConfig(settings?.webhook_config?.value),
    [settings?.webhook_config?.value]
  );
  const savedEventsKey = useMemo(
    () => JSON.stringify([...savedConfig.events].sort()),
    [savedConfig.events]
  );
  const savedChannelConfigKey = useMemo(
    () => JSON.stringify(savedConfig.channelConfig),
    [savedConfig.channelConfig]
  );

  // 表单草稿状态
  const [channel, setChannel] = useState(savedConfig.channel);
  const [channelConfig, setChannelConfig] = useState(savedConfig.channelConfig);
  const [enabled, setEnabled] = useState(savedConfig.enabled);
  const [url, setUrl] = useState(savedConfig.url);
  const [events, setEvents] = useState(savedConfig.events);
  const [retryCount, setRetryCount] = useState(String(savedConfig.retryCount));
  const [timeout, setTimeoutVal] = useState(String(savedConfig.timeout));

  // 密钥/凭据编辑状态：'keep'（保持已保存）| 'replace'（替换为新值）| 'clear'（显式清空）
  const [secretMode, setSecretMode] = useState('keep');
  const [newSecret, setNewSecret] = useState('');
  const [showNewSecret, setShowNewSecret] = useState(false);

  // 动态事件目录与渠道目录
  const [channels, setChannels] = useState([FALLBACK_CHANNEL_META]);
  const [eventGroups, setEventGroups] = useState([]);
  const [registeredEventSet, setRegisteredEventSet] = useState(null);
  const [loadingMeta, setLoadingMeta] = useState(true);

  // 操作与诊断状态
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [docsOpen, setDocsOpen] = useState(false);

  // 若从非管理页跳转进入且初始上下文缺少 webhook_config，静默刷新一次
  useEffect(() => {
    if (!settings?.webhook_config) {
      refreshSettings({ silent: true });
    }
  }, [settings?.webhook_config, refreshSettings]);

  // 统一同步/重置草稿状态（供远端更新同步与「重置修改」共用）
  const syncDraftFromSaved = useCallback(
    ({ clearTestResult = false } = {}) => {
      setChannel(savedConfig.channel);
      setChannelConfig(savedConfig.channelConfig);
      setEnabled(savedConfig.enabled);
      setUrl(savedConfig.url);
      setEvents(savedConfig.events);
      setRetryCount(String(savedConfig.retryCount));
      setTimeoutVal(String(savedConfig.timeout));
      setSecretMode('keep');
      setNewSecret('');
      setShowNewSecret(false);
      if (clearTestResult) setTestResult(null);
    },
    [
      savedConfig.channel,
      savedConfig.channelConfig,
      savedConfig.enabled,
      savedConfig.url,
      savedConfig.events,
      savedConfig.retryCount,
      savedConfig.timeout,
    ]
  );

  useEffect(() => {
    syncDraftFromSaved();
  }, [
    syncDraftFromSaved,
    savedChannelConfigKey,
    savedEventsKey,
    savedConfig.hasSecret,
    savedConfig.secretMasked,
  ]);

  // 拉取平台动态注册的可订阅事件目录与内置渠道元数据
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoadingMeta(true);
        const data = await webhookConfigApi.getEvents();
        if (cancelled) return;
        const groups = Array.isArray(data?.groups) ? data.groups : [];
        const allEvents = Array.isArray(data?.events) ? data.events : [];
        const channelList =
          Array.isArray(data?.channels) && data.channels.length > 0
            ? data.channels
            : [FALLBACK_CHANNEL_META];
        setEventGroups(groups);
        setRegisteredEventSet(new Set(allEvents.map((e) => e.event)));
        setChannels(channelList);
      } catch (error) {
        if (!cancelled) {
          toast.error(error?.message || '加载 Webhook 事件与渠道目录失败');
        }
      } finally {
        if (!cancelled) setLoadingMeta(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const channelMap = useMemo(
    () => Object.fromEntries(channels.map((ch) => [ch.id, ch])),
    [channels]
  );

  const channelLabelMap = useMemo(
    () => Object.fromEntries(channels.map((ch) => [ch.id, ch.label])),
    [channels]
  );

  const channelsByCategory = useMemo(() => {
    const map = new Map();
    for (const ch of channels) {
      const cat = ch.category || '其他';
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat).push(ch);
    }
    return Array.from(map.entries());
  }, [channels]);

  const currentChannelMeta = channelMap[channel] || FALLBACK_CHANNEL_META;
  const isSameChannelAsSaved = channel === savedConfig.channel;
  const hasReusableSavedSecret = isSameChannelAsSaved && savedConfig.hasSecret;
  const cleanedChannelConfig = useMemo(() => cleanChannelConfig(channelConfig), [channelConfig]);

  // 已订阅但当前已不在注册表中的历史事件（如对应扩展已停用或事件已移除）
  const staleEvents = useMemo(() => {
    if (!registeredEventSet) return [];
    return events.filter((ev) => !registeredEventSet.has(ev));
  }, [events, registeredEventSet]);

  const totalRegisteredCount = useMemo(
    () => eventGroups.reduce((sum, g) => sum + (g.events?.length || 0), 0),
    [eventGroups]
  );

  const selectedRegisteredCount = useMemo(() => {
    if (!registeredEventSet) return events.length;
    return events.filter((ev) => registeredEventSet.has(ev)).length;
  }, [events, registeredEventSet]);

  const isDirty = useMemo(() => {
    const currentEventsKey = JSON.stringify([...events].sort());
    const parsedRetry = Number.parseInt(retryCount, 10);
    const parsedTimeout = Number.parseInt(timeout, 10);

    if (channel !== savedConfig.channel) return true;
    if (JSON.stringify(cleanedChannelConfig) !== savedChannelConfigKey) return true;
    if (enabled !== savedConfig.enabled) return true;
    if (url.trim() !== savedConfig.url.trim()) return true;
    if (currentEventsKey !== savedEventsKey) return true;
    if (parsedRetry !== savedConfig.retryCount) return true;
    if (parsedTimeout !== savedConfig.timeout) return true;
    if (secretMode === 'clear' && hasReusableSavedSecret) return true;
    if (secretMode === 'replace' && newSecret.trim() !== '') return true;
    return false;
  }, [
    channel,
    cleanedChannelConfig,
    enabled,
    url,
    events,
    retryCount,
    timeout,
    secretMode,
    newSecret,
    savedConfig,
    savedChannelConfigKey,
    savedEventsKey,
    hasReusableSavedSecret,
  ]);

  const urlFormatInvalid = useMemo(() => {
    const trimmed = url.trim();
    return Boolean(trimmed) && !isValidHttpUrlPrefix(trimmed);
  }, [url]);

  // 统一渠道前置校验（供「测试连接」可用态、触发测试与启用保存三处共用）
  const getChannelInputError = useCallback(
    (requireActiveFields) => {
      const trimmedUrl = url.trim();
      if (trimmedUrl && !isValidHttpUrlPrefix(trimmedUrl)) {
        return 'Webhook URL 必须以 http:// 或 https:// 开头且格式合法';
      }
      if (!requireActiveFields) return null;

      if (currentChannelMeta.urlRequired && !trimmedUrl) {
        return `请先填写 ${currentChannelMeta.urlLabel}`;
      }
      if (currentChannelMeta.secretMode === 'required') {
        const hasNewSecret = secretMode === 'replace' && newSecret.trim() !== '';
        const canUseSaved = secretMode === 'keep' && hasReusableSavedSecret;
        if (!hasNewSecret && !canUseSaved) {
          return `请先填写 ${currentChannelMeta.secretLabel}`;
        }
      }
      for (const field of currentChannelMeta.extraFields || []) {
        if (field.required && !cleanedChannelConfig[field.key]) {
          return `请先填写 ${field.label}`;
        }
      }
      return null;
    },
    [url, currentChannelMeta, secretMode, newSecret, hasReusableSavedSecret, cleanedChannelConfig]
  );

  const canTestNow = useMemo(() => getChannelInputError(true) === null, [getChannelInputError]);

  const handleChannelChange = (nextChannel) => {
    if (nextChannel === channel) return;
    const nextMeta = channelMap[nextChannel] || FALLBACK_CHANNEL_META;
    setChannel(nextChannel);
    setTestResult(null);

    if (nextChannel === savedConfig.channel) {
      setUrl(savedConfig.url);
      setChannelConfig(savedConfig.channelConfig);
      setSecretMode('keep');
      setNewSecret('');
      setShowNewSecret(false);
    } else {
      setUrl('');
      setChannelConfig({});
      setSecretMode(nextMeta.secretMode === 'required' ? 'replace' : 'keep');
      setNewSecret('');
      setShowNewSecret(false);
    }
  };

  const updateChannelConfigField = (key, val) => {
    setChannelConfig((prev) => ({ ...prev, [key]: val }));
  };

  const toggleEvent = (eventValue) => {
    setEvents((prev) =>
      prev.includes(eventValue)
        ? prev.filter((item) => item !== eventValue)
        : [...prev, eventValue]
    );
  };

  const toggleGroupEvents = (groupEvents) => {
    const groupKeys = groupEvents.map((e) => e.event);
    const allSelected = groupKeys.every((k) => events.includes(k));
    setEvents((prev) =>
      allSelected
        ? prev.filter((k) => !groupKeys.includes(k))
        : Array.from(new Set([...prev, ...groupKeys]))
    );
  };

  const handleRemoveStaleEvents = () => {
    if (!registeredEventSet) return;
    setEvents((prev) => prev.filter((ev) => registeredEventSet.has(ev)));
  };

  const handleGenerateSecret = () => {
    const generated = generateRandomSecret();
    setSecretMode('replace');
    setNewSecret(generated);
    setShowNewSecret(true);
    toast.info('已生成新签名密钥，请先复制再点击保存配置');
  };

  const parseNumericBounds = () => {
    const parsedRetry = Number.parseInt(retryCount, 10);
    if (!Number.isInteger(parsedRetry) || parsedRetry < 0 || parsedRetry > 10) {
      return { error: '重试次数必须是 0 到 10 之间的整数' };
    }
    const parsedTimeout = Number.parseInt(timeout, 10);
    if (!Number.isInteger(parsedTimeout) || parsedTimeout < 1000 || parsedTimeout > 30000) {
      return { error: '超时时间必须是 1000 到 30000 毫秒之间的整数' };
    }
    return { retryCount: parsedRetry, timeout: parsedTimeout };
  };

  const handleTest = async () => {
    const inputErr = getChannelInputError(true);
    if (inputErr) {
      toast.error(inputErr);
      return;
    }

    const bounds = parseNumericBounds();
    if (bounds.error) {
      toast.error(bounds.error);
      return;
    }

    try {
      setTesting(true);
      setTestResult(null);
      const res = await webhookConfigApi.testWebhook({
        channel,
        channelConfig: cleanedChannelConfig,
        url: url.trim(),
        secret: secretMode === 'replace' ? newSecret.trim() : undefined,
        // 仅在保持原密钥模式且未切换渠道时复用服务端已存密钥，避免 replace 留空误复用旧密钥
        useSavedSecret: secretMode === 'keep' && isSameChannelAsSaved,
        timeout: bounds.timeout,
      });

      setTestResult({
        success: true,
        deliveryId: res.deliveryId,
        statusCode: res.statusCode,
        durationMs: res.durationMs,
        responseSnippet: res.responseSnippet || '',
        error: null,
      });
      toast.success(`Webhook 测试成功（HTTP ${res.statusCode} · ${res.durationMs}ms）`);
    } catch (error) {
      const detail = error?.data || {};
      setTestResult({
        success: false,
        deliveryId: detail.deliveryId || null,
        statusCode: detail.statusCode ?? null,
        durationMs: detail.durationMs ?? null,
        responseSnippet: detail.responseSnippet || '',
        error: error?.message || 'Webhook 测试失败',
      });
      toast.error(error?.message || 'Webhook 测试失败');
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    const inputErr = getChannelInputError(enabled);
    if (inputErr) {
      toast.error(inputErr);
      return;
    }

    const bounds = parseNumericBounds();
    if (bounds.error) {
      toast.error(bounds.error);
      return;
    }

    const payload = {
      channel,
      channelConfig: cleanedChannelConfig,
      enabled,
      url: url.trim(),
      events,
      retryCount: bounds.retryCount,
      timeout: bounds.timeout,
    };

    if (currentChannelMeta.secretMode !== 'none') {
      if (secretMode === 'clear') {
        payload.clearSecret = true;
      } else if (secretMode === 'replace' && newSecret.trim() !== '') {
        payload.secret = newSecret.trim();
      }
    }

    try {
      setSaving(true);
      const result = await updateSetting('webhook_config', payload);
      if (result?.success) {
        setSecretMode('keep');
        setNewSecret('');
        setShowNewSecret(false);
        toast.success('Webhook 配置已保存');
      } else {
        toast.error(result?.error || '保存 Webhook 配置失败');
      }
    } catch (error) {
      toast.error(error?.message || '保存 Webhook 配置失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="config">Webhook 配置</TabsTrigger>
          <TabsTrigger value="logs">投递记录</TabsTrigger>
        </TabsList>

        <TabsContent value="config" className="mt-4 space-y-6">
          {/* 区块 1：推送渠道与目标端点 */}
          <SettingSection
            title="渠道与端点"
            description="支持标准通用 Webhook 及 10 种主流 IM / 个人推送渠道的原生协议适配。"
          >
            <SettingItem
              title="启用 Webhook"
              description="开启后将按下方订阅清单异步推送事件；关闭后立即停止所有新投递与待执行重试"
            >
              <div className="flex items-center gap-3">
                <Badge variant={enabled ? 'default' : 'secondary'}>
                  {enabled ? '已启用' : '未启用'}
                </Badge>
                <Switch checked={enabled} onCheckedChange={setEnabled} />
              </div>
            </SettingItem>

            <SettingItem
              title="推送渠道"
              description={currentChannelMeta.description}
              layout="responsive"
            >
              <Select value={channel} onValueChange={handleChannelChange}>
                <SelectTrigger className="w-full sm:w-64">
                  <SelectValue placeholder="选择推送渠道" />
                </SelectTrigger>
                <SelectContent>
                  {channelsByCategory.map(([category, list]) => (
                    <SelectGroup key={category}>
                      <SelectLabel>{category}</SelectLabel>
                      {list.map((ch) => (
                        <SelectItem key={ch.id} value={ch.id}>
                          {ch.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
            </SettingItem>

            <SettingItem
              title={currentChannelMeta.urlLabel || 'Webhook URL'}
              description={
                currentChannelMeta.defaultUrl
                  ? `留空将自动使用官方地址 ${currentChannelMeta.defaultUrl}；如需使用自建服务或反向代理可填写自定义地址（默认拦截本地/内网及云元数据地址，仅开发环境放行 localhost）`
                  : '仅支持 http/https；默认拦截本地、内网及云元数据地址且禁止 3xx 重定向（仅开发环境放行 localhost 便于本地调试）'
              }
              layout="vertical"
            >
              <div className="space-y-1.5">
                <Input
                  id="webhook-url"
                  type="url"
                  placeholder={currentChannelMeta.urlPlaceholder}
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  autoComplete="off"
                  aria-invalid={urlFormatInvalid}
                />
                {urlFormatInvalid && (
                  <p className="text-xs text-destructive">
                    请输入以 http:// 或 https:// 开头的有效 URL
                  </p>
                )}
              </div>
            </SettingItem>

            {(currentChannelMeta.extraFields || []).map((field) => (
              <SettingItem
                key={field.key}
                title={field.label}
                description={field.description || ''}
                layout="vertical"
              >
                <Input
                  id={`webhook-extra-${field.key}`}
                  type="text"
                  placeholder={field.placeholder}
                  value={channelConfig?.[field.key] || ''}
                  onChange={(e) => updateChannelConfigField(field.key, e.target.value)}
                  autoComplete="off"
                />
              </SettingItem>
            ))}
          </SettingSection>

          {/* 区块 2：凭据 / 签名密钥管理（仅当前渠道支持密钥时展示） */}
          {currentChannelMeta.secretMode !== 'none' && (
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
                          onClick={handleGenerateSecret}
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
                          onClick={() => {
                            setSecretMode('replace');
                            setNewSecret('');
                            setShowNewSecret(false);
                          }}
                        >
                          {hasReusableSavedSecret ? '替换' : '填写'}
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() => {
                            setSecretMode('keep');
                            setNewSecret('');
                            setShowNewSecret(false);
                          }}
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
                            onClick={() => {
                              setSecretMode('clear');
                              setNewSecret('');
                              setShowNewSecret(false);
                            }}
                          >
                            清除
                          </Button>
                        )}
                    </div>
                  </div>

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
                            onChange={(e) => setNewSecret(e.target.value)}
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
          )}

          {/* 区块 3：动态订阅事件 */}
          <SettingSection
            title="订阅事件"
            description={
              loadingMeta
                ? '正在加载当前已启用模块与扩展的事件目录...'
                : `已选择 ${selectedRegisteredCount} / ${totalRegisteredCount} 个事件（按当前已启用模块与扩展动态聚合）`
            }
          >
            <SettingItem layout="vertical">
              {loadingMeta ? (
                <div className="py-6 flex items-center justify-center text-sm text-muted-foreground gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  加载事件目录中...
                </div>
              ) : eventGroups.length === 0 ? (
                <p className="text-sm text-muted-foreground py-4">暂无可订阅的 Webhook 事件</p>
              ) : (
                <div className="space-y-4">
                  {staleEvents.length > 0 && (
                    <Alert>
                      <AlertTriangle className="h-4 w-4" />
                      <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs">
                          检测到 {staleEvents.length} 个已订阅事件当前未注册（对应扩展可能已停用或事件已移除）：
                          <code className="ml-1 font-mono">{staleEvents.join(', ')}</code>
                        </span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 text-xs"
                          onClick={handleRemoveStaleEvents}
                        >
                          移除失效事件
                        </Button>
                      </AlertDescription>
                    </Alert>
                  )}

                  {eventGroups.map((group) => {
                    const groupEvents = group.events || [];
                    const selectedInGroup = groupEvents.filter((item) =>
                      events.includes(item.event)
                    ).length;
                    const allSelected =
                      groupEvents.length > 0 && selectedInGroup === groupEvents.length;

                    return (
                      <div
                        key={group.key}
                        className="rounded-lg border border-border/70 bg-muted/20 p-3.5 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium">{group.label}</span>
                            <Badge variant="secondary" className="text-[11px] h-5 px-1.5 tabular-nums">
                              {selectedInGroup}/{groupEvents.length}
                            </Badge>
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-xs text-muted-foreground"
                            onClick={() => toggleGroupEvents(groupEvents)}
                          >
                            {allSelected ? '取消全选' : '全选本组'}
                          </Button>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                          {groupEvents.map((item) => {
                            const checked = events.includes(item.event);
                            return (
                              <label
                                key={item.event}
                                htmlFor={`webhook-event-${item.event}`}
                                className={cn(
                                  'flex items-start gap-2.5 rounded-md border p-2.5 cursor-pointer transition-colors',
                                  checked
                                    ? 'border-primary/40 bg-primary/5'
                                    : 'border-border/60 bg-background hover:bg-muted/40'
                                )}
                              >
                                <Checkbox
                                  id={`webhook-event-${item.event}`}
                                  checked={checked}
                                  onCheckedChange={() => toggleEvent(item.event)}
                                  className="mt-0.5"
                                />
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-sm font-medium leading-none">
                                      {item.label}
                                    </span>
                                    <code className="text-[11px] font-mono text-muted-foreground bg-muted px-1 py-0.5 rounded">
                                      {item.event}
                                    </code>
                                  </div>
                                  {item.description && (
                                    <p className="text-xs text-muted-foreground leading-snug">
                                      {item.description}
                                    </p>
                                  )}
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SettingItem>
          </SettingSection>

          {/* 区块 4：投递与重试策略 */}
          <SettingSection
            title="投递与重试策略"
            description="仅对网络异常、超时及 HTTP 408 / 429 / 5xx 执行指数退避重试（单次间隔封顶 30 秒）；常规 4xx 客户端错误立即终止重试。"
          >
            <SettingItem
              title="失败重试次数"
              description="范围 0 ~ 10 次，设为 0 表示仅首次发送、不重试"
            >
              <Input
                id="webhook-retry-count"
                type="number"
                min={0}
                max={10}
                step={1}
                value={retryCount}
                onChange={(e) => setRetryCount(e.target.value)}
                className="w-28 text-right tabular-nums"
              />
            </SettingItem>

            <SettingItem
              title="请求超时时间（毫秒）"
              description="单次 HTTP 请求等待上限，范围 1000 ~ 30000 毫秒"
            >
              <Input
                id="webhook-timeout"
                type="number"
                min={1000}
                max={30000}
                step={500}
                value={timeout}
                onChange={(e) => setTimeoutVal(e.target.value)}
                className="w-32 text-right tabular-nums"
              />
            </SettingItem>
          </SettingSection>

          {/* 操作栏 */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="text-xs text-muted-foreground">
              {isDirty ? (
                <span className="text-amber-600 dark:text-amber-400 font-medium">
                  存在未保存的修改
                </span>
              ) : (
                <span>当前配置已与服务端同步</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isDirty && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => syncDraftFromSaved({ clearTestResult: true })}
                  disabled={saving || testing}
                >
                  <RotateCcw className="mr-1.5 h-4 w-4" />
                  重置修改
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                onClick={handleTest}
                disabled={testing || saving || !canTestNow}
              >
                {testing ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <Send className="mr-1.5 h-4 w-4" />
                )}
                测试连接
              </Button>
              <Button
                type="button"
                onClick={handleSave}
                disabled={saving || testing || !isDirty}
              >
                {saving ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <Save className="mr-1.5 h-4 w-4" />
                )}
                保存配置
              </Button>
            </div>
          </div>

          {/* 测试连接诊断结果卡片 */}
          {testResult && (
            <div
              className={cn(
                'rounded-xl border p-4 space-y-2.5 text-sm',
                testResult.success
                  ? 'border-emerald-500/30 bg-emerald-500/5'
                  : 'border-destructive/40 bg-destructive/5'
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {testResult.success ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                  ) : (
                    <XCircle className="h-4 w-4 text-destructive shrink-0" />
                  )}
                  <span className="font-medium">
                    {testResult.success ? '测试投递成功' : '测试投递失败'}
                  </span>
                  <Badge variant="outline" className="text-xs font-normal">
                    {currentChannelMeta.label}
                  </Badge>
                  <Badge
                    variant={testResult.success ? 'outline' : 'destructive'}
                    className="font-mono text-xs tabular-nums"
                  >
                    {testResult.statusCode ? `HTTP ${testResult.statusCode}` : '未收到 HTTP 响应'}
                  </Badge>
                  {testResult.durationMs !== null && (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      耗时 {testResult.durationMs}ms
                    </span>
                  )}
                </div>

                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 shrink-0"
                  onClick={() => setTestResult(null)}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>

              {testResult.error && (
                <p className="text-xs text-destructive">{testResult.error}</p>
              )}

              {testResult.deliveryId && (
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span>Delivery ID:</span>
                  <code className="font-mono text-foreground">{testResult.deliveryId}</code>
                  <CopyButton
                    value={testResult.deliveryId}
                    size="icon"
                    className="h-5 w-5"
                    iconSize="h-3 w-3"
                  />
                </div>
              )}

              {testResult.responseSnippet && (
                <div className="space-y-1">
                  <div className="text-xs text-muted-foreground">目标响应片段：</div>
                  <pre className="p-2.5 rounded-md bg-background border border-border/60 font-mono text-xs whitespace-pre-wrap break-all max-h-36 overflow-auto">
                    {testResult.responseSnippet}
                  </pre>
                </div>
              )}
            </div>
          )}

          {/* 区块 5：仅标准通用渠道展示可折叠的协议与验签参考文档 */}
          {channel === 'generic' && (
            <div className="bg-card border border-border rounded-xl overflow-hidden">
              <button
                type="button"
                onClick={() => setDocsOpen((v) => !v)}
                className="w-full px-4 py-3.5 sm:px-5 flex items-center justify-between text-left hover:bg-muted/30 transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className="h-4 w-4 text-primary shrink-0" />
                  <div>
                    <div className="text-sm font-semibold">请求协议与验签接入参考</div>
                    <div className="text-xs text-muted-foreground">
                      查看标准请求头、Payload 结构与 Node.js 防重放验签示例代码
                    </div>
                  </div>
                </div>
                {docsOpen ? (
                  <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
                )}
              </button>

              {docsOpen && (
                <div className="border-t border-border px-4 py-4 sm:px-5 space-y-4 text-xs">
                  <div className="space-y-2">
                    <div className="font-semibold text-sm">标准请求头</div>
                    <div className="rounded-lg border border-border/70 divide-y divide-border/60 overflow-hidden">
                      {[
                        ['X-Webhook-Event', '事件名（如 topic.created，测试为 webhook.test）'],
                        ['X-Webhook-Delivery', '单次事件唯一 UUID v4，重试保持不变，用于幂等去重'],
                        ['X-Webhook-Attempt', '投递序号（首次为 1，每次重试递增）'],
                        ['X-Webhook-Timestamp', '本次发包的 Unix 秒级时间戳，用于防重放时间窗校验'],
                        ['X-Webhook-Signature', '配置密钥时附带：sha256=HMAC_SHA256(secret, "${timestamp}.${rawBody}")'],
                      ].map(([header, desc]) => (
                        <div
                          key={header}
                          className="px-3 py-2 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4"
                        >
                          <code className="font-mono font-medium text-foreground sm:w-44 shrink-0">
                            {header}
                          </code>
                          <span className="text-muted-foreground">{desc}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm">请求体（JSON Payload）示例</span>
                      <CopyButton
                        value={SAMPLE_PAYLOAD_JSON}
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                      >
                        {({ copied }) => (copied ? '已复制' : '复制示例')}
                      </CopyButton>
                    </div>
                    <pre className="p-3 rounded-lg bg-muted/40 border border-border/60 font-mono text-[11px] overflow-x-auto leading-relaxed">
                      {SAMPLE_PAYLOAD_JSON}
                    </pre>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm flex items-center gap-1.5">
                        <Code2 className="h-3.5 w-3.5" />
                        Node.js 验签与防重放示例
                      </span>
                      <CopyButton
                        value={VERIFY_SAMPLE_CODE}
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                      >
                        {({ copied }) => (copied ? '已复制' : '复制代码')}
                      </CopyButton>
                    </div>
                    <pre className="p-3 rounded-lg bg-muted/40 border border-border/60 font-mono text-[11px] overflow-x-auto leading-relaxed">
                      {VERIFY_SAMPLE_CODE}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          )}
        </TabsContent>

        <TabsContent value="logs" className="mt-4">
          <WebhookLogsPanel active={activeTab === 'logs'} channelLabelMap={channelLabelMap} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
