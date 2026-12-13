'use client';

import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';
import { ThemeProvider as NextThemesProvider, useTheme as useNextTheme } from 'next-themes';
import {
  THEMES,
  FONT_SIZES,
  DEFAULT_THEME,
  DEFAULT_FONT_SIZE,
  STORAGE_KEYS,
  resolveThemeStyle,
  resolveFontSize,
} from '@/config/theme.config';
import { useSettings } from '@/contexts/SettingsContext';
import {
  DEFAULT_SITE_THEME_CONFIG,
  THEME_PREVIEW_MESSAGE_TYPE,
  THEME_PREVIEW_READY_TYPE,
  isDashboardPath,
  normalizeSiteThemeConfig,
  compileSiteThemeCss,
} from '@/lib/theme';

const ThemeContext = createContext(null);

/**
 * 同步前台亮暗模式锁定（allowUserColorModeSwitch === false）与预览模式浅/深切换，
 * 且绝不覆盖 next-themes 的 localStorage，保证管理后台始终保有独立的浅/深切换能力。
 */
function ForumColorModeSync({ surface, forumTheme, isPreviewMode, previewColorMode }) {
  const { resolvedTheme } = useNextTheme();

  useEffect(() => {
    const root = document.documentElement;

    const applyDark = (isDark) => {
      root.classList.toggle('dark', isDark);
      root.style.colorScheme = isDark ? 'dark' : 'light';
    };

    // 1. 预览模式由工作台显式指定浅/深色
    if (surface === 'forum' && isPreviewMode && previewColorMode) {
      applyDark(previewColorMode === 'dark');
      return;
    }

    // 2. 前台锁定了访客亮暗切换时，强制按站点 defaultColorMode 生效
    if (surface === 'forum' && forumTheme.allowUserColorModeSwitch === false) {
      const mode = forumTheme.defaultColorMode || 'system';
      if (mode === 'dark' || mode === 'light') {
        applyDark(mode === 'dark');
        return;
      }
      const mql = window.matchMedia?.('(prefers-color-scheme: dark)');
      applyDark(Boolean(mql?.matches));
      if (!mql) return;
      const handleMedia = (e) => applyDark(e.matches);
      mql.addEventListener('change', handleMedia);
      return () => mql.removeEventListener('change', handleMedia);
    }

    // 3. 管理后台或允许访客自由切换时，恢复 next-themes 的实际解析结果
    if (resolvedTheme === 'dark' || resolvedTheme === 'light') {
      applyDark(resolvedTheme === 'dark');
    }
  }, [
    surface,
    isPreviewMode,
    previewColorMode,
    forumTheme.allowUserColorModeSwitch,
    forumTheme.defaultColorMode,
    resolvedTheme,
  ]);

  return null;
}

function upsertStyleElement(id, cssText, disabled = false) {
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement('style');
    el.id = id;
    document.head.appendChild(el);
  }
  if (el.textContent !== cssText) {
    el.textContent = cssText;
  }
  el.disabled = Boolean(disabled);
}

function syncCustomFontLink(href, enabled) {
  const id = 'nb-forum-custom-font';
  const existing = document.getElementById(id);
  if (!enabled || !href) {
    if (existing) existing.remove();
    return;
  }
  if (existing) {
    if (existing.getAttribute('href') !== href) {
      existing.setAttribute('href', href);
    }
    return;
  }
  const link = document.createElement('link');
  link.id = id;
  link.rel = 'stylesheet';
  link.href = href;
  document.head.appendChild(link);
}

