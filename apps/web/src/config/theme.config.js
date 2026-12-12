/**
 * 主题配置文件 - 单一数据源
 * 在 ThemeContext、ThemeSwitcher 和 layout 防闪烁脚本中共享，确保配置一致性
 *
 * 所有色值均与 globals.css 中浅色模式 --primary / --background 保持严格一致，
 * 并全部落在 sRGB 色域内、满足 WCAG AA (≥ 4.5:1) 对比度标准。
 */

export const THEMES = [
  {
    value: 'default',
    label: '默认',
    class: '',
    color: 'oklch(0.21 0 0)',
    surface: 'oklch(0.985 0 0)',
  },
  {
    value: 'ocean',
    label: '晴空',
    class: 'ocean',
    color: 'oklch(0.50 0.145 252)',
    surface: 'oklch(0.974 0.006 245)',
  },
  {
    value: 'forest',
    label: '森绿',
    class: 'forest',
    color: 'oklch(0.47 0.10 158)',
    surface: 'oklch(0.974 0.007 152)',
  },
  {
    value: 'paper',
    label: '暖纸',
    class: 'paper',
    color: 'oklch(0.50 0.12 52)',
    surface: 'oklch(0.964 0.014 82)',
  },
  {
    value: 'nord',
    label: '极光',
    class: 'nord',
    color: 'oklch(0.49 0.088 248)',
    surface: 'oklch(0.955 0.008 258)',
  },
];

export const FONT_SIZES = [
  { value: 'compact', label: '紧凑', class: 'font-scale-compact' },
  { value: 'normal', label: '正常', class: 'font-scale-normal' },
  { value: 'comfortable', label: '宽松', class: 'font-scale-comfortable' },
];

// 默认值
export const DEFAULT_THEME = 'default';
export const DEFAULT_FONT_SIZE = 'normal';

// localStorage 键名
export const STORAGE_KEYS = {
  THEME_STYLE: 'theme-style',
  FONT_SIZE: 'font-size',
};

/**
 * 校验主题 ID，非法值自动回退到默认主题
 */
export function resolveThemeStyle(value) {
  return THEMES.some((t) => t.value === value) ? value : DEFAULT_THEME;
}

/**
 * 校验字号 ID，非法值自动回退到正常字号
 */
export function resolveFontSize(value) {
  return FONT_SIZES.some((f) => f.value === value) ? value : DEFAULT_FONT_SIZE;
}
