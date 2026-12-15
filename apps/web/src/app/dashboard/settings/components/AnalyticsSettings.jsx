'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Info,
  Loader2,
  RotateCcw,
  Save,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { AnalyticsProvidersEditor } from '@/components/common/AnalyticsProvidersEditor';
import { SettingItem, SettingSection } from '@/components/common/SettingLayout';
import { useSettings } from '@/contexts/SettingsContext';
import { normalizeAnalyticsConfig } from '@/lib/analytics/config';
import { cn } from '@/lib/utils';

const MAX_CUSTOM_SCRIPT_LENGTH = 16384;

export function AnalyticsSettings() {
  const { settings, updateSetting, refreshSettings } = useSettings();

  const savedConfig = useMemo(
    () => normalizeAnalyticsConfig(settings?.site_analytics_config?.value),
    [settings?.site_analytics_config?.value]
  );
  const savedProvidersJson = useMemo(
    () => JSON.stringify(savedConfig.providers),
    [savedConfig.providers]
  );
  const savedScripts =
    typeof settings?.site_analytics_scripts?.value === 'string'
      ? settings.site_analytics_scripts.value
      : '';

  // 纯开关支持即切即存（本地乐观态），与多字段表单草稿完全隔离
  const [globalEnabled, setGlobalEnabled] = useState(savedConfig.enabled);
  const [customEnabled, setCustomEnabled] = useState(savedConfig.customScriptsEnabled);
  const [savingToggleKey, setSavingToggleKey] = useState(null);

  // 区块 2：主流统计服务表单草稿（显式保存）
  const [providers, setProviders] = useState(savedConfig.providers);
  const [savingProviders, setSavingProviders] = useState(false);

  // 区块 3：高级自定义脚本代码草稿（显式保存）
  const [customScripts, setCustomScripts] = useState(savedScripts);
  const [savingScripts, setSavingScripts] = useState(false);

  // 兜底：若从非管理页软跳转进入且初始上下文缺少统计配置，静默拉取一次
  useEffect(() => {
    if (!settings?.site_analytics_config || !settings?.site_analytics_scripts) {
      refreshSettings({ silent: true });
    }
  }, [settings?.site_analytics_config, settings?.site_analytics_scripts, refreshSettings]);

  // 按粒度独立同步远端状态，切换开关绝不覆盖未保存草稿
  useEffect(() => {
    setGlobalEnabled(savedConfig.enabled);
  }, [savedConfig.enabled]);

  useEffect(() => {
    setCustomEnabled(savedConfig.customScriptsEnabled);
  }, [savedConfig.customScriptsEnabled]);

  useEffect(() => {
    setProviders(JSON.parse(savedProvidersJson));
  }, [savedProvidersJson]);

  useEffect(() => {
    setCustomScripts(savedScripts);
  }, [savedScripts]);

  const isProvidersDirty = useMemo(
    () => JSON.stringify(providers) !== savedProvidersJson,
    [providers, savedProvidersJson]
  );

  const isScriptsDirty = customScripts.trim() !== savedScripts.trim();

  const activeProviderCount = useMemo(
    () => Object.values(providers).filter((p) => p?.enabled).length,
    [providers]
  );

  // 纯开关项：拨动即刻保存（基于服务端最新 savedConfig 局部更新，失败自动回滚）
  const handleToggleImmediate = async (field, nextVal, setter, successText) => {
    const prevVal = savedConfig[field];
    setter(nextVal);
    setSavingToggleKey(field);
    try {
      const payload = {
        ...savedConfig,
        [field]: nextVal,
      };
      const result = await updateSetting('site_analytics_config', payload);
      if (result.success) {
        toast.success(successText);
      } else {
        setter(prevVal);
        toast.error(result.error || '保存配置失败');
      }
    } catch (error) {
      console.error(`Failed to toggle ${field}:`, error);
      setter(prevVal);
      toast.error(error?.message || '保存配置失败');
    } finally {
      setSavingToggleKey(null);
    }
  };

  // 保存区块 2（主流统计服务渠道）
  const handleSaveProviders = async () => {
    setSavingProviders(true);
    try {
      const payload = {
        ...savedConfig,
        providers,
      };
      const result = await updateSetting('site_analytics_config', payload);
      if (result.success) {
        toast.success('统计渠道配置已保存，刷新前台页面生效');
      } else {
        toast.error(result.error || '保存统计渠道配置失败');
      }
    } catch (error) {
      console.error('Failed to save analytics providers:', error);
      toast.error(error?.message || '保存统计渠道配置失败');
    } finally {
      setSavingProviders(false);
    }
  };

  // 保存区块 3（高级自定义脚本代码）
  const handleSaveCustomScripts = async () => {
    const trimmed = customScripts.trim();
    if (trimmed.length > MAX_CUSTOM_SCRIPT_LENGTH) {
      toast.error(`自定义脚本长度不能超过 ${MAX_CUSTOM_SCRIPT_LENGTH} 字符`);
      return;
    }

    setSavingScripts(true);
    try {
      const result = await updateSetting('site_analytics_scripts', trimmed);
      if (result.success) {
        toast.success('自定义脚本已保存，刷新前台页面生效');
      } else {
        toast.error(result.error || '保存自定义脚本失败');
      }
    } catch (error) {
      console.error('Failed to save custom analytics scripts:', error);
      toast.error(error?.message || '保存自定义脚本失败');
    } finally {
      setSavingScripts(false);
    }
  };

  const isAnyConfigBusy = Boolean(savingToggleKey) || savingProviders;

  return (
    <div className="space-y-6">
      <Alert>
        <Info className="h-4 w-4" />
        <AlertDescription className="text-xs">
          <p>
            站点统计采用 <strong>Next.js 延迟加载（afterInteractive）</strong>，不阻塞首屏渲染并自动追踪前端路由切换。
            为保障数据纯净与系统安全，<strong>管理后台（/dashboard/*）</strong>始终强制排除；
            所有配置变更会自动记入操作日志，保存后刷新前台页面生效。
          </p>
        </AlertDescription>
      </Alert>

      {/* 区块 1：全局总控（开关即时保存） */}
      <SettingSection
        title="全局控制"
        description="一键启停全站统计能力（开关切换后自动保存）"
      >
        <SettingItem
          title="启用站点统计"
          description="关闭后立即停用所有结构化统计渠道与高级自定义脚本，已填写配置不会丢失"
        >
          <Switch
            id="analytics-enabled"
            checked={globalEnabled}
            onCheckedChange={(checked) =>
              handleToggleImmediate(
                'enabled',
                checked,
                setGlobalEnabled,
                checked ? '已启用站点统计，刷新前台页面生效' : '已停用站点统计，刷新前台页面生效'
              )
            }
            disabled={isAnyConfigBusy}
          />
        </SettingItem>
      </SettingSection>

      {/* 区块 2：轨道 A — 主流统计服务（结构化配置，本区块独立显式保存） */}
      <SettingSection
        title="主流统计服务（推荐）"
        description={`填入平台 ID 即可安全接入，零任意脚本注入风险（当前已开启 ${activeProviderCount} 项）`}
      >
        <AnalyticsProvidersEditor
          idPrefix="site-analytics"
          providers={providers}
          onChange={setProviders}
          globalEnabled={globalEnabled}
          disabled={savingProviders}
        />

        {/* 本区块专属显式保存栏 */}
        <div className="px-4 py-3 sm:px-5 bg-muted/30 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 text-primary shrink-0" />
            <span>
              {isProvidersDirty
                ? '渠道配置有未保存更改，点击右侧按钮生效'
                : '渠道配置已与服务端同步'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {isProvidersDirty && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setProviders(JSON.parse(savedProvidersJson))}
                disabled={savingProviders}
              >
                <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                撤销更改
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              onClick={handleSaveProviders}
              disabled={isAnyConfigBusy || !isProvidersDirty}
            >
              {savingProviders ? (
                <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5 mr-1.5" />
              )}
              保存渠道配置
            </Button>
          </div>
        </div>
      </SettingSection>

      {/* 区块 3：轨道 B — 受控高级自定义脚本（开关即存，代码显式保存） */}
      <SettingSection
        title="高级自定义脚本（受控模式）"
        description="仅在需要接入未内置的统计工具或站长验证 <meta> 标签时使用；优先推荐上方结构化配置"
      >
        <SettingItem
          title="启用高级自定义脚本"
          description="切换后自动保存；开启时解析并注入下方受控代码，关闭可临时停用而不删除内容"
        >
          <Switch
            id="analytics-custom-enabled"
            checked={customEnabled}
            onCheckedChange={(checked) =>
              handleToggleImmediate(
                'customScriptsEnabled',
                checked,
                setCustomEnabled,
                checked
                  ? '已启用高级自定义脚本，刷新前台页面生效'
                  : '已停用高级自定义脚本，刷新前台页面生效'
              )
            }
            disabled={isAnyConfigBusy || !globalEnabled}
          />
        </SettingItem>

        <SettingItem
          title="自定义统计 / 站长验证代码"
          description="仅允许合法闭合的 <script>、<meta>、<link> 与 <noscript> 标签；纯 JS 代码请自行用 <script>...</script> 包裹"
          layout="vertical"
        >
          <div className="space-y-3 w-full">
            <Alert variant="default" className="border-amber-500/40 bg-amber-500/5">
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <AlertDescription className="text-xs text-muted-foreground">
                <p>
                  安全约束：保存时将自动校验标签闭合性与协议安全性（禁止 <code>javascript:</code> 等危险协议、
                  <code>http-equiv</code> 跳转指令及普通页面 HTML）；
                  <code>&lt;meta&gt;</code> / <code>&lt;link&gt;</code> 将安全输出至页面 <code>&lt;head&gt;</code>，
                  <code>&lt;script&gt;</code> 将通过 <code>next/script</code> 延迟加载，不会在管理后台执行。
                </p>
              </AlertDescription>
            </Alert>

            <Textarea
              id="site_analytics_scripts"
              value={customScripts}
              onChange={(e) => setCustomScripts(e.target.value)}
              disabled={savingScripts}
              className="w-full min-h-40 font-mono text-xs resize-y"
              placeholder={'<!-- 站长验证示例 -->\n<meta name="google-site-verification" content="..." />\n\n<!-- 自定义统计脚本示例 -->\n<script defer src="https://analytics.example.com/script.js"></script>'}
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span
                className={cn(
                  'text-xs',
                  customScripts.trim().length > MAX_CUSTOM_SCRIPT_LENGTH
                    ? 'text-destructive font-medium'
                    : 'text-muted-foreground'
                )}
              >
                {customScripts.trim().length} / {MAX_CUSTOM_SCRIPT_LENGTH} 字符
                {isScriptsDirty ? ' · 未保存' : ''}
              </span>

              <div className="flex items-center gap-2">
                {isScriptsDirty && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setCustomScripts(savedScripts)}
                    disabled={savingScripts}
                  >
                    <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                    撤销更改
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  onClick={handleSaveCustomScripts}
                  disabled={savingScripts || !isScriptsDirty}
                >
                  {savingScripts ? (
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5 mr-1.5" />
                  )}
                  保存自定义脚本
                </Button>
              </div>
            </div>
          </div>
        </SettingItem>
      </SettingSection>
    </div>
  );
}
