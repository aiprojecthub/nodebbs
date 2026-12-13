/**
 * 站点前台主题外观配置：默认值、白名单校验与 CSS 安全过滤（v2）
 *
 * 仅作用于用户端前台（html[data-surface="forum"]），管理后台完全隔离不受影响。
 */

export const VALID_PRESETS = ['default', 'ocean', 'forest', 'paper', 'nord', 'custom'];
export const VALID_COLOR_MODES = ['system', 'light', 'dark'];
export const VALID_NEUTRALS = ['zinc', 'slate', 'stone', 'sage'];
export const VALID_RADII = ['none', 'sm', 'md', 'lg', 'full'];
export const VALID_CONTAINER_WIDTHS = ['compact', 'standard', 'wide'];
export const VALID_FONT_FAMILIES = ['system', 'inter', 'noto-sans', 'serif', 'mono', 'custom'];
export const VALID_SURFACE_STYLES = ['flat', 'elevated', 'bordered', 'glass'];
export const VALID_BACKGROUND_PATTERNS = ['none', 'dots', 'grid', 'gradient'];
export const VALID_NAV_POSITIONS = ['sidebar', 'top'];
export const VALID_TOPIC_LIST_STYLES = ['card', 'compact', 'comfortable', 'grid'];
export const VALID_HEADER_STYLES = ['glass', 'solid', 'bordered'];
export const VALID_HERO_ALIGNS = ['left', 'center'];
export const VALID_HERO_STYLES = ['tinted', 'solid', 'minimal'];
export const VALID_ANNOUNCEMENT_STYLES = ['primary', 'muted', 'warning'];
export const VALID_FOOTER_STYLES = ['compact', 'columns'];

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

export const MAX_CUSTOM_CSS_LENGTH = 65536;
export const MAX_CUSTOM_NAV_LINKS = 8;
export const MAX_FOOTER_LINKS = 8;
export const MAX_FOOTER_COLUMNS = 3;
export const MAX_FOOTER_LINKS_PER_COLUMN = 8;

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

