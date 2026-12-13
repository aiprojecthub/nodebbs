/**
 * 前端主题外观配置定义、预设选项与规范化工具（v2）
 * 与后端 apps/api/src/utils/siteThemeConfig.js 保持严格一致。
 */

export const RADIUS_OPTIONS = [
  { value: 'none', label: '锐利直角', cssValue: '0rem' },
  { value: 'sm', label: '微圆角', cssValue: '0.375rem' },
  { value: 'md', label: '标准圆角', cssValue: '0.625rem' },
  { value: 'lg', label: '柔和圆角', cssValue: '0.875rem' },
  { value: 'full', label: '胶囊大圆角', cssValue: '1.125rem' },
];

export const CONTAINER_WIDTH_OPTIONS = [
  { value: 'compact', label: '紧凑阅读 (1024px)', cssValue: '64rem' },
  { value: 'standard', label: '标准宽度 (1280px)', cssValue: '80rem' },
  { value: 'wide', label: '宽屏视野 (1440px)', cssValue: '90rem' },
];

export const FONT_FAMILY_OPTIONS = [
  {
    value: 'system',
    label: '系统默认无衬线',
    cssValue:
      '"Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif',
  },
  {
    value: 'inter',
    label: '现代几何 (Inter)',
    cssValue:
      '"Inter", "PingFang SC", "Noto Sans SC", -apple-system, BlinkMacSystemFont, sans-serif',
  },
  {
    value: 'noto-sans',
    label: '思源黑体风格',
    cssValue:
      '"Noto Sans SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif',
  },
  {
    value: 'serif',
    label: '书卷衬线阅读',
    cssValue:
      '"Noto Serif SC", "Source Han Serif SC", "Songti SC", Georgia, "Times New Roman", serif',
  },
  {
    value: 'mono',
    label: '极客等宽风格',
    cssValue:
      '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "PingFang SC", monospace',
  },
  {
    value: 'custom',
    label: '自定义 WebFont',
    cssValue: '',
  },
];

export const NEUTRAL_OPTIONS = [
  { value: 'zinc', label: '极简纯灰', swatch: 'oklch(0.96 0 0)', darkSwatch: 'oklch(0.22 0 0)' },
  { value: 'slate', label: '清冷蓝灰', swatch: 'oklch(0.955 0.012 250)', darkSwatch: 'oklch(0.22 0.018 252)' },
  { value: 'stone', label: '书卷暖米', swatch: 'oklch(0.955 0.015 80)', darkSwatch: 'oklch(0.22 0.015 62)' },
  { value: 'sage', label: '护眼松绿', swatch: 'oklch(0.955 0.012 155)', darkSwatch: 'oklch(0.22 0.016 160)' },
];

export const SURFACE_STYLE_OPTIONS = [
  { value: 'flat', label: '极简扁平', description: '细腻 1px 描边，清爽克制' },
  { value: 'elevated', label: '柔和浮起', description: '分层漫反射阴影，立体现代' },
  { value: 'bordered', label: '硬朗框线', description: '高对比实线与偏移投影，极客印刷风' },
  { value: 'glass', label: '通透毛玻璃', description: '半透明磨砂卡片，适配纹理与光晕背景' },
];

export const BACKGROUND_PATTERN_OPTIONS = [
  { value: 'none', label: '纯净底色' },
  { value: 'dots', label: '精致点阵' },
  { value: 'grid', label: '工程方格' },
  { value: 'gradient', label: '顶部光晕' },
];

export const NAV_POSITION_OPTIONS = [
  { value: 'sidebar', label: '左侧常驻导航', description: '经典三栏结构，左侧展示导航与精选版块' },
  { value: 'top', label: '顶部水平导航', description: '释放左侧空间，类似 V2EX / Flarum 顶部导航形态' },
];

export const TOPIC_LIST_STYLE_OPTIONS = [
  { value: 'card', label: '标准卡片流', description: '均衡信息密度与阅读舒适度' },
  { value: 'compact', label: '紧凑列表', description: '高密度单行聚焦，适合高频技术社区' },
  { value: 'comfortable', label: '独立卡片', description: '话题卡片相互独立、留白更充裕' },
  { value: 'grid', label: '图文网格', description: '双列封面卡片，适合作品/资源/生活社区' },
];

