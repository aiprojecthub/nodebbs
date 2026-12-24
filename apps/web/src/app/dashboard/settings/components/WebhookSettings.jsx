'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, RotateCcw, Save, Send } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { SettingItem, SettingSection } from '@/components/common/SettingLayout';
import { WebhookLogsPanel } from '@/app/dashboard/settings/components/WebhookLogsPanel';
import { WebhookEventPicker } from '@/app/dashboard/settings/components/webhook/WebhookEventPicker';
import { WebhookProtocolDocs } from '@/app/dashboard/settings/components/webhook/WebhookProtocolDocs';
import { WebhookSecretSection } from '@/app/dashboard/settings/components/webhook/WebhookSecretSection';
import { WebhookTestResultCard } from '@/app/dashboard/settings/components/webhook/WebhookTestResultCard';
import {
  FALLBACK_CHANNEL_META,
  cleanChannelConfig,
  generateRandomSecret,
  isValidHttpUrlPrefix,
  normalizeEffectiveUrl,
  normalizeSavedWebhookConfig,
} from '@/app/dashboard/settings/components/webhook/webhookHelpers';
import { useSettings } from '@/contexts/SettingsContext';
import { webhookConfigApi } from '@/lib/api';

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

  const savedConfigRef = useRef(savedConfig);
  savedConfigRef.current = savedConfig;

  // 动态事件目录与渠道目录
  const [channels, setChannels] = useState([FALLBACK_CHANNEL_META]);
  const [eventGroups, setEventGroups] = useState([]);
  const [registeredEventSet, setRegisteredEventSet] = useState(null);
  const [loadingMeta, setLoadingMeta] = useState(true);

  // 操作与诊断状态
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);

  // 若从非管理页跳转进入且初始上下文缺少 webhook_config，静默刷新一次
  useEffect(() => {
    if (!settings?.webhook_config) {
      refreshSettings({ silent: true });
    }
  }, [settings?.webhook_config, refreshSettings]);

  // 统一同步/重置草稿状态（基于稳定序列化键触发，避免无关 refreshSettings 冲掉未保存修改）
  const syncDraftFromSaved = useCallback(({ clearTestResult = false } = {}) => {
    const latest = savedConfigRef.current;
    setChannel(latest.channel);
    setChannelConfig(latest.channelConfig);
    setEnabled(latest.enabled);
    setUrl(latest.url);
    setEvents(latest.events);
    setRetryCount(String(latest.retryCount));
    setTimeoutVal(String(latest.timeout));
    setSecretMode('keep');
    setNewSecret('');
    if (clearTestResult) setTestResult(null);
  }, []);

  useEffect(() => {
    syncDraftFromSaved();
  }, [
    syncDraftFromSaved,
    savedConfig.channel,
    savedConfig.enabled,
    savedConfig.url,
    savedConfig.retryCount,
    savedConfig.timeout,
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

  const isUrlChangedFromSaved = useMemo(() => {
    if (!isSameChannelAsSaved) return false;
    return (
      normalizeEffectiveUrl(url, currentChannelMeta) !==
      normalizeEffectiveUrl(savedConfig.url, currentChannelMeta)
    );
  }, [isSameChannelAsSaved, url, savedConfig.url, currentChannelMeta]);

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

  const getChannelInputError = useCallback(
    (requireActiveFields) => {
      const trimmedUrl = url.trim();
      if (trimmedUrl && !isValidHttpUrlPrefix(trimmedUrl)) {
        return 'Webhook URL 必须以 http:// 或 https:// 开头且格式合法';
      }
      if (
        currentChannelMeta.secretMode !== 'none' &&
        secretMode === 'replace' &&
        newSecret.trim() === '' &&
        (requireActiveFields || hasReusableSavedSecret)
      ) {
        return currentChannelMeta.secretMode === 'required'
          ? `请先填写 ${currentChannelMeta.secretLabel}`
          : `请填写新的 ${currentChannelMeta.secretLabel}，或点击「取消修改」/「清除」`;
      }
      if (!requireActiveFields) return null;

      if (currentChannelMeta.urlRequired && !trimmedUrl) {
        return `请先填写 ${currentChannelMeta.urlLabel}`;
      }
      if (currentChannelMeta.secretMode === 'required') {
        const hasNewSecret = secretMode === 'replace' && newSecret.trim() !== '';
        const canUseSaved =
          secretMode === 'keep' && hasReusableSavedSecret && !isUrlChangedFromSaved;
        if (!hasNewSecret && !canUseSaved) {
          return secretMode === 'keep' && hasReusableSavedSecret && isUrlChangedFromSaved
            ? '修改推送地址后请重新填写密钥，不可复用原地址已保存密钥'
            : `请先填写 ${currentChannelMeta.secretLabel}`;
        }
      }
      for (const field of currentChannelMeta.extraFields || []) {
        if (field.required && !cleanedChannelConfig[field.key]) {
          return `请先填写 ${field.label}`;
        }
      }
      return null;
    },
    [
      url,
      currentChannelMeta,
      secretMode,
      newSecret,
      hasReusableSavedSecret,
      isUrlChangedFromSaved,
      cleanedChannelConfig,
    ]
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
    } else {
      setUrl('');
      setChannelConfig({});
      setSecretMode(nextMeta.secretMode === 'required' ? 'replace' : 'keep');
      setNewSecret('');
    }
  };

  const handleSecretModeChange = (nextMode) => {
    setSecretMode(nextMode);
    setNewSecret('');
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
      const shouldUseSavedSecret =
        secretMode === 'keep' && isSameChannelAsSaved && !isUrlChangedFromSaved;

      const res = await webhookConfigApi.testWebhook({
        channel,
        channelConfig: cleanedChannelConfig,
        url: url.trim(),
        secret: secretMode === 'replace' ? newSecret.trim() : undefined,
        useSavedSecret: shouldUseSavedSecret,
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

    if (
      currentChannelMeta.secretMode !== 'none' &&
      secretMode === 'keep' &&
      hasReusableSavedSecret &&
      isUrlChangedFromSaved
    ) {
      toast.error('修改推送地址后请重新填写密钥，或点击「清除」清空已保存密钥');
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

          {/* 区块 2：凭据 / 签名密钥管理 */}
          <WebhookSecretSection
            channel={channel}
            currentChannelMeta={currentChannelMeta}
            savedConfig={savedConfig}
            isUrlChangedFromSaved={isUrlChangedFromSaved}
            secretMode={secretMode}
            newSecret={newSecret}
            onSecretModeChange={handleSecretModeChange}
            onNewSecretChange={setNewSecret}
            onGenerateSecret={handleGenerateSecret}
          />

          {/* 区块 3：动态订阅事件 */}
          <WebhookEventPicker
            loadingMeta={loadingMeta}
            eventGroups={eventGroups}
            registeredEventSet={registeredEventSet}
            events={events}
            onToggleEvent={toggleEvent}
            onToggleGroupEvents={toggleGroupEvents}
            onRemoveStaleEvents={handleRemoveStaleEvents}
          />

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
          <WebhookTestResultCard
            testResult={testResult}
            channelLabel={currentChannelMeta.label}
            onClose={() => setTestResult(null)}
          />

          {/* 区块 5：仅标准通用渠道展示可折叠的协议与验签参考文档 */}
          {channel === 'generic' && <WebhookProtocolDocs />}
        </TabsContent>

        <TabsContent value="logs" className="mt-4">
          <WebhookLogsPanel active={activeTab === 'logs'} channelLabelMap={channelLabelMap} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
