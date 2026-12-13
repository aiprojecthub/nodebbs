/**
 * 前台主题 CSS 编译器与安全作用域包裹器
 *
 * 铁律：所有站长自定义 Token 与 CSS 必须严格限定在 `html[data-surface="forum"]` 作用域下，
 * 保证 Radix/Vaul Portal（挂载于 body 下）正常继承前台样式，同时 100% 不污染管理后台 `/dashboard`。
 */

import {
  RADIUS_OPTIONS,
  CONTAINER_WIDTH_OPTIONS,
  FONT_FAMILY_OPTIONS,
  normalizeSiteThemeConfig,
} from '@/lib/theme/schema';
import { deriveCustomThemeTokens } from '@/lib/theme/oklch';

export const FORUM_SURFACE_SELECTOR = 'html[data-surface="forum"]';
export const FORUM_SURFACE_DARK_SELECTOR = 'html[data-surface="forum"].dark';

// 自定义品牌色板选择器：不泄漏到暗色模式，且在访客切换 4 套内置色板时自动让位
const CUSTOM_BRAND_LIGHT_SELECTOR =
  'html[data-surface="forum"]:not(.dark):not(.ocean):not(.forest):not(.paper):not(.nord)';
const CUSTOM_BRAND_DARK_SELECTOR =
  'html[data-surface="forum"].dark:not(.ocean):not(.forest):not(.paper):not(.nord)';

// 显式 Token 覆盖选择器（如 shadcn 导入）：高于 4 套预设特异性，且严格区分浅/深模式避免泄漏
const TOKEN_OVERRIDE_LIGHT_SELECTOR =
  'html[data-surface="forum"][data-surface="forum"]:not(.dark)';
const TOKEN_OVERRIDE_DARK_SELECTOR =
  'html[data-surface="forum"][data-surface="forum"].dark';

// 仅这些定义型 @ 规则不匹配 DOM 元素，可安全原样保留；其余所有块级 @ 规则一律递归加作用域
const AT_RULE_UNSCOPED = /^@(?:keyframes|-webkit-keyframes|font-face|property|counter-style|charset|namespace)\b/i;