export const HEADER_STYLE_OPTIONS = [
  { value: 'glass', label: '磨砂半透明', description: '经典毛玻璃吸顶顶栏' },
  { value: 'solid', label: '纯色轻阴影', description: '实底卡片配柔和阴影' },
  { value: 'bordered', label: '极简底线', description: '与页面底色融为一体的简约边框' },
];

export const HERO_STYLE_OPTIONS = [
  { value: 'tinted', label: '品牌柔和渐变' },
  { value: 'solid', label: '品牌主色强视觉' },
  { value: 'minimal', label: '简约白底卡片' },
];

export const ANNOUNCEMENT_STYLE_OPTIONS = [
  { value: 'primary', label: '品牌主色条' },
  { value: 'muted', label: '低调灰底条' },
  { value: 'warning', label: '醒目琥珀提示' },
];

export const FOOTER_STYLE_OPTIONS = [
  { value: 'compact', label: '单行紧凑页脚' },
  { value: 'columns', label: '多列门户页脚' },
];

export const THEME_PREVIEW_MESSAGE_TYPE = 'NODEBBS_THEME_PREVIEW';
export const THEME_PREVIEW_READY_TYPE = 'NODEBBS_THEME_PREVIEW_READY';
export const UNSAFE_CUSTOM_CSS_REGEX =
  /<\/\s*style|<\s*script|@import\b|javascript\s*:|expression\s*\(|-moz-binding\s*:|behavior\s*:/i;

/**
 * 判定路由是否属于管理后台界面域
 * @param {string | null | undefined} pathname
 * @returns {boolean}
 */
export function isDashboardPath(pathname) {
  return pathname === '/dashboard' || Boolean(pathname?.startsWith('/dashboard/'));
}

export const ALLOWED_TOKEN_OVERRIDE_KEYS = new Set([
  '--background',
  '--foreground',
  '--card',
  '--card-foreground',
  '--popover',
  '--popover-foreground',
  '--primary',
  '--primary-foreground',
  '--secondary',
  '--secondary-foreground',
  '--muted',
  '--muted-foreground',
  '--accent',
  '--accent-foreground',
  '--destructive',
  '--border',
  '--input',
  '--ring',
  '--sidebar',
  '--sidebar-foreground',
  '--sidebar-primary',
  '--sidebar-primary-foreground',
  '--sidebar-accent',
  '--sidebar-accent-foreground',
  '--sidebar-border',
  '--sidebar-ring',
]);

export const DEFAULT_SITE_THEME_CONFIG = {
  version: 2,
  preset: 'default',
  defaultColorMode: 'system',
  allowUserThemeSwitch: true,
  allowUserColorModeSwitch: true,
  allowUserFontSizeSwitch: true,
  customColors: {
    primary: '#2563eb',
    neutral: 'zinc',
    overrides: {
      light: {},
      dark: {},
    },
  },
  radius: 'md',
  containerWidth: 'standard',
  fontFamily: 'system',
  customFontUrl: '',
  customFontFamily: '',
  surfaceStyle: 'flat',
  backgroundPattern: 'none',
  layout: {
    navPosition: 'sidebar',
    topicListStyle: 'card',
    showRightSidebar: true,
    showTopicThumbnails: true,
    showHomeCategories: false,
    headerStyle: 'glass',
  },
  announcement: {
    enabled: false,
    text: '',
    href: '',
    style: 'primary',
  },
  hero: {
    enabled: false,
    title: '',
    subtitle: '',
    ctaText: '',
    ctaHref: '/create',
    align: 'left',
    style: 'tinted',
  },
  navigation: {
    customLinks: [],
  },
  footer: {
    style: 'compact',
    tagline: '',
    showPoweredBy: true,
    showDefaultLinks: true,
    links: [],
    columns: [],
  },
  customCss: '',
};

const PRESET_SET = new Set(['default', 'ocean', 'forest', 'paper', 'nord', 'custom']);
const COLOR_MODE_SET = new Set(['system', 'light', 'dark']);
const NEUTRAL_SET = new Set(NEUTRAL_OPTIONS.map((o) => o.value));
const RADIUS_SET = new Set(RADIUS_OPTIONS.map((o) => o.value));
const WIDTH_SET = new Set(CONTAINER_WIDTH_OPTIONS.map((o) => o.value));
const FONT_SET = new Set(FONT_FAMILY_OPTIONS.map((o) => o.value));
const SURFACE_SET = new Set(SURFACE_STYLE_OPTIONS.map((o) => o.value));
const PATTERN_SET = new Set(BACKGROUND_PATTERN_OPTIONS.map((o) => o.value));
const NAV_SET = new Set(NAV_POSITION_OPTIONS.map((o) => o.value));
const LIST_STYLE_SET = new Set(TOPIC_LIST_STYLE_OPTIONS.map((o) => o.value));
const HEADER_STYLE_SET = new Set(HEADER_STYLE_OPTIONS.map((o) => o.value));
const HERO_STYLE_SET = new Set(HERO_STYLE_OPTIONS.map((o) => o.value));
const HERO_ALIGN_SET = new Set(['left', 'center']);
const ANNOUNCEMENT_STYLE_SET = new Set(ANNOUNCEMENT_STYLE_OPTIONS.map((o) => o.value));
const FOOTER_STYLE_SET = new Set(FOOTER_STYLE_OPTIONS.map((o) => o.value));
const HEX_REGEX = /^#[0-9a-fA-F]{6}$/;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function sanitizeOverrides(raw) {
  if (!isPlainObject(raw)) return {};
  const result = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!ALLOWED_TOKEN_OVERRIDE_KEYS.has(k)) continue;
    if (typeof v !== 'string') continue;
    const trimmed = v.trim();
    if (!trimmed || trimmed.length > 80) continue;
    if (/[;{}<>]|url\s*\(|expression\s*\(|@import|javascript:/i.test(trimmed)) continue;
    result[k] = trimmed;
  }
  return result;
}

