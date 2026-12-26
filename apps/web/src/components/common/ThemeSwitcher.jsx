'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Palette, Sun, Moon, Monitor, Check, ChevronUp } from 'lucide-react';
import { useTheme as useCustomTheme } from '@/contexts/ThemeContext';
import { useTheme } from 'next-themes';
import { cn } from '@/lib/utils';

/**
 * 判断当前站点是否启用了至少一项用户外观切换能力
 */
export function useCanSwitchAppearance(modeOnly = false) {
  const { forumTheme } = useCustomTheme();
  const showPaletteSection = !modeOnly && forumTheme?.allowUserThemeSwitch !== false;
  const showColorModeSection = modeOnly || forumTheme?.allowUserColorModeSwitch !== false;
  const showFontSizeSection = !modeOnly && forumTheme?.allowUserFontSizeSwitch !== false;
  return {
    enabled: showPaletteSection || showColorModeSection || showFontSizeSection,
    showPaletteSection,
    showColorModeSection,
    showFontSizeSection,
  };
}

/**
 * 可复用的外观配置面板内容（供 Popover 与用户下拉菜单内联展开共用）
 */
export function ThemeSwitcherPanel({ modeOnly = false, compact = false, className }) {
  const {
    themeStyle,
    setThemeStyle,
    themes,
    fontSize,
    setFontSize,
    fontSizes,
    mounted: customMounted,
  } = useCustomTheme();
  const { theme, setTheme } = useTheme();
  const {
    enabled,
    showPaletteSection,
    showColorModeSection,
    showFontSizeSection,
  } = useCanSwitchAppearance(modeOnly);

  if (!enabled || !customMounted) {
    return null;
  }

  const modes = [
    { value: 'light', label: '浅色', icon: Sun },
    { value: 'dark', label: '深色', icon: Moon },
    { value: 'system', label: '系统', icon: Monitor },
  ];

  return (
    <div className={cn(className)}>
      {showPaletteSection && (
        <>
          <div className="px-1.5 py-1 text-xs font-medium text-muted-foreground">
            主题风格
          </div>
          <div className={cn('px-1 pt-1 pb-2 grid grid-cols-4', compact ? 'gap-1' : 'gap-1.5')}>
            {themes.map((t) => {
              const isActive = themeStyle === t.value;
              return (
                <button
                  key={t.value}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setThemeStyle(t.value)}
                  className="group flex flex-col items-center gap-1.5 rounded-md py-0.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  title={t.label}
                >
                  <span
                    className={cn(
                      'rounded-lg border transition-transform flex items-center justify-center',
                      compact ? 'w-9 h-9' : 'w-10 h-10',
                      isActive
                        ? 'border-primary ring-2 ring-primary/30 shadow-xs'
                        : 'border-border/80 group-hover:border-foreground/30 group-hover:scale-105'
                    )}
                    style={{ backgroundColor: t.surface || t.color }}
                  >
                    <span
                      className={cn(
                        'rounded-full flex items-center justify-center shadow-xs',
                        compact ? 'w-4.5 h-4.5' : 'w-5 h-5'
                      )}
                      style={{ backgroundColor: t.color }}
                    >
                      {isActive && (
                        <Check className="h-3 w-3 text-white stroke-[3]" />
                      )}
                    </span>
                  </span>
                  <span
                    className={cn(
                      'text-[11px] leading-none transition-colors',
                      isActive
                        ? 'text-foreground font-medium'
                        : 'text-muted-foreground group-hover:text-foreground'
                    )}
                  >
                    {t.label}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}

      {showPaletteSection && showColorModeSection && (
        <div className="h-px bg-border my-1.5" />
      )}

      {showColorModeSection && (
        <>
          <div className="px-1.5 py-1 text-xs font-medium text-muted-foreground">
            颜色模式
          </div>
          <div className="px-1 pt-0.5 pb-1.5">
            <Tabs value={theme} onValueChange={setTheme}>
              <TabsList className="w-full">
                {modes.map((m) => {
                  const Icon = m.icon;
                  return (
                    <TabsTrigger key={m.value} value={m.value} className="flex-1" title={m.label}>
                      <Icon className="h-4 w-4" />
                    </TabsTrigger>
                  );
                })}
              </TabsList>
            </Tabs>
          </div>
        </>
      )}

      {(showPaletteSection || showColorModeSection) && showFontSizeSection && (
        <div className="h-px bg-border my-1.5" />
      )}

      {showFontSizeSection && (
        <>
          <div className="px-1.5 py-1 text-xs font-medium text-muted-foreground">
            字号
          </div>
          <div className="px-1 pt-0.5 pb-1">
            <Tabs value={fontSize} onValueChange={setFontSize}>
              <TabsList className="w-full">
                {fontSizes.map((f) => (
                  <TabsTrigger key={f.value} value={f.value} className="flex-1">
                    {f.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * 移动端导航抽屉底部外观设置栏
 * 采用抽屉内联向上展开替代 Popover Portal，避免与模态 Vaul Drawer 的 DismissableLayer / FocusScope 冲突
 */
export function DrawerAppearanceFooter({ className }) {
  const { enabled } = useCanSwitchAppearance();
  const [open, setOpen] = useState(false);

  if (!enabled) {
    return null;
  }

  return (
    <div
      className={cn(
        'shrink-0 border-t border-border/60 bg-muted/20 pb-[env(safe-area-inset-bottom,0px)]',
        className
      )}
    >
      {open && (
        <div className="px-3 pt-2.5 pb-1.5 border-b border-border/50 max-h-[55vh] overflow-y-auto">
          <ThemeSwitcherPanel compact />
        </div>
      )}
      <div className="px-4 py-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className="flex w-full items-center justify-between gap-2 rounded-md py-1 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="inline-flex items-center gap-2">
            <Palette className="h-3.5 w-3.5 shrink-0" />
            <span>外观设置</span>
          </span>
          <ChevronUp
            className={cn(
              'h-3.5 w-3.5 transition-transform duration-200',
              open && 'rotate-180'
            )}
          />
        </button>
      </div>
    </div>
  );
}

export default function ThemeSwitcher({
  modeOnly = false,
  variant = 'icon',
  align = 'end',
  side = 'bottom',
  label = '外观设置',
  modal = false,
  className,
}) {
  const { mounted: customMounted } = useCustomTheme();
  const { theme } = useTheme();
  const { enabled } = useCanSwitchAppearance(modeOnly);

  if (!enabled) {
    return null;
  }

  const TriggerIcon = modeOnly
    ? theme === 'dark'
      ? Moon
      : theme === 'light'
        ? Sun
        : Monitor
    : Palette;

  const isLabeled = variant === 'labeled';
  const ariaLabel = modeOnly ? '切换浅色/深色模式' : '切换主题与外观';

  if (!customMounted) {
    return isLabeled ? (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={cn('h-7 px-2 text-xs text-muted-foreground gap-1.5', className)}
        aria-label={ariaLabel}
      >
        <Palette className="h-3.5 w-3.5" />
        <span>{label}</span>
      </Button>
    ) : (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className={cn('h-9 w-9', className)}
        aria-label={ariaLabel}
      >
        <Palette className="h-4 w-4" />
      </Button>
    );
  }

  return (
    <Popover modal={modal}>
      <PopoverTrigger asChild>
        {isLabeled ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(
              'h-7 px-2 text-xs font-normal text-muted-foreground hover:text-foreground gap-1.5',
              className
            )}
            title={ariaLabel}
            aria-label={ariaLabel}
          >
            <TriggerIcon className="h-3.5 w-3.5 shrink-0" />
            <span>{label}</span>
          </Button>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={cn('h-9 w-9', className)}
            title={ariaLabel}
            aria-label={ariaLabel}
          >
            <TriggerIcon className="h-4 w-4" />
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent
        align={align}
        side={side}
        sideOffset={8}
        className={cn('p-2.5', modeOnly ? 'w-52' : 'w-64')}
      >
        <ThemeSwitcherPanel modeOnly={modeOnly} />
      </PopoverContent>
    </Popover>
  );
}
