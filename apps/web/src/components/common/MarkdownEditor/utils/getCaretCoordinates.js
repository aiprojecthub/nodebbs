const MIRROR_STYLE_PROPS = [
  'direction',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'fontVariant',
  'lineHeight',
  'letterSpacing',
  'wordSpacing',
  'textIndent',
  'textTransform',
  'tabSize',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'wordBreak',
];

/**
 * 计算 textarea 内指定字符索引相对于 textarea 边框盒（border-box）的坐标
 *
 * @param {HTMLTextAreaElement} textarea
 * @param {number} position - 字符索引（如 trigger.start）
 * @returns {{ left: number, top: number, lineHeight: number }}
 */
export function getCaretCoordinates(textarea, position) {
  const computed = window.getComputedStyle(textarea);
  const mirror = document.createElement('div');

  mirror.style.position = 'absolute';
  mirror.style.top = '0';
  mirror.style.left = '-9999px';
  mirror.style.visibility = 'hidden';
  mirror.style.pointerEvents = 'none';
  mirror.style.boxSizing = 'border-box';
  // 使用 clientWidth（内容 + 内边距，不含边框与滚动条），保证自动折行与 textarea 完全一致
  mirror.style.width = `${textarea.clientWidth}px`;
  mirror.style.borderWidth = '0px';
  mirror.style.whiteSpace = 'pre-wrap';
  mirror.style.overflowWrap = 'break-word';

  for (const prop of MIRROR_STYLE_PROPS) {
    mirror.style[prop] = computed[prop];
  }

  const textBefore = textarea.value.slice(0, position);
  const textAfter = textarea.value.slice(position);
  // 附带完整的当前触发词（如 @alice），确保行末整词折行到下一行时仍能准确落点
  const tokenMatch = textAfter.match(/^[^\s\n]{1,33}/);
  const markerText = tokenMatch ? tokenMatch[0] : '\u200b';

  mirror.textContent = textBefore;

  const marker = document.createElement('span');
  marker.textContent = markerText;
  mirror.appendChild(marker);

  document.body.appendChild(mirror);

  const borderLeft = parseFloat(computed.borderLeftWidth) || 0;
  const borderTop = parseFloat(computed.borderTopWidth) || 0;
  const parsedLineHeight = parseFloat(computed.lineHeight);
  const parsedFontSize = parseFloat(computed.fontSize) || 14;
  // 避免超长 token 折多行时把 marker.offsetHeight 当作单行高度
  const lineHeight = Number.isFinite(parsedLineHeight)
    ? parsedLineHeight
    : Math.min(marker.offsetHeight || Math.round(parsedFontSize * 1.5), Math.round(parsedFontSize * 2));

  const left = marker.offsetLeft + borderLeft - textarea.scrollLeft;
  const top = marker.offsetTop + borderTop - textarea.scrollTop;

  document.body.removeChild(mirror);

  return { left, top, lineHeight };
}

/**
 * 计算 @mention / /slash 浮层在 textarea 包装容器内的定位样式
 * 默认紧贴触发字符下方，视口底部空间不足时自动翻折到上方，水平方向限制在编辑器内
 *
 * @param {HTMLTextAreaElement} textarea
 * @param {number} position - 触发字符索引
 * @param {object} [options]
 * @param {number} [options.menuWidth=256]
 * @param {number} [options.estimatedHeight=240]
 * @param {number} [options.gap=4]
 * @returns {{ left: number, top?: number, bottom?: number }}
 */
export function getTriggerMenuPosition(
  textarea,
  position,
  { menuWidth = 256, estimatedHeight = 240, gap = 4 } = {},
) {
  const caret = getCaretCoordinates(textarea, position);
  const effectiveWidth = Math.min(menuWidth, Math.max(0, textarea.offsetWidth - 16));
  const maxLeft = Math.max(8, textarea.offsetWidth - effectiveWidth - 8);
  const left = Math.min(Math.max(8, caret.left), maxLeft);

  const clampedTop = Math.min(Math.max(0, caret.top), textarea.clientHeight);
  const rect = textarea.getBoundingClientRect();
  const spaceBelow = window.innerHeight - (rect.top + clampedTop + caret.lineHeight);
  const spaceAbove = rect.top + clampedTop;

  if (spaceBelow < estimatedHeight && spaceAbove > spaceBelow) {
    return {
      left,
      bottom: Math.max(gap, textarea.offsetHeight - clampedTop + gap),
    };
  }

  return {
    left,
    top: clampedTop + caret.lineHeight + gap,
  };
}
