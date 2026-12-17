'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Eraser,
  Info,
  Loader2,
  RotateCcw,
  Save,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { confirm } from '@/components/common/ConfirmPopover';
import { SettingItem, SettingSection } from '@/components/common/SettingLayout';
import { useSettings } from '@/contexts/SettingsContext';
import { settingsApi } from '@/lib/api';
import {
  AUTH_MULTIPLIER_MAX,
  AUTH_MULTIPLIER_MIN,
  CONFIGURABLE_TIERS,
  MAX_WHITELIST_ENTRIES,
  RATE_LIMIT_PRESETS,
  TIER_META,
  detectPresetName,
  formatWhitelistText,
  normalizeRateLimitConfig,
  parseWhitelistText,
} from '@/lib/rate-limit/config';
import { cn } from '@/lib/utils';

const PRESET_LIST = [
  RATE_LIMIT_PRESETS.relaxed,
  RATE_LIMIT_PRESETS.standard,
  RATE_LIMIT_PRESETS.strict,
];

function cloneTiers(tiers) {
  return CONFIGURABLE_TIERS.reduce((acc, tier) => {
    acc[tier] = {
      windowSec: String(tiers[tier].windowSec),
      max: String(tiers[tier].max),
    };
    return acc;
  }, {});
}

export function RateLimitSettings() {
  const { settings, updateSetting, refreshSettings } = useSettings();
  const hasAttemptedRefreshRef = useRef(false);
  const [refreshingRemote, setRefreshingRemote] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);

  const hasRemoteConfig = Boolean(settings?.rate_limit_config);

  const savedConfig = useMemo(
    () => normalizeRateLimitConfig(settings?.rate_limit_config?.value),
    [settings?.rate_limit_config?.value]
  );
  const savedTiersJson = useMemo(
    () => JSON.stringify(savedConfig.tiers),
    [savedConfig.tiers]
  );
  const savedWhitelistText = useMemo(
    () => formatWhitelistText(savedConfig.whitelistIps),
    [savedConfig.whitelistIps]
  );

  // 区块 1：开关（即切即存 + 乐观更新）
  const [enabled, setEnabled] = useState(savedConfig.enabled);
  const [enforceAuthGuard, setEnforceAuthGuard] = useState(savedConfig.enforceAuthGuard);
  const [savingToggleKey, setSavingToggleKey] = useState(null);

  // 区块 2：分级策略与倍率草稿（显式保存）
  const [tiersDraft, setTiersDraft] = useState(() => cloneTiers(savedConfig.tiers));
  const [multiplierDraft, setMultiplierDraft] = useState(String(savedConfig.authMultiplier));
  const [savingPolicy, setSavingPolicy] = useState(false);

  // 区块 3：IP / CIDR 白名单草稿（显式保存）
  const [whitelistDraft, setWhitelistDraft] = useState(savedWhitelistText);
  const [savingWhitelist, setSavingWhitelist] = useState(false);

  // 区块 4：应急解封
  const [resetScope, setResetScope] = useState('ip');
  const [resetTier, setResetTier] = useState('all');
  const [resetTarget, setResetTarget] = useState('');
  const [resetting, setResetting] = useState(false);

  // 若软跳转进入且初始上下文尚未包含 rate_limit_config，至多静默拉取一次（防失败死循环）；
  // 在远端配置就绪前禁止任何保存操作，避免以本地默认值覆写生产配置。
  const triggerRemoteRefresh = async () => {
    setRefreshingRemote(true);
    setRefreshFailed(false);
    try {
      const data = await refreshSettings({ silent: true });
      if (!data?.rate_limit_config) {
        setRefreshFailed(true);
      }
    } catch {
      setRefreshFailed(true);
    } finally {
      setRefreshingRemote(false);
    }
  };

  useEffect(() => {
    if (!hasRemoteConfig && !hasAttemptedRefreshRef.current) {
      hasAttemptedRefreshRef.current = true;
      triggerRemoteRefresh();
    }
  }, [hasRemoteConfig]);

  // 三个配置区块共用同一个 JSON 配置键 rate_limit_config，统一加写锁防止并发保存丢更新
  const isAnyConfigSaving =
    savingToggleKey !== null || savingPolicy || savingWhitelist;
  const isConfigLocked = !hasRemoteConfig || isAnyConfigSaving;

  // 按区块独立同步远端状态，切换开关不覆盖未保存草稿
  useEffect(() => {
    setEnabled(savedConfig.enabled);
  }, [savedConfig.enabled]);

  useEffect(() => {
    setEnforceAuthGuard(savedConfig.enforceAuthGuard);
  }, [savedConfig.enforceAuthGuard]);

  useEffect(() => {
    setTiersDraft(cloneTiers(JSON.parse(savedTiersJson)));
    setMultiplierDraft(String(savedConfig.authMultiplier));
  }, [savedTiersJson, savedConfig.authMultiplier]);

  useEffect(() => {
    setWhitelistDraft(savedWhitelistText);
  }, [savedWhitelistText]);

  const trimmedMultiplier = multiplierDraft.trim();
  const parsedMultiplier = trimmedMultiplier === '' ? NaN : Number(trimmedMultiplier);
  const effectiveMultiplier =
    Number.isFinite(parsedMultiplier) &&
    parsedMultiplier >= AUTH_MULTIPLIER_MIN &&
    parsedMultiplier <= AUTH_MULTIPLIER_MAX
      ? parsedMultiplier
      : savedConfig.authMultiplier;

  const activePreset = useMemo(() => {
    const numericTiers = CONFIGURABLE_TIERS.reduce((acc, tier) => {
      acc[tier] = {
        windowSec: Number(tiersDraft[tier]?.windowSec),
        max: Number(tiersDraft[tier]?.max),
      };
      return acc;
    }, {});
    return detectPresetName(parsedMultiplier, numericTiers);
  }, [parsedMultiplier, tiersDraft]);

  const isPolicyDirty = useMemo(() => {
    if (Number(multiplierDraft) !== savedConfig.authMultiplier) return true;
    return CONFIGURABLE_TIERS.some(
      (tier) =>
        Number(tiersDraft[tier]?.windowSec) !== savedConfig.tiers[tier].windowSec ||
        Number(tiersDraft[tier]?.max) !== savedConfig.tiers[tier].max
    );
  }, [multiplierDraft, tiersDraft, savedConfig]);

  const parsedWhitelistEntries = useMemo(
    () => parseWhitelistText(whitelistDraft),
    [whitelistDraft]
  );

  const isWhitelistDirty = useMemo(() => {
    return JSON.stringify(parsedWhitelistEntries) !== JSON.stringify(savedConfig.whitelistIps);
  }, [parsedWhitelistEntries, savedConfig.whitelistIps]);

  // 统一局部保存辅助方法，复用更新与错误提示逻辑，并返回服务端归一化后的值供草稿回写
  const saveConfigPatch = async (patch, successText, fallbackError) => {
    if (!hasRemoteConfig) {
      toast.error('远端限速配置尚未加载完成，请稍后重试');
      return { ok: false, value: null };
    }
    try {
      const result = await updateSetting('rate_limit_config', {
        ...savedConfig,
        ...patch,
      });
      if (result.success) {
        toast.success(successText);
        return { ok: true, value: result.value };
      }
      toast.error(result.error || fallbackError);
      return { ok: false, value: null };
    } catch (error) {
      toast.error(error?.message || fallbackError);
      return { ok: false, value: null };
    }
  };

  // 开关即切即存
  const handleToggleImmediate = async (field, nextVal, setter, successText) => {
    if (isConfigLocked) return;
    const prevVal = savedConfig[field];
    setter(nextVal);
    setSavingToggleKey(field);
    try {
      const { ok } = await saveConfigPatch({ [field]: nextVal }, successText, '保存配置失败');
      if (!ok) {
        setter(prevVal);
      }
    } finally {
      setSavingToggleKey(null);
    }
  };

  // 套用预设档位到草稿
  const applyPresetToDraft = (presetKey) => {
    const preset = RATE_LIMIT_PRESETS[presetKey];
    if (!preset) return;
    setTiersDraft(cloneTiers(preset.tiers));
    setMultiplierDraft(String(preset.authMultiplier));
  };

  // 更新某个分级的输入草稿
  const handleTierFieldChange = (tier, field, value) => {
    setTiersDraft((prev) => ({
      ...prev,
      [tier]: {
        ...prev[tier],
        [field]: value,
      },
    }));
  };

  // 校验并保存分级策略
  const handleSavePolicy = async () => {
    const mult = Number(multiplierDraft);
    if (!Number.isFinite(mult) || mult < AUTH_MULTIPLIER_MIN || mult > AUTH_MULTIPLIER_MAX) {
      toast.error(`已登录用户限速倍数需在 ${AUTH_MULTIPLIER_MIN} 到 ${AUTH_MULTIPLIER_MAX} 之间`);
      return;
    }

    const nextTiers = {};
    for (const tier of CONFIGURABLE_TIERS) {
      const meta = TIER_META[tier];
      const windowSec = Number(tiersDraft[tier]?.windowSec);
      const max = Number(tiersDraft[tier]?.max);

      if (
        !Number.isInteger(windowSec) ||
        windowSec < meta.bounds.minWindowSec ||
        windowSec > meta.bounds.maxWindowSec
      ) {
        toast.error(
          `${meta.label}的时间窗口必须为 ${meta.bounds.minWindowSec} ~ ${meta.bounds.maxWindowSec} 之间的整数（秒）`
        );
        return;
      }

      if (!Number.isInteger(max) || max < meta.bounds.minMax || max > meta.bounds.maxMax) {
        toast.error(
          `${meta.label}的最大请求数必须为 ${meta.bounds.minMax} ~ ${meta.bounds.maxMax} 之间的整数`
        );
        return;
      }

      nextTiers[tier] = { windowSec, max };
    }

    setSavingPolicy(true);
    try {
      const { ok, value } = await saveConfigPatch(
        {
          authMultiplier: Math.round(mult * 10) / 10,
          tiers: nextTiers,
          preset: detectPresetName(mult, nextTiers),
        },
        '分级限速策略已保存并同步生效',
        '保存策略失败'
      );
      if (ok && value) {
        // 显式用服务端归一化结果回写草稿（防止如 2.04 四舍五入为 2 与旧值相同时脏状态卡住）
        const normalized = normalizeRateLimitConfig(value);
        setTiersDraft(cloneTiers(normalized.tiers));
        setMultiplierDraft(String(normalized.authMultiplier));
      }
    } finally {
      setSavingPolicy(false);
    }
  };

  // 保存 IP / CIDR 白名单
  const handleSaveWhitelist = async () => {
    if (parsedWhitelistEntries.length > MAX_WHITELIST_ENTRIES) {
      toast.error(`IP 白名单最多支持 ${MAX_WHITELIST_ENTRIES} 条记录`);
      return;
    }

    setSavingWhitelist(true);
    try {
      const { ok, value } = await saveConfigPatch(
        { whitelistIps: parsedWhitelistEntries },
        'IP 白名单已保存并同步生效',
        '保存 IP 白名单失败'
      );
      if (ok && value) {
        // 显式用服务端归一化结果回写草稿（防止如 ::ffff:127.0.0.1 归一化后与旧值相同时脏状态卡住）
        const normalized = normalizeRateLimitConfig(value);
        setWhitelistDraft(formatWhitelistText(normalized.whitelistIps));
      }
    } finally {
      setSavingWhitelist(false);
    }
  };

  // 切换应急解封范围时同步清空目标并避免选择无效组合（user + auth）
  const handleResetScopeChange = (nextScope) => {
    setResetScope(nextScope);
    setResetTarget('');
    if (nextScope === 'user' && resetTier === 'auth') {
      setResetTier('all');
    }
  };

  // 应急重置限速计数
  const handleResetCounters = async (e) => {
    const trimmedTarget = resetTarget.trim();
    if (resetScope === 'ip' && !trimmedTarget) {
      toast.error('请输入要解封的 IP 地址');
      return;
    }
    if (resetScope === 'user' && !/^\d+$/.test(trimmedTarget)) {
      toast.error('请输入有效的数字用户 ID');
      return;
    }

    if (resetScope === 'all') {
      const confirmed = await confirm(e, {
        title: '清空全站限速计数',
        description:
          resetTier === 'all'
            ? '将立即清空 Redis 中所有分级的当前访问计数，所有被限速的 IP 与用户将立即解除限制。'
            : `将立即清空 ${TIER_META[resetTier]?.label || resetTier} 分级下的所有当前限速计数。`,
        confirmText: '确认清空',
        variant: 'destructive',
      });
      if (!confirmed) return;
    }

    setResetting(true);
    try {
      const res = await settingsApi.resetRateLimit({
        scope: resetScope,
        target: resetScope === 'all' ? '' : trimmedTarget,
        tier: resetTier,
      });
      if (res?.storage === 'memory') {
        toast.warning(res.message || '当前未启用 Redis 分布式存储，无法清理计数');
      } else {
        toast.success(res?.message || '限速计数已清理');
        if (resetScope !== 'all') {
          setResetTarget('');
        }
      }
    } catch (error) {
      toast.error(error?.message || '清理限速计数失败');
    } finally {
      setResetting(false);
    }
  };

  if (!hasRemoteConfig) {
    return (
      <div className="rounded-lg border border-border bg-card p-6">
        {refreshFailed && !refreshingRemote ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5 text-sm text-muted-foreground">
              <AlertTriangle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
              <span>未能加载当前访问限速配置，为避免使用默认配置覆盖线上设置，已暂停编辑。</span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={triggerRemoteRefresh}
              className="shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重新加载
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>正在加载访问限速配置…</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 区块 1：总开关与独立守护 */}
      <SettingSection
        title="总控与安全守护"
        description="防止接口被恶意高频调用与暴力撞库（保存后通过 Redis 同步至全部实例生效）"
      >
        <SettingItem
          title="启用分级访问限速"
          description="控制常规读取（read）、常规写入（write）与高成本接口（sensitive）的频率限制"
        >
          <Switch
            id="rate-limit-enabled"
            aria-label="启用分级访问限速"
            checked={enabled}
            disabled={isConfigLocked}
            onCheckedChange={(checked) =>
              handleToggleImmediate(
                'enabled',
                checked,
                setEnabled,
                checked ? '已启用分级访问限速' : '已关闭常规访问限速'
              )
            }
          />
        </SettingItem>

        <SettingItem
          title="认证防爆破独立守护"
          description="即使关闭上方常规访问限速，仍强制对登录、注册、改密、发码/验码与 OAuth 接口实施 auth 级 IP 限流"
        >
          <Switch
            id="rate-limit-auth-guard"
            aria-label="认证防爆破独立守护"
            checked={enforceAuthGuard}
            disabled={isConfigLocked}
            onCheckedChange={(checked) =>
              handleToggleImmediate(
                'enforceAuthGuard',
                checked,
                setEnforceAuthGuard,
                checked ? '已开启认证防爆破独立守护' : '已关闭认证防爆破独立守护'
              )
            }
          />
        </SettingItem>
      </SettingSection>

      {!enabled && !enforceAuthGuard && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>
            常规访问限速与认证防爆破守护均已关闭，当前接口完全无频率保护，建议仅在临时排障时使用。
          </AlertDescription>
        </Alert>
      )}

      {/* 区块 2：预设档位与四级分桶 */}
      <SettingSection
        title="分级限速策略"
        description="系统自动按接口语义分桶，避免 SSR 并发读与轮询被误杀，同时精准拦截写滥用与撞库攻击"
      >
        <SettingItem
          title="场景预设档位"
          description="选择预设可快速填充下方参数，微调后点击保存生效"
          layout="vertical"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {PRESET_LIST.map((preset) => {
              const selected = activePreset === preset.key;
              return (
                <button
                  key={preset.key}
                  type="button"
                  aria-pressed={selected}
                  disabled={isConfigLocked}
                  onClick={() => applyPresetToDraft(preset.key)}
                  className={cn(
                    'flex flex-col items-start rounded-lg border p-3 text-left transition-colors',
                    selected
                      ? 'border-primary bg-primary/5'
                      : 'border-border bg-background hover:bg-muted/50'
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-sm font-semibold">{preset.label}</span>
                    {selected && (
                      <Badge variant="default" className="text-[10px] px-1.5 py-0">
                        当前
                      </Badge>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground leading-snug">
                    {preset.description}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[11px] font-mono tabular-nums text-muted-foreground">
                    <span>读 {preset.tiers.read.max}</span>
                    <span>写 {preset.tiers.write.max}</span>
                    <span>认证 {preset.tiers.auth.max}</span>
                    <span>高成本 {preset.tiers.sensitive.max}</span>
                  </div>
                </button>
              );
            })}
          </div>
          {activePreset === 'custom' && (
            <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                自定义
              </Badge>
              <span>当前阈值已脱离内置预设档位</span>
            </div>
          )}
        </SettingItem>

        <SettingItem
          title="已登录用户限速倍数"
          description="对常规读取、常规写入与高成本接口生效（auth 认证防爆破接口强制按 IP 限流，不受此倍率放大）"
        >
          <div className="flex items-center gap-2">
            <Input
              id="rate-limit-auth-multiplier"
              aria-label="已登录用户限速倍数"
              type="number"
              min={AUTH_MULTIPLIER_MIN}
              max={AUTH_MULTIPLIER_MAX}
              step="0.1"
              value={multiplierDraft}
              onChange={(e) => setMultiplierDraft(e.target.value)}
              disabled={isConfigLocked}
              className="w-24 font-mono tabular-nums"
            />
            <span className="text-xs text-muted-foreground">倍</span>
          </div>
        </SettingItem>

        <SettingItem
          title="分级阈值配置"
          description="修改时间窗口对新产生的限速窗口生效，已存在的 Redis 计数仍按原 TTL 到期"
          layout="vertical"
        >
          <div className="space-y-2.5">
            {CONFIGURABLE_TIERS.map((tierKey) => {
              const meta = TIER_META[tierKey];
              const draft = tiersDraft[tierKey] || { windowSec: '', max: '' };
              const numericMax = Number(draft.max);
              const authUserMax =
                meta.appliesMultiplier && Number.isFinite(numericMax) && numericMax > 0
                  ? Math.max(1, Math.floor(numericMax * effectiveMultiplier))
                  : null;

              const isTierActive =
                tierKey === 'auth' ? enabled || enforceAuthGuard : enabled;

              return (
                <div
                  key={tierKey}
                  className={cn(
                    'rounded-lg border p-3.5 transition-opacity',
                    isTierActive
                      ? 'border-border bg-background'
                      : 'border-border/60 bg-muted/30 opacity-65'
                  )}
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold">{meta.label}</span>
                        <Badge variant="outline" className="font-mono text-[10px] px-1.5 py-0">
                          {tierKey}
                        </Badge>
                        {tierKey === 'auth' && !enabled && enforceAuthGuard && (
                          <Badge variant="secondary" className="text-[10px] px-1.5 py-0 gap-1">
                            <ShieldCheck className="h-3 w-3" />
                            独立守护中
                          </Badge>
                        )}
                        {!isTierActive && (
                          <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                            当前未生效
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground leading-snug">
                        {meta.description}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                        <span>计数维度：{meta.dimension}</span>
                        {authUserMax !== null && (
                          <span className="font-mono tabular-nums">
                            已登录配额：{authUserMax} 次 / {draft.windowSec || '-'} 秒
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-muted-foreground">时间窗口（秒）</span>
                        <Input
                          type="number"
                          min={meta.bounds.minWindowSec}
                          max={meta.bounds.maxWindowSec}
                          step="1"
                          value={draft.windowSec}
                          onChange={(e) =>
                            handleTierFieldChange(tierKey, 'windowSec', e.target.value)
                          }
                          disabled={isConfigLocked}
                          className="w-24 h-8 font-mono tabular-nums"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-muted-foreground">最大请求数</span>
                        <Input
                          type="number"
                          min={meta.bounds.minMax}
                          max={meta.bounds.maxMax}
                          step="1"
                          value={draft.max}
                          onChange={(e) => handleTierFieldChange(tierKey, 'max', e.target.value)}
                          disabled={isConfigLocked}
                          className="w-24 h-8 font-mono tabular-nums"
                        />
                      </label>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between pt-2 border-t border-border/60">
            <p className="text-xs text-muted-foreground flex items-start gap-1.5">
              <Info className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <span>
                健康检查（<code className="font-mono">GET /api/</code>）与原始静态文件（
                <code className="font-mono">/uploads/*</code>）自动豁免（动态图片处理归入{' '}
                <code className="font-mono">read</code> 分级）；可在「角色权限」中授予{' '}
                <code className="font-mono">system.bypass_rate_limit</code> 豁免特定角色的非认证接口限速（默认管理员已具备）。
              </span>
            </p>
            <div className="flex items-center gap-2 shrink-0">
              {isPolicyDirty && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isConfigLocked}
                  onClick={() => {
                    setTiersDraft(cloneTiers(savedConfig.tiers));
                    setMultiplierDraft(String(savedConfig.authMultiplier));
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  撤销
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                disabled={!isPolicyDirty || isConfigLocked}
                onClick={handleSavePolicy}
              >
                {savingPolicy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                保存策略
              </Button>
            </div>
          </div>
        </SettingItem>
      </SettingSection>

      {/* 区块 3：IP / CIDR 白名单 */}
      <SettingSection
        title="IP / CIDR 白名单"
        description="命中白名单的来源将跳过所有访问限速（适用于内部监控、办公网出口、可信回调源等）"
      >
        <SettingItem
          title="白名单列表"
          description={`每行一条记录或英文逗号分隔（最多 ${MAX_WHITELIST_ENTRIES} 条），支持 IPv4、IPv6 与 CIDR 网段（禁止 0.0.0.0/0 等过宽网段）`}
          layout="vertical"
        >
          <Textarea
            aria-label="IP 与 CIDR 白名单列表"
            rows={4}
            placeholder={'203.0.113.10\n198.51.100.0/24\n2001:db8::1'}
            value={whitelistDraft}
            onChange={(e) => setWhitelistDraft(e.target.value)}
            disabled={isConfigLocked}
            className="font-mono text-xs"
          />
          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-xs text-muted-foreground tabular-nums">
              当前共 {parsedWhitelistEntries.length} 条记录
            </span>
            <div className="flex items-center gap-2">
              {isWhitelistDirty && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isConfigLocked}
                  onClick={() => setWhitelistDraft(savedWhitelistText)}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  撤销
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                disabled={!isWhitelistDirty || isConfigLocked}
                onClick={handleSaveWhitelist}
              >
                {savingWhitelist ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                保存白名单
              </Button>
            </div>
          </div>
        </SettingItem>
      </SettingSection>

      {/* 区块 4：应急解封工具 */}
      <SettingSection
        title="应急解封"
        description="当正常用户或出口 IP 误触发 429 时，可立即清理其在 Redis 中的当前限速计数"
      >
        <SettingItem
          title="清理限速计数"
          description="按 IP、用户 ID 或全量清除对应分级的限速窗口（操作将记入审计日志）"
          layout="vertical"
        >
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <Select value={resetScope} onValueChange={handleResetScopeChange} disabled={resetting}>
              <SelectTrigger aria-label="选择清理范围" className="w-full sm:w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ip">按 IP 地址</SelectItem>
                <SelectItem value="user">按用户 ID</SelectItem>
                <SelectItem value="all">全部限速记录</SelectItem>
              </SelectContent>
            </Select>

            <Select value={resetTier} onValueChange={setResetTier} disabled={resetting}>
              <SelectTrigger aria-label="选择限速分级" className="w-full sm:w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部分级</SelectItem>
                {CONFIGURABLE_TIERS.map((tierKey) => {
                  const isDisabled = resetScope === 'user' && tierKey === 'auth';
                  return (
                    <SelectItem key={tierKey} value={tierKey} disabled={isDisabled}>
                      {isDisabled ? `${TIER_META[tierKey].shortLabel} · 仅按 IP` : TIER_META[tierKey].shortLabel}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>

            {resetScope !== 'all' && (
              <Input
                aria-label={resetScope === 'ip' ? '目标 IP 地址' : '目标用户 ID'}
                value={resetTarget}
                onChange={(e) => setResetTarget(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !resetting) {
                    e.preventDefault();
                    handleResetCounters(e);
                  }
                }}
                disabled={resetting}
                placeholder={resetScope === 'ip' ? '例如 203.0.113.10' : '例如 42'}
                className="flex-1 font-mono text-xs"
              />
            )}

            <Button
              type="button"
              variant={resetScope === 'all' ? 'destructive' : 'outline'}
              size="sm"
              disabled={resetting}
              onClick={handleResetCounters}
              className="shrink-0"
            >
              {resetting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Eraser className="h-3.5 w-3.5" />
              )}
              立即清理
            </Button>
          </div>
        </SettingItem>
      </SettingSection>
    </div>
  );
}