function sanitizeCssText(rawCss) {
  if (typeof rawCss !== 'string' || !rawCss.trim()) return '';
  return rawCss
    .replace(/<\/\s*style/gi, '')
    .replace(/<\s*script/gi, '')
    .replace(/@import\b[^;]*;?/gi, '')
    .replace(/expression\s*\(/gi, '')
    .replace(/javascript\s*:/gi, '');
}

function prefixSingleSelector(rawSelector) {
  const sel = rawSelector.trim();
  if (!sel) return '';

  // 严禁任何针对管理后台或非 forum surface 的选择器逃逸
  if (/data-surface\s*(?:[~|^$*]?=\s*['"]?(?!forum['"\s\]])|])/i.test(sel)) {
    return '';
  }

  // 若用户已显式以 html[data-surface="forum"] 开头且未夹带其他 surface，直接放行
  if (/^html\[data-surface=["']?forum["']?\]/i.test(sel)) {
    return sel;
  }

  // 移除零散的 [data-surface=...] 防止绕过，统一由前缀重新锚定到 forum
  const cleaned = sel.replace(/\[\s*data-surface[^\]]*\]/gi, '').trim();
  if (!cleaned) return '';

  // :root / html 类选择器直接映射到 html[data-surface="forum"]
  if (/^:root\b/i.test(cleaned)) {
    return cleaned.replace(/^:root\b/i, FORUM_SURFACE_SELECTOR);
  }
  if (/^html\b/i.test(cleaned)) {
    return cleaned.replace(/^html\b/i, FORUM_SURFACE_SELECTOR);
  }

  // .dark 开头的规则需要合并到 html[data-surface="forum"].dark
  if (/^\.dark(?=$|[\s.:#\[>+~])/.test(cleaned)) {
    return `${FORUM_SURFACE_SELECTOR}${cleaned}`;
  }

  return `${FORUM_SURFACE_SELECTOR} ${cleaned}`;
}

function prefixSelectorList(selectorText) {
  // 按顶级逗号拆分（忽略括号与方括号内的逗号，如 :is(a, b) / [attr="a,b"]）
  const parts = [];
  let current = '';
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote = '';

  for (let i = 0; i < selectorText.length; i++) {
    const ch = selectorText[i];
    if (quote) {
      current += ch;
      if (ch === quote && selectorText[i - 1] !== '\\') quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === '(') {
      parenDepth++;
      current += ch;
    } else if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      current += ch;
    } else if (ch === '[') {
      bracketDepth++;
      current += ch;
    } else if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      current += ch;
    } else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      parts.push(prefixSingleSelector(current));
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) {
    parts.push(prefixSingleSelector(current));
  }
  return parts.filter(Boolean).join(', ');
}

function scopeCssBlock(css) {
  let out = '';
  let i = 0;
  const len = css.length;

  const skipWhitespaceAndComments = () => {
    while (i < len) {
      if (/\s/.test(css[i])) {
        i++;
      } else if (css[i] === '/' && css[i + 1] === '*') {
        const end = css.indexOf('*/', i + 2);
        i = end === -1 ? len : end + 2;
      } else {
        break;
      }
    }
  };

  const readBalancedBlock = () => {
    // 进入时 css[i] === '{'
    let depth = 0;
    let quote = '';
    const start = i + 1;
    while (i < len) {
      const ch = css[i];
      if (quote) {
        if (ch === quote && css[i - 1] !== '\\') quote = '';
        i++;
        continue;
      }
      if (ch === '/' && css[i + 1] === '*') {
        const end = css.indexOf('*/', i + 2);
        i = end === -1 ? len : end + 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const inner = css.slice(start, i);
          i++; // 跳过闭合 }
          return inner;
        }
      }
      i++;
    }
    return css.slice(start);
  };

  while (i < len) {
    skipWhitespaceAndComments();
    if (i >= len) break;

    const preludeStart = i;
    let quote = '';
    let foundBrace = false;
    let foundSemi = false;

    while (i < len) {
      const ch = css[i];
      if (quote) {
        if (ch === quote && css[i - 1] !== '\\') quote = '';
        i++;
        continue;
      }
      if (ch === '/' && css[i + 1] === '*') {
        const end = css.indexOf('*/', i + 2);
        i = end === -1 ? len : end + 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        i++;
      } else if (ch === '{') {
        foundBrace = true;
        break;
      } else if (ch === ';') {
        foundSemi = true;
        break;
      } else {
        i++;
      }
    }

    const prelude = css.slice(preludeStart, i).trim();

    if (foundSemi) {
      i++; // 跳过 ;
      // 忽略零散非法声明或顶层 @statement（如 @layer base; 保留）
      if (/^@layer\b/i.test(prelude)) {
        out += `${prelude};\n`;
      }
      continue;
    }

    if (!foundBrace) break;

    const inner = readBalancedBlock();
    if (!prelude) continue;

    if (prelude.startsWith('@')) {
      if (AT_RULE_UNSCOPED.test(prelude)) {
        out += `${prelude} {\n${inner}\n}\n`;
      } else {
        // 包含 @media / @supports / @container / @layer / @scope / @starting-style 等全部递归限定作用域
        const scopedInner = scopeCssBlock(inner);
        if (scopedInner.trim()) {
          out += `${prelude} {\n${scopedInner}}\n`;
        }
      }
    } else {
      const scopedSelector = prefixSelectorList(prelude);
      if (scopedSelector) {
        out += `${scopedSelector} {\n${inner}\n}\n`;
      }
    }
  }

  return out;
}

/**
 * 将站长自定义 CSS 净化并限定在 html[data-surface="forum"] 作用域内
 * @param {string} rawCss
 * @returns {string}
 */
export function scopeForumCss(rawCss) {
  const safe = sanitizeCssText(rawCss);
  if (!safe.trim()) return '';
  return scopeCssBlock(safe);
}

function formatDeclBlock(selector, varsMap) {
  const entries = Object.entries(varsMap).filter(
    ([, val]) => typeof val === 'string' && val.trim() !== ''
  );
  if (entries.length === 0) return '';
  const body = entries.map(([k, v]) => `  ${k}: ${v};`).join('\n');
  return `${selector} {\n${body}\n}`;
}

function buildSurfaceStyleCss(surfaceStyle) {
  if (surfaceStyle === 'elevated') {
    return [
      `${FORUM_SURFACE_SELECTOR} .card-base, ${FORUM_SURFACE_SELECTOR} .content-card {`,
      '  box-shadow: 0 1px 2px color-mix(in oklch, var(--foreground) 5%, transparent), 0 6px 18px -6px color-mix(in oklch, var(--foreground) 7%, transparent);',
      '  border-color: color-mix(in oklch, var(--border) 70%, transparent);',
      '}',
      `${FORUM_SURFACE_DARK_SELECTOR} .card-base, ${FORUM_SURFACE_DARK_SELECTOR} .content-card {`,
      '  box-shadow: 0 2px 12px -4px oklch(0 0 0 / 0.45), inset 0 1px 0 oklch(1 0 0 / 0.04);',
      '}',
    ].join('\n');
  }

  if (surfaceStyle === 'bordered') {
    return [
      `${FORUM_SURFACE_SELECTOR} .card-base, ${FORUM_SURFACE_SELECTOR} .content-card {`,
      '  border-width: 1.5px;',
      '  border-color: color-mix(in oklch, var(--foreground) 22%, var(--border));',
      '  box-shadow: 2px 2px 0 0 color-mix(in oklch, var(--foreground) 10%, transparent);',
      '}',
      `${FORUM_SURFACE_DARK_SELECTOR} .card-base, ${FORUM_SURFACE_DARK_SELECTOR} .content-card {`,
      '  border-color: color-mix(in oklch, var(--foreground) 24%, var(--border));',
      '  box-shadow: 2px 2px 0 0 oklch(0 0 0 / 0.55);',
      '}',
    ].join('\n');
  }

  if (surfaceStyle === 'glass') {
    return [
      `${FORUM_SURFACE_SELECTOR} .card-base, ${FORUM_SURFACE_SELECTOR} .content-card {`,
      '  background-color: color-mix(in oklch, var(--card) 78%, transparent);',
      '  backdrop-filter: blur(12px);',
      '  -webkit-backdrop-filter: blur(12px);',
      '  border-color: color-mix(in oklch, var(--border) 65%, transparent);',
      '  box-shadow: 0 4px 20px -8px color-mix(in oklch, var(--foreground) 8%, transparent);',
      '}',
    ].join('\n');
  }

  return '';
}

function buildBackgroundPatternCss(pattern) {
  let patternDecls = null;

  if (pattern === 'dots') {
    patternDecls = [
      '  background-image: radial-gradient(color-mix(in oklch, var(--foreground) 12%, transparent) 1px, transparent 1px);',
      '  background-size: 20px 20px;',
    ];
  } else if (pattern === 'grid') {
    patternDecls = [
      '  background-image: linear-gradient(to right, color-mix(in oklch, var(--border) 55%, transparent) 1px, transparent 1px), linear-gradient(to bottom, color-mix(in oklch, var(--border) 55%, transparent) 1px, transparent 1px);',
      '  background-size: 32px 32px;',
    ];
  } else if (pattern === 'gradient') {
    patternDecls = [
      '  background-image: radial-gradient(ellipse 80% 420px at 50% -80px, color-mix(in oklch, var(--primary) 13%, transparent), transparent 70%);',
      '  background-repeat: no-repeat;',
    ];
  }

  if (!patternDecls) {
    return '';
  }

  // 使用独立固定伪元素层而非 background-attachment: fixed，兼容 iOS Safari 且避免滚动重绘掉帧
  return [
    `${FORUM_SURFACE_SELECTOR} [data-nb="app-shell"] {`,
    '  position: relative;',
    '  isolation: isolate;',
    '}',
    `${FORUM_SURFACE_SELECTOR} [data-nb="app-shell"]::before {`,
    '  content: "";',
    '  position: fixed;',
    '  inset: 0;',
    '  z-index: -1;',
    '  pointer-events: none;',
    ...patternDecls,
    '}',
  ].join('\n');
}

/**
 * 编译站点前台主题配置为两段 CSS：
 * - tokensCss: 品牌色板、圆角、容器宽度、字体、表面材质、背景纹理、Token 覆写
 * - customCss: 作用域隔离后的站长自定义 CSS（可被 ?safe_theme=1 独立关闭）
 *
 * @param {unknown} rawConfig
 * @returns {{ tokensCss: string, customCss: string, customFontUrl: string }}
 */
export function compileSiteThemeCss(rawConfig) {
  const config = normalizeSiteThemeConfig(rawConfig);
  const baseVars = {};
  const customBrandLightVars = {};
  const customBrandDarkVars = {};
  const overrideLightVars = { ...(config.customColors.overrides.light || {}) };
  const overrideDarkVars = { ...(config.customColors.overrides.dark || {}) };

  // 1. 圆角（跨浅/深模式与所有预设通用）
  const radiusOpt = RADIUS_OPTIONS.find((o) => o.value === config.radius);
  if (radiusOpt) {
    baseVars['--radius'] = radiusOpt.cssValue;
  }

  // 2. 前台容器最大宽度
  const widthOpt = CONTAINER_WIDTH_OPTIONS.find((o) => o.value === config.containerWidth);
  if (widthOpt) {
    baseVars['--forum-container-max-width'] = widthOpt.cssValue;
  }

  // 3. 字体族（映射 --site-font-sans，供 Tailwind v4 @theme inline 的 --font-sans 动态读取）
  if (config.fontFamily === 'custom' && config.customFontFamily) {
    baseVars['--site-font-sans'] = `${config.customFontFamily}, -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", system-ui, sans-serif`;
  } else if (config.fontFamily !== 'system') {
    const fontOpt = FONT_FAMILY_OPTIONS.find((o) => o.value === config.fontFamily);
    if (fontOpt?.cssValue) {
      baseVars['--site-font-sans'] = fontOpt.cssValue;
    }
  }

  // 4. 自定义品牌色自动派生（preset === 'custom'，严格隔离浅/深色并允许访客切换其他预设时覆盖）
  if (config.preset === 'custom') {
    const derived = deriveCustomThemeTokens(
      config.customColors.primary,
      config.customColors.neutral
    );
    Object.assign(customBrandLightVars, derived.light);
    Object.assign(customBrandDarkVars, derived.dark);
  }

  const tokenBlocks = [
    formatDeclBlock(FORUM_SURFACE_SELECTOR, baseVars),
    formatDeclBlock(CUSTOM_BRAND_LIGHT_SELECTOR, customBrandLightVars),
    formatDeclBlock(CUSTOM_BRAND_DARK_SELECTOR, customBrandDarkVars),
    formatDeclBlock(TOKEN_OVERRIDE_LIGHT_SELECTOR, overrideLightVars),
    formatDeclBlock(TOKEN_OVERRIDE_DARK_SELECTOR, overrideDarkVars),
    buildSurfaceStyleCss(config.surfaceStyle),
    buildBackgroundPatternCss(config.backgroundPattern),
  ].filter(Boolean);

  const tokensCss = tokenBlocks.join('\n\n');
  const customCss = scopeForumCss(config.customCss);

  return {
    tokensCss,
    customCss,
    customFontUrl: config.fontFamily === 'custom' ? config.customFontUrl : '',
  };
}
