'use client';

import { useState, useEffect } from 'react';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { ShieldCheck } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { SettingSection, SettingItem } from '@/components/common/SettingLayout';
import Link from '@/components/common/Link';
import { moderationApi } from '@/lib/api';
import { toast } from 'sonner';

const MODE_OPTIONS = [
  { value: 'off', label: '关闭' },
  { value: 'risk_only', label: '仅风险触发' },
  { value: 'manual', label: '全量先审' },
];

function resolveTypeMode(config, item) {
  const stored = config?.types?.[item.type];
  if (stored === 'off' || stored === 'risk_only' || stored === 'manual') return stored;
  if (typeof stored === 'boolean') return stored ? 'manual' : 'off';
  return item.defaultMode || 'off';
}

/**
 * 内容审核策略设置。
 * - 未挂载自动预审扩展时，各内容类型呈现简洁的「开关（关闭 / 全量先审）」，避免暴露无效的“仅风险触发”选项；
 * - 挂载自动预审扩展（经 fastify.moderation.registerScreener）后，自动解锁三态模式（关闭 / 仅风险触发 / 全量先审）；
 * - 免审豁免与版主分权统一通过 RBAC（system.bypass_moderation / dashboard.moderation）配置。
 */
export function ContentModerationSettings({ settings, handleInputBlur, saving }) {
  const [config, setConfig] = useState(null);
  const [savingConfig, setSavingConfig] = useState(false);

  useEffect(() => {
    loadConfig();
  }, []);

  const loadConfig = async () => {
    try {
      const data = await moderationApi.getModerationConfig();
      setConfig(data);
    } catch (error) {
      console.error('Failed to load moderation config:', error);
      toast.error('加载审核配置失败');
    }
  };

  const saveConfig = async (next) => {
    const prev = config;
    setConfig({ ...config, ...next });
    setSavingConfig(true);
    try {
      const saved = await moderationApi.setModerationConfig({
        enabled: next.enabled ?? config.enabled,
        types: next.types ?? config.types,
      });
      setConfig((c) => ({ ...c, enabled: saved.enabled, types: saved.types }));
      toast.success('审核策略已保存');
    } catch (error) {
      console.error('Failed to save moderation config:', error);
      toast.error(error.message || '保存配置失败');
      setConfig(prev);
    } finally {
      setSavingConfig(false);
    }
  };

  const toggleMaster = (checked) => saveConfig({ enabled: checked });
  const changeTypeMode = (type, mode) =>
    saveConfig({ types: { ...(config?.types || {}), [type]: mode } });

  const screeners = Array.isArray(config?.screeners) ? config.screeners : [];
  const hasScreeners = screeners.length > 0;

  return (
    <div className="space-y-6">
      <SettingSection description="配置哪些内容需要审核通过后才能公开生效；免审豁免与版主范围请在角色权限管理中配置">
        <SettingItem
          title="启用内容审核"
          description="关闭时所有内容跳过审核直接生效；开启后按下方各内容类型开关或策略执行"
        >
          <Switch
            id="moderation-enabled"
            checked={!!config?.enabled}
            disabled={!config || savingConfig}
            onCheckedChange={toggleMaster}
          />
        </SettingItem>

        {config?.enabled && (config.availableTypes || []).length > 0 && (
          <SettingItem
            title="内容类型审核策略"
            description={
              hasScreeners
                ? '关闭：直接放行；仅风险触发：命中自动预审扩展时转审或拦截；全量先审：未命中免审权限的提交均进入审核队列'
                : '开启后，未命中免审权限的新发布内容将进入审核队列；已过审话题/回复的编辑将暂存修订，线上保留原内容'
            }
            layout="vertical"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {(config.availableTypes || []).map((t) => {
                const currentMode = resolveTypeMode(config, t);
                return (
                  <div
                    key={t.type}
                    className="flex items-center justify-between gap-3 rounded-md border border-border p-3 bg-background"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium">{t.label}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {t.kind === 'stage' ? '字段暂存模式' : '新建门禁 + 编辑暂存'}
                      </div>
                    </div>

                    {hasScreeners ? (
                      <Select
                        value={currentMode}
                        onValueChange={(val) => changeTypeMode(t.type, val)}
                        disabled={savingConfig}
                      >
                        <SelectTrigger className="w-32 h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {MODE_OPTIONS.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              {opt.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Switch
                        checked={currentMode === 'manual'}
                        disabled={savingConfig}
                        onCheckedChange={(checked) =>
                          changeTypeMode(t.type, checked ? 'manual' : 'off')
                        }
                      />
                    )}
                  </div>
                );
              })}
            </div>

            <div className="mt-3 rounded-md border border-border/70 bg-muted/30 p-3 text-xs text-muted-foreground space-y-1.5">
              <div>
                <span className="font-medium text-foreground">免审豁免与版主分权：</span>
                请在{' '}
                <Link href="/dashboard/roles" className="text-primary hover:underline">
                  角色权限管理
                </Link>{' '}
                中配置 <code className="text-[11px]">system.bypass_moderation</code>（支持账号注册天数、限定分类与时间段）及{' '}
                <code className="text-[11px]">dashboard.moderation</code> 的限定分类范围。
              </div>
              {hasScreeners && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="font-medium text-foreground">已挂载自动预审器：</span>
                  {screeners.map((s) => (
                    <Badge key={s.name} variant="secondary" className="text-[11px]">
                      {s.name}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          </SettingItem>
        )}

        {settings?.moderation_log_retention_days && (
          <SettingItem
            title="日志与审核记录保留天数"
            description={settings.moderation_log_retention_days.description}
          >
            <Input
              key={`retention-${settings.moderation_log_retention_days.value}`}
              id="moderation_log_retention_days"
              type="number"
              min="0"
              className="w-32"
              defaultValue={settings.moderation_log_retention_days.value}
              onBlur={(e) => handleInputBlur('moderation_log_retention_days', e)}
              disabled={saving}
            />
          </SettingItem>
        )}
      </SettingSection>
    </div>
  );
}