export function ThemeProvider({ children, initialSiteThemeConfig = DEFAULT_SITE_THEME_CONFIG }) {
  const pathname = usePathname();
  const { settings } = useSettings();

  const isDashboard = isDashboardPath(pathname);
  const surface = isDashboard ? 'dashboard' : 'forum';

  // 从 SettingsContext 读取最新生效的站点主题（保存后自动刷新，无需整页重载）
  const savedSiteTheme = useMemo(() => {
    const raw = settings?.site_theme_config?.value;
    if (raw !== undefined && raw !== null) {
      return normalizeSiteThemeConfig(raw);
    }
    return normalizeSiteThemeConfig(initialSiteThemeConfig);
  }, [settings?.site_theme_config?.value, initialSiteThemeConfig]);

  // 后台外观工作台 iframe 实时预览状态
  const [isPreviewMode, setIsPreviewMode] = useState(false);
  const [previewConfig, setPreviewConfig] = useState(null);
  const [previewColorMode, setPreviewColorMode] = useState(null); // 'light' | 'dark' | null
  const [isSafeThemeMode, setIsSafeThemeMode] = useState(false);

  const forumTheme = previewConfig || savedSiteTheme;

  const [themeStyle, setThemeStyleState] = useState(DEFAULT_THEME);
  const [fontSize, setFontSizeState] = useState(DEFAULT_FONT_SIZE);
  const [mounted, setMounted] = useState(false);

  // 初始化检测 ?theme_preview=1、?safe_theme=1 及用户 localStorage 偏好
  useEffect(() => {
    const params = new URLSearchParams(window.location.search || '');
    const previewFlag = params.get('theme_preview') === '1';
    const safeFlag = params.get('safe_theme') === '1';

    setIsPreviewMode(previewFlag);
    setIsSafeThemeMode(safeFlag);

    const savedUserTheme = localStorage.getItem(STORAGE_KEYS.THEME_STYLE);
    const savedUserFont = localStorage.getItem(STORAGE_KEYS.FONT_SIZE);

    if (savedSiteTheme.allowUserThemeSwitch && savedUserTheme) {
      setThemeStyleState(
        savedUserTheme === 'custom' && savedSiteTheme.preset === 'custom'
          ? 'custom'
          : resolveThemeStyle(savedUserTheme)
      );
    } else {
      setThemeStyleState(savedSiteTheme.preset || DEFAULT_THEME);
    }

    if (savedSiteTheme.allowUserFontSizeSwitch && savedUserFont) {
      setFontSizeState(resolveFontSize(savedUserFont));
    } else {
      setFontSizeState(DEFAULT_FONT_SIZE);
    }

    setMounted(true);
  }, []);

  // 当站长修改了默认预设或关闭了访客切换权限时同步更新当前前台主题
  useEffect(() => {
    if (!mounted) return;
    if (isPreviewMode && previewConfig) {
      setThemeStyleState(previewConfig.preset || DEFAULT_THEME);
      return;
    }
    if (!savedSiteTheme.allowUserThemeSwitch) {
      setThemeStyleState(savedSiteTheme.preset || DEFAULT_THEME);
    } else {
      const savedUserTheme = localStorage.getItem(STORAGE_KEYS.THEME_STYLE);
      if (!savedUserTheme) {
        setThemeStyleState(savedSiteTheme.preset || DEFAULT_THEME);
      }
    }
    if (!savedSiteTheme.allowUserFontSizeSwitch) {
      setFontSizeState(DEFAULT_FONT_SIZE);
    }
  }, [
    mounted,
    isPreviewMode,
    previewConfig,
    savedSiteTheme.preset,
    savedSiteTheme.allowUserThemeSwitch,
    savedSiteTheme.allowUserFontSizeSwitch,
  ]);

  // 监听来自同源父窗口（/dashboard/appearance）的实时预览消息
  useEffect(() => {
    if (!mounted || isDashboard) return;

    const params = new URLSearchParams(window.location.search || '');
    const inIframe = window.self !== window.top;
    const previewFlag = params.get('theme_preview') === '1';
    if (!inIframe && !previewFlag) return;

    const handleMessage = (event) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data;
      if (!data || data.type !== THEME_PREVIEW_MESSAGE_TYPE) return;

      setIsPreviewMode(true);
      if (data.config) {
        setPreviewConfig(normalizeSiteThemeConfig(data.config));
      }
      if (data.colorMode === 'light' || data.colorMode === 'dark') {
        setPreviewColorMode(data.colorMode);
      } else if (data.colorMode === null) {
        setPreviewColorMode(null);
      }
    };

    window.addEventListener('message', handleMessage);

    // 通知父窗口预览帧已就绪（每次 iframe 内部路由跳转后都会重新同步最新草稿）
    if (inIframe) {
      try {
        window.parent.postMessage({ type: THEME_PREVIEW_READY_TYPE, pathname }, window.location.origin);
      } catch {
        // 忽略跨域或窗口关闭异常
      }
    }

    return () => window.removeEventListener('message', handleMessage);
  }, [mounted, isDashboard, pathname]);

  const setThemeStyle = (value) => {
    const resolved =
      value === 'custom' && forumTheme.preset === 'custom'
        ? 'custom'
        : resolveThemeStyle(value);
    setThemeStyleState(resolved);
    if (!isPreviewMode) {
      localStorage.setItem(STORAGE_KEYS.THEME_STYLE, resolved);
    }
  };

  const setFontSize = (value) => {
    const resolved = resolveFontSize(value);
    setFontSizeState(resolved);
    if (!isPreviewMode) {
      localStorage.setItem(STORAGE_KEYS.FONT_SIZE, resolved);
    }
  };

  // 同步 html[data-surface]、主题类名与字号类名（管理后台强制保持中立基线）
  useEffect(() => {
    if (!mounted) return;
    const root = document.documentElement;
    root.dataset.surface = surface;

    THEMES.forEach((t) => {
      if (t.class) root.classList.remove(t.class);
    });
    FONT_SIZES.forEach((f) => {
      if (f.class) root.classList.remove(f.class);
    });

    if (surface === 'dashboard') {
      return;
    }

    const activePreset = isPreviewMode
      ? forumTheme.preset
      : forumTheme.allowUserThemeSwitch
        ? themeStyle
        : forumTheme.preset;

    const themeConfig = THEMES.find((t) => t.value === activePreset);
    if (themeConfig?.class) {
      root.classList.add(themeConfig.class);
    }

    const activeFontSize = forumTheme.allowUserFontSizeSwitch ? fontSize : DEFAULT_FONT_SIZE;
    const fontConfig = FONT_SIZES.find((f) => f.value === activeFontSize);
    if (fontConfig?.class) {
      root.classList.add(fontConfig.class);
    }
  }, [surface, themeStyle, fontSize, mounted, isPreviewMode, forumTheme]);

  // 实时同步编译后的站点主题 CSS 到 <head>（仅作用于 html[data-surface="forum"]）
  useEffect(() => {
    if (!mounted) return;
    const { tokensCss, customCss, customFontUrl } = compileSiteThemeCss(forumTheme);
    upsertStyleElement('nb-forum-theme-tokens', tokensCss, false);
    upsertStyleElement('nb-forum-theme-custom', customCss, isSafeThemeMode);
    syncCustomFontLink(customFontUrl, surface === 'forum');
  }, [mounted, forumTheme, isSafeThemeMode, surface]);

  // 供 ThemeSwitcher 展示的可选色板列表（当站点启用自定义品牌色时，首位展示品牌主题）
  const availableThemes = useMemo(() => {
    if (forumTheme.preset === 'custom') {
      return [
        {
          value: 'custom',
          label: '品牌',
          class: '',
          color: forumTheme.customColors?.primary || '#2563eb',
          surface: 'oklch(0.985 0 0)',
        },
        ...THEMES.filter((t) => t.value !== 'default'),
      ];
    }
    return THEMES;
  }, [forumTheme.preset, forumTheme.customColors?.primary]);

  const value = {
    themeStyle,
    setThemeStyle,
    themes: availableThemes,
    fontSize,
    setFontSize,
    fontSizes: FONT_SIZES,
    mounted,
    surface,
    forumTheme,
    isPreviewMode,
    isSafeThemeMode,
  };

  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme={savedSiteTheme.defaultColorMode || 'system'}
      enableSystem
      disableTransitionOnChange
    >
      <ForumColorModeSync
        surface={surface}
        forumTheme={forumTheme}
        isPreviewMode={isPreviewMode}
        previewColorMode={previewColorMode}
      />
      <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
    </NextThemesProvider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within ThemeProvider');
  }
  return context;
}

export function useForumTheme() {
  const { forumTheme, surface, isPreviewMode, isSafeThemeMode } = useTheme();
  return {
    forumTheme,
    layout: forumTheme.layout,
    hero: forumTheme.hero,
    surface,
    isPreviewMode,
    isSafeThemeMode,
  };
}