function sanitizeSafeUrl(raw, { allowRelative = true, allowHttp = false, maxLength = 512 } = {}) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLength) return '';
  if (/[\s\u0000-\u001f\u007f"'<>]/.test(trimmed)) return '';

  if (trimmed.startsWith('/')) {
    if (!allowRelative || trimmed.startsWith('//')) return '';
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    if (protocol === 'https:' || (allowHttp && protocol === 'http:')) {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

function sanitizeFontFamily(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 120 || /[;{}<>]|url\s*\(|@import|expression\s*\(/i.test(trimmed)) {
    return '';
  }
  return trimmed;
}

function normalizeLinkList(rawList, maxItems = 8) {
  if (!Array.isArray(rawList)) return [];
  const result = [];
  for (const item of rawList.slice(0, maxItems)) {
    if (!isPlainObject(item)) continue;
    const label = typeof item.label === 'string' ? item.label.trim().slice(0, 32) : '';
    const href = sanitizeSafeUrl(item.href ?? '', {
      allowRelative: true,
      allowHttp: true,
      maxLength: 300,
    });
    if (!label && !href) continue;
    result.push({
      label,
      href,
      external: Boolean(item.external),
    });
  }
  return result;
}

function normalizeFooterColumns(rawColumns) {
  if (!Array.isArray(rawColumns)) return [];
  const result = [];
  for (const col of rawColumns.slice(0, 3)) {
    if (!isPlainObject(col)) continue;
    const title = typeof col.title === 'string' ? col.title.trim().slice(0, 32) : '';
    const links = normalizeLinkList(col.links, 8);
    if (!title && links.length === 0) continue;
    result.push({ title, links });
  }
  return result;
}

/**
 * 规范化任意主题配置对象（向后兼容 v1 / v2），缺失或非法字段回退到默认值
 * @param {unknown} raw
 * @returns {typeof DEFAULT_SITE_THEME_CONFIG}
 */
export function normalizeSiteThemeConfig(raw) {
  let parsed = raw;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      parsed = null;
    }
  }
  if (!isPlainObject(parsed)) {
    return structuredClone(DEFAULT_SITE_THEME_CONFIG);
  }

  const rawCustomColors = isPlainObject(parsed.customColors) ? parsed.customColors : {};
  const rawOverrides = isPlainObject(rawCustomColors.overrides) ? rawCustomColors.overrides : {};
  const rawLayout = isPlainObject(parsed.layout) ? parsed.layout : {};
  const rawAnnouncement = isPlainObject(parsed.announcement) ? parsed.announcement : {};
  const rawHero = isPlainObject(parsed.hero) ? parsed.hero : {};
  const rawNav = isPlainObject(parsed.navigation) ? parsed.navigation : {};
  const rawFooter = isPlainObject(parsed.footer) ? parsed.footer : {};

  const primaryRaw = String(rawCustomColors.primary || '').trim();
  const primary = HEX_REGEX.test(primaryRaw)
    ? primaryRaw.toLowerCase()
    : DEFAULT_SITE_THEME_CONFIG.customColors.primary;

  return {
    version: 2,
    preset: PRESET_SET.has(parsed.preset) ? parsed.preset : DEFAULT_SITE_THEME_CONFIG.preset,
    defaultColorMode: COLOR_MODE_SET.has(parsed.defaultColorMode)
      ? parsed.defaultColorMode
      : DEFAULT_SITE_THEME_CONFIG.defaultColorMode,
    allowUserThemeSwitch:
      parsed.allowUserThemeSwitch !== undefined
        ? Boolean(parsed.allowUserThemeSwitch)
        : DEFAULT_SITE_THEME_CONFIG.allowUserThemeSwitch,
    allowUserColorModeSwitch:
      parsed.allowUserColorModeSwitch !== undefined
        ? Boolean(parsed.allowUserColorModeSwitch)
        : DEFAULT_SITE_THEME_CONFIG.allowUserColorModeSwitch,
    allowUserFontSizeSwitch:
      parsed.allowUserFontSizeSwitch !== undefined
        ? Boolean(parsed.allowUserFontSizeSwitch)
        : DEFAULT_SITE_THEME_CONFIG.allowUserFontSizeSwitch,
    customColors: {
      primary,
      neutral: NEUTRAL_SET.has(rawCustomColors.neutral)
        ? rawCustomColors.neutral
        : DEFAULT_SITE_THEME_CONFIG.customColors.neutral,
      overrides: {
        light: sanitizeOverrides(rawOverrides.light),
        dark: sanitizeOverrides(rawOverrides.dark),
      },
    },
    radius: RADIUS_SET.has(parsed.radius) ? parsed.radius : DEFAULT_SITE_THEME_CONFIG.radius,
    containerWidth: WIDTH_SET.has(parsed.containerWidth)
      ? parsed.containerWidth
      : DEFAULT_SITE_THEME_CONFIG.containerWidth,
    fontFamily: FONT_SET.has(parsed.fontFamily)
      ? parsed.fontFamily
      : DEFAULT_SITE_THEME_CONFIG.fontFamily,
    customFontUrl: sanitizeSafeUrl(parsed.customFontUrl ?? '', {
      allowRelative: true,
      allowHttp: false,
      maxLength: 512,
    }),
    customFontFamily: sanitizeFontFamily(parsed.customFontFamily ?? ''),
    surfaceStyle: SURFACE_SET.has(parsed.surfaceStyle)
      ? parsed.surfaceStyle
      : DEFAULT_SITE_THEME_CONFIG.surfaceStyle,
    backgroundPattern: PATTERN_SET.has(parsed.backgroundPattern)
      ? parsed.backgroundPattern
      : DEFAULT_SITE_THEME_CONFIG.backgroundPattern,
    layout: {
      navPosition: NAV_SET.has(rawLayout.navPosition)
        ? rawLayout.navPosition
        : DEFAULT_SITE_THEME_CONFIG.layout.navPosition,
      topicListStyle: LIST_STYLE_SET.has(rawLayout.topicListStyle)
        ? rawLayout.topicListStyle
        : DEFAULT_SITE_THEME_CONFIG.layout.topicListStyle,
      showRightSidebar:
        rawLayout.showRightSidebar !== undefined
          ? Boolean(rawLayout.showRightSidebar)
          : DEFAULT_SITE_THEME_CONFIG.layout.showRightSidebar,
      showTopicThumbnails:
        rawLayout.showTopicThumbnails !== undefined
          ? Boolean(rawLayout.showTopicThumbnails)
          : DEFAULT_SITE_THEME_CONFIG.layout.showTopicThumbnails,
      showHomeCategories:
        rawLayout.showHomeCategories !== undefined
          ? Boolean(rawLayout.showHomeCategories)
          : DEFAULT_SITE_THEME_CONFIG.layout.showHomeCategories,
      headerStyle: HEADER_STYLE_SET.has(rawLayout.headerStyle)
        ? rawLayout.headerStyle
        : DEFAULT_SITE_THEME_CONFIG.layout.headerStyle,
    },
    announcement: {
      enabled: Boolean(rawAnnouncement.enabled),
      text: typeof rawAnnouncement.text === 'string' ? rawAnnouncement.text : '',
      href: sanitizeSafeUrl(rawAnnouncement.href ?? '', {
        allowRelative: true,
        allowHttp: true,
        maxLength: 300,
      }),
      style: ANNOUNCEMENT_STYLE_SET.has(rawAnnouncement.style)
        ? rawAnnouncement.style
        : DEFAULT_SITE_THEME_CONFIG.announcement.style,
    },
    hero: {
      enabled: Boolean(rawHero.enabled),
      title: typeof rawHero.title === 'string' ? rawHero.title : '',
      subtitle: typeof rawHero.subtitle === 'string' ? rawHero.subtitle : '',
      ctaText: typeof rawHero.ctaText === 'string' ? rawHero.ctaText : '',
      ctaHref:
        sanitizeSafeUrl(rawHero.ctaHref ?? '', {
          allowRelative: true,
          allowHttp: true,
          maxLength: 300,
        }) || DEFAULT_SITE_THEME_CONFIG.hero.ctaHref,
      align: HERO_ALIGN_SET.has(rawHero.align)
        ? rawHero.align
        : DEFAULT_SITE_THEME_CONFIG.hero.align,
      style: HERO_STYLE_SET.has(rawHero.style)
        ? rawHero.style
        : DEFAULT_SITE_THEME_CONFIG.hero.style,
    },
    navigation: {
      customLinks: normalizeLinkList(rawNav.customLinks, 8),
    },
    footer: {
      style: FOOTER_STYLE_SET.has(rawFooter.style)
        ? rawFooter.style
        : DEFAULT_SITE_THEME_CONFIG.footer.style,
      tagline: typeof rawFooter.tagline === 'string' ? rawFooter.tagline : '',
      showPoweredBy:
        rawFooter.showPoweredBy !== undefined
          ? Boolean(rawFooter.showPoweredBy)
          : DEFAULT_SITE_THEME_CONFIG.footer.showPoweredBy,
      showDefaultLinks:
        rawFooter.showDefaultLinks !== undefined
          ? Boolean(rawFooter.showDefaultLinks)
          : DEFAULT_SITE_THEME_CONFIG.footer.showDefaultLinks,
      links: normalizeLinkList(rawFooter.links, 8),
      columns: normalizeFooterColumns(rawFooter.columns),
    },
    customCss: typeof parsed.customCss === 'string' ? parsed.customCss : '',
  };
}

/**
 * 解析从 shadcn/ui 或 tweakcn 复制的 CSS 变量文本（:root { ... } 和 .dark { ... }）
 * @param {string} cssText
 * @returns {{ light: Record<string, string>, dark: Record<string, string>, count: number }}
 */
export function parseShadcnCssVariables(cssText) {
  const light = {};
  const dark = {};
  if (typeof cssText !== 'string' || !cssText.trim()) {
    return { light, dark, count: 0 };
  }

  const cleaned = cssText.replace(/\/\*[\s\S]*?\*\//g, '');
  const blockRegex = /([^{}]+)\{([^{}]+)\}/g;
  let match;
  let matchedAnyBlock = false;

  const extractVars = (body, target) => {
    const varRegex = /(--[a-z0-9-]+)\s*:\s*([^;]+);?/gi;
    let m;
    while ((m = varRegex.exec(body)) !== null) {
      const key = m[1].trim();
      const val = m[2].trim();
      if (ALLOWED_TOKEN_OVERRIDE_KEYS.has(key) && val && val.length <= 80) {
        if (!/[;{}<>]|url\s*\(|expression\s*\(|@import|javascript:/i.test(val)) {
          target[key] = val;
        }
      }
    }
  };

  while ((match = blockRegex.exec(cleaned)) !== null) {
    matchedAnyBlock = true;
    const selector = match[1].trim();
    const body = match[2];
    if (/\.dark\b/i.test(selector)) {
      extractVars(body, dark);
    } else if (/:root\b|html\b/i.test(selector)) {
      extractVars(body, light);
    }
  }

  if (!matchedAnyBlock) {
    extractVars(cleaned, light);
  }

  const count = Object.keys(light).length + Object.keys(dark).length;
  return { light, dark, count };
}
