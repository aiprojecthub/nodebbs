/**
 * 头像框元数据解析、归一化与默认参数工具（单一事实来源）
 * 供核心组件 UserAvatar、商城管理端 AvatarFrameVisualEditor 与背包页 UserItemsPage 共用，
 * 避免多处独立解析产生双层字符串或旧版配置兼容分歧。
 */

const HEX_COLOR_RE = /#[0-9a-f]{3,8}/gi;

export const IMAGE_FRAME_DEFAULTS = {
  scale: 1.35,
  xOffset: '0px',
  yOffset: '0px',
  rotation: 0,
  opacity: 1,
};

/**
 * 安全解析头像框元数据（兼容对象、单层 JSON 字符串、历史双层 stringify 字符串）
 * @param {unknown} raw
 * @returns {object|null}
 */
export function parseAvatarFrameMetadata(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return null;
  try {
    let parsed = JSON.parse(raw);
    if (typeof parsed === 'string') {
      parsed = JSON.parse(parsed);
    }
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 判断解析后的配置是否为图片头像框
 * @param {object|null} frame
 * @returns {boolean}
 */
export function isImageAvatarFrame(frame) {
  return Boolean(frame && (frame.type === 'image' || frame.imageUrl));
}

/**
 * 提取图片头像框归一化参数
 * @param {object|null} frame
 */
export function normalizeImageFrameConfig(frame) {
  const safe = frame && typeof frame === 'object' ? frame : {};
  return {
    imageUrl: safe.imageUrl || '',
    scale: Number.isFinite(Number(safe.scale)) ? Number(safe.scale) : IMAGE_FRAME_DEFAULTS.scale,
    xOffset: safe.xOffset || IMAGE_FRAME_DEFAULTS.xOffset,
    yOffset: safe.yOffset || IMAGE_FRAME_DEFAULTS.yOffset,
    rotation: Number.isFinite(Number(safe.rotation)) ? Number(safe.rotation) : IMAGE_FRAME_DEFAULTS.rotation,
    opacity:
      safe.opacity !== undefined && Number.isFinite(Number(safe.opacity))
        ? Number(safe.opacity)
        : IMAGE_FRAME_DEFAULTS.opacity,
  };
}

/**
 * 将新版 CSS 光环配置或历史 `{ border, borderColor, borderWidth, shadow, animation }`
 * 归一化为统一的分层光环参数
 * @param {object|null} frame
 * @returns {{ colors: string[], thickness: number, effect: 'none'|'shimmer'|'breathe', glow: boolean, rounded: boolean } | null}
 */
export function normalizeCssRing(frame) {
  if (!frame || typeof frame !== 'object') return null;

  // 新版配置：{ type: 'css', colors: ['#...', '#...'], thickness, effect, glow, rounded }
  if (Array.isArray(frame.colors) && frame.colors.length > 0) {
    const colors = frame.colors
      .map((c) => (typeof c === 'string' ? c.trim() : ''))
      .filter(Boolean)
      .slice(0, 4);
    if (colors.length === 0) return null;

    const rawEffect = frame.effect || frame.animation || 'none';
    const effect = ['shimmer', 'breathe', 'none'].includes(rawEffect) ? rawEffect : 'none';
    const thickness = Number(frame.thickness);

    return {
      colors,
      thickness:
        Number.isFinite(thickness) && thickness > 0 ? Math.min(4, Math.max(1.5, thickness)) : 2.5,
      effect,
      glow: Boolean(frame.glow),
      rounded: frame.rounded !== false,
    };
  }

  // 兼容历史配置：{ border, borderColor, borderWidth, shadow, animation }
  const hasLegacyCss = Boolean(
    frame.border || frame.borderColor || frame.borderWidth || frame.shadow
  );
  if (!hasLegacyCss) return null;

  const extractedColors = [];
  for (const field of [frame.borderColor, frame.border, frame.shadow]) {
    if (typeof field !== 'string') continue;
    const matches = field.match(HEX_COLOR_RE);
    if (matches) {
      for (const hex of matches) {
        if (!extractedColors.includes(hex)) extractedColors.push(hex);
      }
    }
  }
  const fallbackColors = extractedColors.length > 0 ? extractedColors.slice(0, 3) : ['#f59e0b'];

  let thickness = 2.5;
  if (frame.borderWidth) {
    const n = parseFloat(String(frame.borderWidth));
    if (Number.isFinite(n) && n > 0) thickness = Math.min(4, Math.max(1.5, n));
  } else if (typeof frame.border === 'string') {
    const m = frame.border.match(/(\d+(?:\.\d+)?)px/i);
    if (m) thickness = Math.min(4, Math.max(1.5, parseFloat(m[1])));
  }

  const legacyAnim = String(frame.animation || '').toLowerCase();
  const effect =
    legacyAnim === 'spin' || legacyAnim === 'shimmer'
      ? 'shimmer'
      : legacyAnim === 'glow' || legacyAnim === 'pulse' || legacyAnim === 'breathe'
        ? 'breathe'
        : 'none';

  return {
    colors: fallbackColors,
    thickness,
    effect,
    glow: Boolean(frame.shadow) || effect === 'breathe',
    rounded: frame.rounded !== false,
  };
}

/**
 * 构建光环渐变背景（单色自动配出流光渐变；多色无缝首尾闭合）
 */
export function buildRingGradient(colors, isConic) {
  if (isConic) {
    const stops =
      colors.length === 1
        ? [colors[0], `${colors[0]}33`, `${colors[0]}cc`, `${colors[0]}33`, colors[0]]
        : [...colors, colors[0]];
    return `conic-gradient(from 0deg, ${stops.join(', ')})`;
  }
  if (colors.length === 1) {
    return colors[0];
  }
  return `linear-gradient(135deg, ${colors.join(', ')})`;
}
