'use client';

import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import {
  ANALYTICS_PROVIDER_META,
  DEFAULT_PLAUSIBLE_SCRIPT_URL,
} from '@/lib/analytics/config';

/**
 * 6 渠道统计服务折叠配置列表
 */
export function AnalyticsProvidersEditor({
  idPrefix = 'site-analytics',
  providers,
  onChange,
  globalEnabled = true,
  disabled = false,
}) {
  const [expandedProviders, setExpandedProviders] = useState(() => {
    const initial = {};
    for (const meta of ANALYTICS_PROVIDER_META) {
      const p = providers?.[meta.key];
      const hasValue = meta.fields.some((f) => {
        const val = p?.[f.name];
        if (!val) return false;
        if (meta.key === 'plausible' && f.name === 'scriptUrl' && val === DEFAULT_PLAUSIBLE_SCRIPT_URL) {
          return false;
        }
        return true;
      });
      if (p?.enabled || hasValue) {
        initial[meta.key] = true;
      }
    }
    return initial;
  });

  const toggleExpand = (key) => {
    setExpandedProviders((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const updateProvider = (key, patch) => {
    onChange({
      ...providers,
      [key]: {
        ...providers?.[key],
        ...patch,
      },
    });
  };

  const handleProviderSwitch = (key, checked) => {
    updateProvider(key, { enabled: checked });
    if (checked) {
      setExpandedProviders((prev) => ({ ...prev, [key]: true }));
    }
  };

  return (
    <>
      {ANALYTICS_PROVIDER_META.map((meta) => {
        const providerCfg = providers?.[meta.key];
        const isExpanded = Boolean(expandedProviders[meta.key]);
        const isEnabled = Boolean(providerCfg?.enabled);

        return (
          <div
            key={meta.key}
            className={cn(
              'px-4 py-3.5 sm:px-5 transition-colors',
              !globalEnabled && 'opacity-60'
            )}
          >
            <div className="flex items-center justify-between gap-4">
              <button
                type="button"
                onClick={() => toggleExpand(meta.key)}
                className="flex items-start gap-2.5 text-left min-w-0 flex-1 cursor-pointer group"
              >
                <span className="mt-0.5 text-muted-foreground group-hover:text-foreground transition-colors">
                  {isExpanded ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronRight className="h-4 w-4" />
                  )}
                </span>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold">{meta.name}</span>
                    <Badge variant="secondary" className="text-[11px] font-normal px-1.5 py-0">
                      {meta.tag}
                    </Badge>
                    {isEnabled && globalEnabled && (
                      <Badge className="text-[11px] font-normal px-1.5 py-0">
                        已启用
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground leading-snug">
                    {meta.description}
                  </p>
                </div>
              </button>

              <Switch
                id={`${idPrefix}-provider-${meta.key}`}
                checked={isEnabled}
                onCheckedChange={(checked) => handleProviderSwitch(meta.key, checked)}
                disabled={disabled || !globalEnabled}
              />
            </div>

            {isExpanded && (
              <div className="mt-3.5 pl-6.5 grid grid-cols-1 gap-3.5 max-w-xl">
                {meta.fields.map((field) => (
                  <div key={field.name} className="space-y-1.5">
                    <Label
                      htmlFor={`${idPrefix}-${meta.key}-${field.name}`}
                      className="text-xs font-medium"
                    >
                      {field.label}
                      {field.required && isEnabled && (
                        <span className="text-destructive ml-0.5">*</span>
                      )}
                    </Label>
                    <Input
                      id={`${idPrefix}-${meta.key}-${field.name}`}
                      value={providerCfg?.[field.name] || ''}
                      onChange={(e) =>
                        updateProvider(meta.key, { [field.name]: e.target.value })
                      }
                      placeholder={field.placeholder}
                      disabled={disabled}
                      autoComplete="off"
                      className="font-mono text-xs"
                    />
                    {field.hint && (
                      <p className="text-[11px] text-muted-foreground">{field.hint}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
