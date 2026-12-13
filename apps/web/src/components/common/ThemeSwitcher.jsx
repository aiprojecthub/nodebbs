'use client';

import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Palette, Sun, Moon, Monitor, Check } from 'lucide-react';
import { useTheme as useCustomTheme } from '@/contexts/ThemeContext';
import { useTheme } from 'next-themes';
import { cn } from '@/lib/utils';

export default function ThemeSwitcher({ modeOnly = false }) {
  const {
    themeStyle,
    setThemeStyle,
    themes,
    fontSize,
    setFontSize,
    fontSizes,
    mounted: customMounted,
    forumTheme,
  } = useCustomTheme();
  const { theme, setTheme } = useTheme();

  const showPaletteSection = !modeOnly && forumTheme?.allowUserThemeSwitch !== false;
  const showColorModeSection = modeOnly || forumTheme?.allowUserColorModeSwitch !== false;
  const showFontSizeSection = !modeOnly && forumTheme?.allowUserFontSizeSwitch !== false;

  // 若站长在后台禁用了所有访客外观切换项，则隐藏切换入口
  if (!showPaletteSection && !showColorModeSection && !showFontSizeSection) {
    return null;
  }

  // 防止服务端渲染不匹配
  if (!customMounted) {
    return (
      <Button variant="ghost" size="icon" className="h-9 w-9" aria-label="切换主题">
        <Palette className="h-4 w-4" />
      </Button>
    );
  }

  const modes = [
    { value: 'light', label: '浅色', icon: Sun },
    { value: 'dark', label: '深色', icon: Moon },
    { value: 'system', label: '系统', icon: Monitor },
  ];

  // 仅保留颜色模式切换时（例如管理后台），使用紧凑弹窗或直观图标
  const TriggerIcon = modeOnly
    ? theme === 'dark'
      ? Moon
      : theme === 'light'
        ? Sun
        : Monitor
    : Palette;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-9 w-9"
          title={modeOnly ? '切换浅色/深色模式' : '切换主题'}
          aria-label={modeOnly ? '切换浅色/深色模式' : '切换主题'}
        >
          <TriggerIcon className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className={cn('p-2.5', modeOnly ? 'w-52' : 'w-64')}>
        {showPaletteSection && (
          <>
            <div className="px-1.5 py-1 text-xs font-medium text-muted-foreground">
              主题风格
            </div>
            <div className="px-1 pt-1 pb-2 grid grid-cols-5 gap-1.5">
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
                        'w-10 h-10 rounded-lg border transition-all flex items-center justify-center',
                        isActive
                          ? 'border-primary ring-2 ring-primary/30 shadow-xs'
                          : 'border-border/80 group-hover:border-foreground/30 group-hover:scale-105'
                      )}
                      style={{ backgroundColor: t.surface || t.color }}
                    >
                      <span
                        className="w-5 h-5 rounded-full flex items-center justify-center shadow-xs"
                        style={{ backgroundColor: t.color }}
                      >
                        {isActive && (
                          <Check className="h-3 w-3 text-white stroke-[3]" />
                        )}
                      </span>
                    </span>
                    <span
                      className={cn(
                        'text-xs leading-none transition-colors',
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
      </PopoverContent>
    </Popover>
  );
}
