/**
 * OKLCH 色彩空间数学转换与自动主题色板派生（零外部依赖）
 * 基于 Björn Ottosson 标准 OKLab/OKLCH 矩阵，并内建 WCAG 对比度评估。
 */

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function round(v, digits = 3) {
  const factor = 10 ** digits;
  return Math.round(v * factor) / factor;
}

function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function hexToRgb(hex) {
  const normalized = String(hex || '#2563eb').replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    return { r: 37 / 255, g: 99 / 255, b: 235 / 255 };
  }
  return {
    r: parseInt(normalized.slice(0, 2), 16) / 255,
    g: parseInt(normalized.slice(2, 4), 16) / 255,
    b: parseInt(normalized.slice(4, 6), 16) / 255,
  };
}

export function hexToOklch(hex) {
  const { r, g, b } = hexToRgb(hex);
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bLab = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;

  const C = Math.sqrt(a * a + bLab * bLab);
  let H = (Math.atan2(bLab, a) * 180) / Math.PI;
  if (H < 0) H += 360;

  return { L: clamp(L, 0, 1), C, H: Number.isFinite(H) ? H : 0 };
}

export function oklchToLinearRgb(L, C, H) {
  const hRad = (H * Math.PI) / 180;
  const a = C * Math.cos(hRad);
  const b = C * Math.sin(hRad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  return {
    r: +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    b: -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  };
}

/**
 * 将给定 (L, C, H) 裁剪到 sRGB 色域内，避免非 P3 屏幕色偏
 */
function fitChromaToSrgb(L, C, H) {
  let lo = 0;
  let hi = Math.max(0, C);
  const inGamut = (c) => {
    const { r, g, b } = oklchToLinearRgb(L, c, H);
    return r >= -0.001 && r <= 1.001 && g >= -0.001 && g <= 1.001 && b >= -0.001 && b <= 1.001;
  };
  if (inGamut(hi)) return hi;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

export function formatOklch(L, C, H) {
  const safeL = round(clamp(L, 0, 1), 3);
  const safeC = round(fitChromaToSrgb(safeL, Math.max(0, C), H), 4);
  const safeH = safeC < 0.0005 ? 0 : round(((H % 360) + 360) % 360, 1);
  return `oklch(${safeL} ${safeC} ${safeH})`;
}

export function relativeLuminanceFromOklch(L, C, H) {
  const { r, g, b } = oklchToLinearRgb(L, fitChromaToSrgb(L, C, H), H);
  const lr = clamp(r, 0, 1);
  const lg = clamp(g, 0, 1);
  const lb = clamp(b, 0, 1);
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

export function contrastRatioOklch(a, b) {
  const lum1 = relativeLuminanceFromOklch(a.L, a.C, a.H);
  const lum2 = relativeLuminanceFromOklch(b.L, b.C, b.H);
  const lighter = Math.max(lum1, lum2);
  const darker = Math.min(lum1, lum2);
  return round((lighter + 0.05) / (darker + 0.05), 2);
}

const NEUTRAL_BASES = {
  zinc: {
    light: {
      '--background': 'oklch(0.985 0 0)',
      '--foreground': 'oklch(0.16 0 0)',
      '--card': 'oklch(1 0 0)',
      '--card-foreground': 'oklch(0.16 0 0)',
      '--popover': 'oklch(1 0 0)',
      '--popover-foreground': 'oklch(0.16 0 0)',
      '--secondary': 'oklch(0.955 0 0)',
      '--secondary-foreground': 'oklch(0.21 0 0)',
      '--muted': 'oklch(0.955 0 0)',
      '--muted-foreground': 'oklch(0.5 0 0)',
      '--destructive': 'oklch(0.55 0.205 26)',
      '--border': 'oklch(0.91 0 0)',
      '--input': 'oklch(0.89 0 0)',
      '--sidebar': 'oklch(0.99 0 0)',
      '--sidebar-foreground': 'oklch(0.16 0 0)',
      '--sidebar-accent': 'oklch(0.955 0 0)',
      '--sidebar-accent-foreground': 'oklch(0.21 0 0)',
      '--sidebar-border': 'oklch(0.91 0 0)',
    },
    dark: {
      '--background': 'oklch(0.185 0 0)',
      '--foreground': 'oklch(0.95 0 0)',
      '--card': 'oklch(0.23 0 0)',
      '--card-foreground': 'oklch(0.95 0 0)',
      '--popover': 'oklch(0.23 0 0)',
      '--popover-foreground': 'oklch(0.95 0 0)',
      '--secondary': 'oklch(0.285 0 0)',
      '--secondary-foreground': 'oklch(0.95 0 0)',
      '--muted': 'oklch(0.285 0 0)',
      '--muted-foreground': 'oklch(0.73 0 0)',
      '--destructive': 'oklch(0.71 0.175 22)',
      '--border': 'oklch(0.33 0 0)',
      '--input': 'oklch(0.355 0 0)',
      '--sidebar': 'oklch(0.21 0 0)',
      '--sidebar-foreground': 'oklch(0.95 0 0)',
      '--sidebar-accent': 'oklch(0.285 0 0)',
      '--sidebar-accent-foreground': 'oklch(0.95 0 0)',
      '--sidebar-border': 'oklch(0.33 0 0)',
    },
  },
  slate: {
    light: {
      '--background': 'oklch(0.974 0.006 248)',
      '--foreground': 'oklch(0.19 0.018 250)',
      '--card': 'oklch(1 0 0)',
      '--card-foreground': 'oklch(0.19 0.018 250)',
      '--popover': 'oklch(1 0 0)',
      '--popover-foreground': 'oklch(0.19 0.018 250)',
      '--secondary': 'oklch(0.945 0.014 248)',
      '--secondary-foreground': 'oklch(0.22 0.025 250)',
      '--muted': 'oklch(0.945 0.012 248)',
      '--muted-foreground': 'oklch(0.49 0.02 250)',
      '--destructive': 'oklch(0.55 0.205 25)',
      '--border': 'oklch(0.895 0.015 248)',
      '--input': 'oklch(0.875 0.016 248)',
      '--sidebar': 'oklch(0.988 0.004 248)',
      '--sidebar-foreground': 'oklch(0.19 0.018 250)',
      '--sidebar-accent': 'oklch(0.942 0.016 248)',
      '--sidebar-accent-foreground': 'oklch(0.22 0.025 250)',
      '--sidebar-border': 'oklch(0.895 0.015 248)',
    },
    dark: {
      '--background': 'oklch(0.19 0.015 252)',
      '--foreground': 'oklch(0.94 0.008 245)',
      '--card': 'oklch(0.235 0.018 252)',
      '--card-foreground': 'oklch(0.94 0.008 245)',
      '--popover': 'oklch(0.235 0.018 252)',
      '--popover-foreground': 'oklch(0.94 0.008 245)',
      '--secondary': 'oklch(0.29 0.022 252)',
      '--secondary-foreground': 'oklch(0.94 0.008 245)',
      '--muted': 'oklch(0.29 0.02 252)',
      '--muted-foreground': 'oklch(0.735 0.02 248)',
      '--destructive': 'oklch(0.71 0.17 22)',
      '--border': 'oklch(0.34 0.024 252)',
      '--input': 'oklch(0.365 0.026 252)',
      '--sidebar': 'oklch(0.215 0.016 252)',
      '--sidebar-foreground': 'oklch(0.94 0.008 245)',
      '--sidebar-accent': 'oklch(0.29 0.022 252)',
      '--sidebar-accent-foreground': 'oklch(0.94 0.008 245)',
      '--sidebar-border': 'oklch(0.34 0.024 252)',
    },
  },
  stone: {
    light: {
      '--background': 'oklch(0.966 0.012 82)',
      '--foreground': 'oklch(0.21 0.02 58)',
      '--card': 'oklch(0.994 0.005 82)',
      '--card-foreground': 'oklch(0.21 0.02 58)',
      '--popover': 'oklch(0.994 0.005 82)',
      '--popover-foreground': 'oklch(0.21 0.02 58)',
      '--secondary': 'oklch(0.935 0.016 80)',
      '--secondary-foreground': 'oklch(0.24 0.025 58)',
      '--muted': 'oklch(0.935 0.014 80)',
      '--muted-foreground': 'oklch(0.475 0.024 65)',
      '--destructive': 'oklch(0.54 0.195 22)',
      '--border': 'oklch(0.885 0.018 78)',
      '--input': 'oklch(0.865 0.02 78)',
      '--sidebar': 'oklch(0.98 0.008 82)',
      '--sidebar-foreground': 'oklch(0.21 0.02 58)',
      '--sidebar-accent': 'oklch(0.935 0.016 80)',
      '--sidebar-accent-foreground': 'oklch(0.24 0.025 58)',
      '--sidebar-border': 'oklch(0.885 0.018 78)',
    },
    dark: {
      '--background': 'oklch(0.195 0.012 62)',
      '--foreground': 'oklch(0.938 0.01 80)',
      '--card': 'oklch(0.24 0.014 62)',
      '--card-foreground': 'oklch(0.938 0.01 80)',
      '--popover': 'oklch(0.24 0.014 62)',
      '--popover-foreground': 'oklch(0.938 0.01 80)',
      '--secondary': 'oklch(0.295 0.018 62)',
      '--secondary-foreground': 'oklch(0.938 0.01 80)',
      '--muted': 'oklch(0.295 0.016 62)',
      '--muted-foreground': 'oklch(0.735 0.018 72)',
      '--destructive': 'oklch(0.71 0.17 22)',
      '--border': 'oklch(0.345 0.02 64)',
      '--input': 'oklch(0.37 0.022 64)',
      '--sidebar': 'oklch(0.22 0.013 62)',
      '--sidebar-foreground': 'oklch(0.938 0.01 80)',
      '--sidebar-accent': 'oklch(0.295 0.018 62)',
      '--sidebar-accent-foreground': 'oklch(0.938 0.01 80)',
      '--sidebar-border': 'oklch(0.345 0.02 64)',
    },
  },
  sage: {
    light: {
      '--background': 'oklch(0.974 0.007 154)',
      '--foreground': 'oklch(0.19 0.018 158)',
      '--card': 'oklch(0.998 0.002 154)',
      '--card-foreground': 'oklch(0.19 0.018 158)',
      '--popover': 'oklch(0.998 0.002 154)',
      '--popover-foreground': 'oklch(0.19 0.018 158)',
      '--secondary': 'oklch(0.942 0.014 154)',
      '--secondary-foreground': 'oklch(0.21 0.024 158)',
      '--muted': 'oklch(0.942 0.012 154)',
      '--muted-foreground': 'oklch(0.485 0.02 158)',
      '--destructive': 'oklch(0.55 0.2 25)',
      '--border': 'oklch(0.892 0.016 154)',
      '--input': 'oklch(0.872 0.018 154)',
      '--sidebar': 'oklch(0.986 0.005 154)',
      '--sidebar-foreground': 'oklch(0.19 0.018 158)',
      '--sidebar-accent': 'oklch(0.94 0.016 154)',
      '--sidebar-accent-foreground': 'oklch(0.21 0.024 158)',
      '--sidebar-border': 'oklch(0.892 0.016 154)',
    },
    dark: {
      '--background': 'oklch(0.19 0.014 160)',
      '--foreground': 'oklch(0.94 0.008 154)',
      '--card': 'oklch(0.235 0.017 160)',
      '--card-foreground': 'oklch(0.94 0.008 154)',
      '--popover': 'oklch(0.235 0.017 160)',
      '--popover-foreground': 'oklch(0.94 0.008 154)',
      '--secondary': 'oklch(0.29 0.021 160)',
      '--secondary-foreground': 'oklch(0.94 0.008 154)',
      '--muted': 'oklch(0.29 0.019 160)',
      '--muted-foreground': 'oklch(0.735 0.02 156)',
      '--destructive': 'oklch(0.71 0.17 22)',
      '--border': 'oklch(0.34 0.023 160)',
      '--input': 'oklch(0.365 0.025 160)',
      '--sidebar': 'oklch(0.215 0.015 160)',
      '--sidebar-foreground': 'oklch(0.94 0.008 154)',
      '--sidebar-accent': 'oklch(0.29 0.021 160)',
      '--sidebar-accent-foreground': 'oklch(0.94 0.008 154)',
      '--sidebar-border': 'oklch(0.34 0.023 160)',
    },
  },
};

/**
 * 基于单一品牌主色（HEX）+ 中性底调自动派生完整的浅/深色 OKLCH 主题色板
 * 并自动校正主按钮与背景的 WCAG AA 对比度
 */
export function deriveCustomThemeTokens(primaryHex = '#2563eb', neutralKey = 'zinc') {
  const base = NEUTRAL_BASES[neutralKey] || NEUTRAL_BASES.zinc;
  const raw = hexToOklch(primaryHex);
  const isAchromatic = raw.C < 0.015;

  // 浅色主色：自动校正明度 L 直至与白字对比度满足 WCAG AA (>= 4.5:1)，避免黄/青等高亮色相掉标
  let lightPrimaryL = isAchromatic
    ? clamp(raw.L, 0.18, 0.34)
    : clamp(raw.L, 0.43, 0.56);
  const lightPrimaryC = isAchromatic ? 0 : clamp(raw.C, 0.06, 0.21);
  const lightPrimaryFg = { L: 0.985, C: 0.003, H: raw.H };
  let lightPrimary = {
    L: lightPrimaryL,
    C: fitChromaToSrgb(lightPrimaryL, lightPrimaryC, raw.H),
    H: raw.H,
  };
  while (contrastRatioOklch(lightPrimary, lightPrimaryFg) < 4.5 && lightPrimaryL > 0.28) {
    lightPrimaryL = round(lightPrimaryL - 0.015, 3);
    lightPrimary = {
      L: lightPrimaryL,
      C: fitChromaToSrgb(lightPrimaryL, lightPrimaryC, raw.H),
      H: raw.H,
    };
  }

  const lightPrimaryStr = formatOklch(lightPrimary.L, lightPrimary.C, lightPrimary.H);
  const lightPrimaryFgStr = formatOklch(lightPrimaryFg.L, lightPrimaryFg.C, lightPrimaryFg.H);
  const lightAccentStr = isAchromatic
    ? 'oklch(0.945 0 0)'
    : formatOklch(0.935, clamp(lightPrimary.C * 0.17, 0.012, 0.028), raw.H);
  const lightAccentFgStr = isAchromatic
    ? 'oklch(0.21 0 0)'
    : formatOklch(0.4, clamp(lightPrimary.C * 0.8, 0.04, 0.13), raw.H);

  // 深色主色：自动校正明度 L 直至与深底前景色满足 WCAG AA (>= 4.5:1)
  let darkPrimaryL = isAchromatic ? 0.92 : clamp(Math.max(raw.L, 0.72), 0.72, 0.8);
  const darkPrimaryC = isAchromatic ? 0 : clamp(raw.C * 0.85, 0.05, 0.165);
  const darkPrimaryFg = { L: 0.175, C: isAchromatic ? 0 : 0.016, H: raw.H };
  let darkPrimary = {
    L: darkPrimaryL,
    C: fitChromaToSrgb(darkPrimaryL, darkPrimaryC, raw.H),
    H: raw.H,
  };
  while (contrastRatioOklch(darkPrimary, darkPrimaryFg) < 4.5 && darkPrimaryL < 0.88) {
    darkPrimaryL = round(darkPrimaryL + 0.015, 3);
    darkPrimary = {
      L: darkPrimaryL,
      C: fitChromaToSrgb(darkPrimaryL, darkPrimaryC, raw.H),
      H: raw.H,
    };
  }

  const darkPrimaryStr = formatOklch(darkPrimary.L, darkPrimary.C, darkPrimary.H);
  const darkPrimaryFgStr = formatOklch(darkPrimaryFg.L, darkPrimaryFg.C, darkPrimaryFg.H);
  const darkAccentStr = isAchromatic
    ? 'oklch(0.305 0 0)'
    : formatOklch(0.305, clamp(darkPrimary.C * 0.24, 0.015, 0.036), raw.H);
  const darkAccentFgStr = isAchromatic
    ? 'oklch(0.95 0 0)'
    : formatOklch(0.86, clamp(darkPrimary.C * 0.65, 0.03, 0.1), raw.H);

  const light = {
    ...base.light,
    '--primary': lightPrimaryStr,
    '--primary-foreground': lightPrimaryFgStr,
    '--accent': lightAccentStr,
    '--accent-foreground': lightAccentFgStr,
    '--ring': lightPrimaryStr,
    '--chart-1': lightPrimaryStr,
    '--sidebar-primary': lightPrimaryStr,
    '--sidebar-primary-foreground': lightPrimaryFgStr,
    '--sidebar-ring': lightPrimaryStr,
  };

  const dark = {
    ...base.dark,
    '--primary': darkPrimaryStr,
    '--primary-foreground': darkPrimaryFgStr,
    '--accent': darkAccentStr,
    '--accent-foreground': darkAccentFgStr,
    '--ring': darkPrimaryStr,
    '--chart-1': darkPrimaryStr,
    '--sidebar-primary': darkPrimaryStr,
    '--sidebar-primary-foreground': darkPrimaryFgStr,
    '--sidebar-ring': darkPrimaryStr,
  };

  const lightContrast = contrastRatioOklch(lightPrimary, lightPrimaryFg);
  const darkContrast = contrastRatioOklch(darkPrimary, darkPrimaryFg);

  return {
    light,
    dark,
    meta: {
      lightPrimaryStr,
      darkPrimaryStr,
      lightAccentStr,
      darkAccentStr,
      lightContrast,
      darkContrast,
      lightPassesAA: lightContrast >= 4.5,
      darkPassesAA: darkContrast >= 4.5,
    },
  };
}