export const DEFAULT_SITE_THEME_CONFIG_JSON = JSON.stringify(DEFAULT_SITE_THEME_CONFIG);

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
const UNSAFE_CSS_VALUE_REGEX = /[;{}<>]|url\s*\(|expression\s*\(|@import|javascript:/i;
const UNSAFE_CUSTOM_CSS_PATTERNS = [
  { regex: /<\/\s*style/i, reason: '自定义 CSS 不允许包含 </style> 标签闭合序列' },
  { regex: /<\s*script/i, reason: '自定义 CSS 不允许包含 <script> 标签' },
  { regex: /javascript\s*:/i, reason: '自定义 CSS 不允许包含 javascript: 协议' },
  { regex: /expression\s*\(/i, reason: '自定义 CSS 不允许包含 expression() 表达式' },
  { regex: /-moz-binding\s*:/i, reason: '自定义 CSS 不允许包含 -moz-binding 属性' },
  { regex: /behavior\s*:/i, reason: '自定义 CSS 不允许包含 behavior 属性' },
  {
    regex: /@import\b/i,
    reason: '自定义 CSS 不允许使用 @import，如需外部字体请使用「自定义字体 CSS URL」配置项',
  },
];

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateSafeUrl(raw, { allowRelative = true, allowHttp = false, maxLength = 512 } = {}) {
  if (typeof raw !== 'string') {
    return { valid: false, error: 'URL 必须为字符串' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: true, value: '' };
  }
  if (trimmed.length > maxLength) {
    return { valid: false, error: `URL 长度不能超过 ${maxLength} 个字符` };
  }
  if (/[\s\u0000-\u001f\u007f"'<>]/.test(trimmed)) {
    return { valid: false, error: 'URL 包含非法空白或特殊字符' };
  }

  if (trimmed.startsWith('/')) {
    if (!allowRelative || trimmed.startsWith('//')) {
      return { valid: false, error: '不支持以 // 开头的协议相对路径' };
    }
    return { valid: true, value: trimmed };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'URL 格式无效' };
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol === 'https:' || (allowHttp && protocol === 'http:')) {
    return { valid: true, value: parsed.toString() };
  }

  return {
    valid: false,
    error: allowHttp
      ? '仅支持站内路径、https:// 或 http:// 链接'
      : '仅支持站内路径或 https:// 链接',
  };
}

function validateOverridesMap(raw, label) {
  if (raw === undefined || raw === null) {
    return { valid: true, value: {} };
  }
  if (!isPlainObject(raw)) {
    return { valid: false, error: `${label} 必须为键值对象` };
  }
  const normalized = {};
  for (const [tokenKey, tokenVal] of Object.entries(raw)) {
    if (!ALLOWED_TOKEN_OVERRIDE_KEYS.has(tokenKey)) {
      return { valid: false, error: `${label} 包含不受支持的 CSS 变量: ${tokenKey}` };
    }
    if (tokenVal === '' || tokenVal === null || tokenVal === undefined) {
      continue;
    }
    if (typeof tokenVal !== 'string') {
      return { valid: false, error: `${label}.${tokenKey} 必须为字符串` };
    }
    const trimmed = tokenVal.trim();
    if (!trimmed) continue;
    if (trimmed.length > 80) {
      return { valid: false, error: `${label}.${tokenKey} 长度不能超过 80 个字符` };
    }
    if (UNSAFE_CSS_VALUE_REGEX.test(trimmed)) {
      return { valid: false, error: `${label}.${tokenKey} 包含不安全的 CSS 内容` };
    }
    normalized[tokenKey] = trimmed;
  }
  return { valid: true, value: normalized };
}

function validateLinkList(rawList, maxItems, label) {
  if (rawList === undefined || rawList === null) {
    return { valid: true, value: [] };
  }
  if (!Array.isArray(rawList)) {
    return { valid: false, error: `${label} 必须为数组` };
  }
  if (rawList.length > maxItems) {
    return { valid: false, error: `${label} 最多支持 ${maxItems} 项` };
  }
  const normalized = [];
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    if (!isPlainObject(item)) {
      return { valid: false, error: `${label}[${i}] 必须为对象` };
    }
    const text = String(item.label ?? '').trim();
    const rawHref = String(item.href ?? '').trim();
    if (!text && !rawHref) continue;
    if (!text || text.length > 32) {
      return { valid: false, error: `${label}[${i}] 名称不能为空且不超过 32 字符` };
    }
    const hrefCheck = validateSafeUrl(rawHref, {
      allowRelative: true,
      allowHttp: true,
      maxLength: 300,
    });
    if (!hrefCheck.valid || !hrefCheck.value) {
      return {
        valid: false,
        error: `${label}[${i}] 链接无效: ${hrefCheck.error || '不能为空'}`,
      };
    }
    normalized.push({
      label: text,
      href: hrefCheck.value,
      external: Boolean(item.external),
    });
  }
  return { valid: true, value: normalized };
}

/**
 * 校验并规范化站点主题外观配置
 * @param {unknown} raw
 * @returns {{ valid: true, value: object } | { valid: false, error: string }}
 */
export function validateSiteThemeConfig(raw) {
  if (!isPlainObject(raw)) {
    return { valid: false, error: '主题配置必须为 JSON 对象' };
  }

  const preset = raw.preset ?? DEFAULT_SITE_THEME_CONFIG.preset;
  if (!VALID_PRESETS.includes(preset)) {
    return { valid: false, error: `无效的主题预设: ${preset}` };
  }

  const defaultColorMode = raw.defaultColorMode ?? DEFAULT_SITE_THEME_CONFIG.defaultColorMode;
  if (!VALID_COLOR_MODES.includes(defaultColorMode)) {
    return { valid: false, error: `无效的默认颜色模式: ${defaultColorMode}` };
  }

  const allowUserThemeSwitch =
    raw.allowUserThemeSwitch !== undefined
      ? Boolean(raw.allowUserThemeSwitch)
      : DEFAULT_SITE_THEME_CONFIG.allowUserThemeSwitch;

  const allowUserColorModeSwitch =
    raw.allowUserColorModeSwitch !== undefined
      ? Boolean(raw.allowUserColorModeSwitch)
      : DEFAULT_SITE_THEME_CONFIG.allowUserColorModeSwitch;

  const allowUserFontSizeSwitch =
    raw.allowUserFontSizeSwitch !== undefined
      ? Boolean(raw.allowUserFontSizeSwitch)
      : DEFAULT_SITE_THEME_CONFIG.allowUserFontSizeSwitch;

  // 自定义品牌色与 Token 覆盖
  const rawCustomColors = isPlainObject(raw.customColors) ? raw.customColors : {};
  const primary = String(
    rawCustomColors.primary ?? DEFAULT_SITE_THEME_CONFIG.customColors.primary
  ).trim();
  if (!HEX_COLOR_REGEX.test(primary)) {
    return { valid: false, error: '品牌主色必须为 6 位 HEX 色值（例如 #2563eb）' };
  }

  const neutral = rawCustomColors.neutral ?? DEFAULT_SITE_THEME_CONFIG.customColors.neutral;
  if (!VALID_NEUTRALS.includes(neutral)) {
    return { valid: false, error: `无效的中性色倾向: ${neutral}` };
  }

  const rawOverrides = isPlainObject(rawCustomColors.overrides) ? rawCustomColors.overrides : {};
  const lightOverrides = validateOverridesMap(rawOverrides.light, 'customColors.overrides.light');
  if (!lightOverrides.valid) return lightOverrides;
  const darkOverrides = validateOverridesMap(rawOverrides.dark, 'customColors.overrides.dark');
  if (!darkOverrides.valid) return darkOverrides;

  // 几何、材质、纹理与排版
  const radius = raw.radius ?? DEFAULT_SITE_THEME_CONFIG.radius;
  if (!VALID_RADII.includes(radius)) {
    return { valid: false, error: `无效的圆角风格: ${radius}` };
  }

  const containerWidth = raw.containerWidth ?? DEFAULT_SITE_THEME_CONFIG.containerWidth;
  if (!VALID_CONTAINER_WIDTHS.includes(containerWidth)) {
    return { valid: false, error: `无效的容器宽度: ${containerWidth}` };
  }

  const fontFamily = raw.fontFamily ?? DEFAULT_SITE_THEME_CONFIG.fontFamily;
  if (!VALID_FONT_FAMILIES.includes(fontFamily)) {
    return { valid: false, error: `无效的字体预设: ${fontFamily}` };
  }

  const surfaceStyle = raw.surfaceStyle ?? DEFAULT_SITE_THEME_CONFIG.surfaceStyle;
  if (!VALID_SURFACE_STYLES.includes(surfaceStyle)) {
    return { valid: false, error: `无效的卡片材质风格: ${surfaceStyle}` };
  }

  const backgroundPattern = raw.backgroundPattern ?? DEFAULT_SITE_THEME_CONFIG.backgroundPattern;
  if (!VALID_BACKGROUND_PATTERNS.includes(backgroundPattern)) {
    return { valid: false, error: `无效的背景纹理: ${backgroundPattern}` };
  }

  const customFontUrlCheck = validateSafeUrl(raw.customFontUrl ?? '', {
    allowRelative: true,
    allowHttp: false,
    maxLength: 512,
  });
  if (!customFontUrlCheck.valid) {
    return { valid: false, error: `自定义字体 CSS URL 无效: ${customFontUrlCheck.error}` };
  }

  const customFontFamily = String(raw.customFontFamily ?? '').trim();
  if (customFontFamily.length > 120 || /[;{}<>]/.test(customFontFamily)) {
    return { valid: false, error: '自定义字体名称格式无效或过长（最多 120 字符）' };
  }

  // 布局预设
  const rawLayout = isPlainObject(raw.layout) ? raw.layout : {};
  const navPosition = rawLayout.navPosition ?? DEFAULT_SITE_THEME_CONFIG.layout.navPosition;
  if (!VALID_NAV_POSITIONS.includes(navPosition)) {
    return { valid: false, error: `无效的导航位置: ${navPosition}` };
  }

  const topicListStyle =
    rawLayout.topicListStyle ?? DEFAULT_SITE_THEME_CONFIG.layout.topicListStyle;
  if (!VALID_TOPIC_LIST_STYLES.includes(topicListStyle)) {
    return { valid: false, error: `无效的话题列表形态: ${topicListStyle}` };
  }

  const headerStyle = rawLayout.headerStyle ?? DEFAULT_SITE_THEME_CONFIG.layout.headerStyle;
  if (!VALID_HEADER_STYLES.includes(headerStyle)) {
    return { valid: false, error: `无效的顶栏样式: ${headerStyle}` };
  }

  const showRightSidebar =
    rawLayout.showRightSidebar !== undefined
      ? Boolean(rawLayout.showRightSidebar)
      : DEFAULT_SITE_THEME_CONFIG.layout.showRightSidebar;

  const showTopicThumbnails =
    rawLayout.showTopicThumbnails !== undefined
      ? Boolean(rawLayout.showTopicThumbnails)
      : DEFAULT_SITE_THEME_CONFIG.layout.showTopicThumbnails;

  const showHomeCategories =
    rawLayout.showHomeCategories !== undefined
      ? Boolean(rawLayout.showHomeCategories)
      : DEFAULT_SITE_THEME_CONFIG.layout.showHomeCategories;

  // 顶部全局公告条
  const rawAnnouncement = isPlainObject(raw.announcement) ? raw.announcement : {};
  const announcementEnabled = Boolean(rawAnnouncement.enabled);
  const announcementText = String(rawAnnouncement.text ?? '').trim();
  if (announcementText.length > 200) {
    return { valid: false, error: '顶部公告内容不能超过 200 个字符' };
  }
  const announcementHrefCheck = validateSafeUrl(rawAnnouncement.href ?? '', {
    allowRelative: true,
    allowHttp: true,
    maxLength: 300,
  });
  if (!announcementHrefCheck.valid) {
    return { valid: false, error: `顶部公告链接无效: ${announcementHrefCheck.error}` };
  }
  const announcementStyle =
    rawAnnouncement.style ?? DEFAULT_SITE_THEME_CONFIG.announcement.style;
  if (!VALID_ANNOUNCEMENT_STYLES.includes(announcementStyle)) {
    return { valid: false, error: `无效的顶部公告样式: ${announcementStyle}` };
  }

  // 首页欢迎横幅
  const rawHero = isPlainObject(raw.hero) ? raw.hero : {};
  const heroEnabled = Boolean(rawHero.enabled);
  const heroTitle = String(rawHero.title ?? '').trim();
  const heroSubtitle = String(rawHero.subtitle ?? '').trim();
  const heroCtaText = String(rawHero.ctaText ?? '').trim();
  if (heroTitle.length > 120) {
    return { valid: false, error: '欢迎横幅标题不能超过 120 个字符' };
  }
  if (heroSubtitle.length > 300) {
    return { valid: false, error: '欢迎横幅副标题不能超过 300 个字符' };
  }
  if (heroCtaText.length > 40) {
    return { valid: false, error: '欢迎横幅按钮文案不能超过 40 个字符' };
  }

  const heroCtaHrefCheck = validateSafeUrl(
    rawHero.ctaHref ?? DEFAULT_SITE_THEME_CONFIG.hero.ctaHref,
    { allowRelative: true, allowHttp: true, maxLength: 300 }
  );
  if (!heroCtaHrefCheck.valid) {
    return { valid: false, error: `欢迎横幅按钮链接无效: ${heroCtaHrefCheck.error}` };
  }

  const heroAlign = rawHero.align ?? DEFAULT_SITE_THEME_CONFIG.hero.align;
  if (!VALID_HERO_ALIGNS.includes(heroAlign)) {
    return { valid: false, error: `无效的横幅对齐方式: ${heroAlign}` };
  }

  const heroStyle = rawHero.style ?? DEFAULT_SITE_THEME_CONFIG.hero.style;
  if (!VALID_HERO_STYLES.includes(heroStyle)) {
    return { valid: false, error: `无效的横幅风格: ${heroStyle}` };
  }

  // 自定义导航链接
  const rawNav = isPlainObject(raw.navigation) ? raw.navigation : {};
  const customLinksCheck = validateLinkList(
    rawNav.customLinks,
    MAX_CUSTOM_NAV_LINKS,
    '自定义导航链接'
  );
  if (!customLinksCheck.valid) return customLinksCheck;

  // 结构化页脚配置
  const rawFooter = isPlainObject(raw.footer) ? raw.footer : {};
  const footerStyle = rawFooter.style ?? DEFAULT_SITE_THEME_CONFIG.footer.style;
  if (!VALID_FOOTER_STYLES.includes(footerStyle)) {
    return { valid: false, error: `无效的页脚形态: ${footerStyle}` };
  }
  const footerTagline = String(rawFooter.tagline ?? '').trim();
  if (footerTagline.length > 200) {
    return { valid: false, error: '页脚品牌简介不能超过 200 个字符' };
  }
  const footerShowPoweredBy =
    rawFooter.showPoweredBy !== undefined
      ? Boolean(rawFooter.showPoweredBy)
      : DEFAULT_SITE_THEME_CONFIG.footer.showPoweredBy;
  const footerShowDefaultLinks =
    rawFooter.showDefaultLinks !== undefined
      ? Boolean(rawFooter.showDefaultLinks)
      : DEFAULT_SITE_THEME_CONFIG.footer.showDefaultLinks;
  const footerLinksCheck = validateLinkList(
    rawFooter.links,
    MAX_FOOTER_LINKS,
    '页脚单行链接',
  );
  if (!footerLinksCheck.valid) return footerLinksCheck;

  const rawFooterCols = rawFooter.columns ?? [];
  if (!Array.isArray(rawFooterCols)) {
    return { valid: false, error: '页脚链接列必须为数组' };
  }
  if (rawFooterCols.length > MAX_FOOTER_COLUMNS) {
    return { valid: false, error: `页脚最多支持 ${MAX_FOOTER_COLUMNS} 列链接` };
  }
  const footerColumns = [];
  for (let i = 0; i < rawFooterCols.length; i++) {
    const col = rawFooterCols[i];
    if (!isPlainObject(col)) {
      return { valid: false, error: `页脚第 ${i + 1} 列格式无效` };
    }
    const title = String(col.title ?? '').trim();
    if (title.length > 32) {
      return { valid: false, error: `页脚第 ${i + 1} 列标题不能超过 32 个字符` };
    }
    const linksCheck = validateLinkList(
      col.links,
      MAX_FOOTER_LINKS_PER_COLUMN,
      `页脚第 ${i + 1} 列链接`
    );
    if (!linksCheck.valid) return linksCheck;
    if (!title && linksCheck.value.length === 0) continue;
    footerColumns.push({
      title: title || `链接 ${i + 1}`,
      links: linksCheck.value,
    });
  }

  // 自定义 CSS 安全检查
  const customCss = typeof raw.customCss === 'string' ? raw.customCss : '';
  if (customCss.length > MAX_CUSTOM_CSS_LENGTH) {
    return { valid: false, error: `自定义 CSS 长度不能超过 ${MAX_CUSTOM_CSS_LENGTH} 字符` };
  }
  for (const { regex, reason } of UNSAFE_CUSTOM_CSS_PATTERNS) {
    if (regex.test(customCss)) {
      return { valid: false, error: reason };
    }
  }

  return {
    valid: true,
    value: {
      version: 2,
      preset,
      defaultColorMode,
      allowUserThemeSwitch,
      allowUserColorModeSwitch,
      allowUserFontSizeSwitch,
      customColors: {
        primary: primary.toLowerCase(),
        neutral,
        overrides: {
          light: lightOverrides.value,
          dark: darkOverrides.value,
        },
      },
      radius,
      containerWidth,
      fontFamily,
      customFontUrl: customFontUrlCheck.value,
      customFontFamily,
      surfaceStyle,
      backgroundPattern,
      layout: {
        navPosition,
        topicListStyle,
        showRightSidebar,
        showTopicThumbnails,
        showHomeCategories,
        headerStyle,
      },
      announcement: {
        enabled: announcementEnabled,
        text: announcementText,
        href: announcementHrefCheck.value,
        style: announcementStyle,
      },
      hero: {
        enabled: heroEnabled,
        title: heroTitle,
        subtitle: heroSubtitle,
        ctaText: heroCtaText,
        ctaHref: heroCtaHrefCheck.value || '/create',
        align: heroAlign,
        style: heroStyle,
      },
      navigation: {
        customLinks: customLinksCheck.value,
      },
      footer: {
        style: footerStyle,
        tagline: footerTagline,
        showPoweredBy: footerShowPoweredBy,
        showDefaultLinks: footerShowDefaultLinks,
        links: footerLinksCheck.value,
        columns: footerColumns,
      },
      customCss,
    },
  };
}
