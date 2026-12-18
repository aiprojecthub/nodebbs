'use client';

import { useEffect, useRef } from 'react';

const DEFAULT_TOP_OFFSET_VARS = ['--header-offset', '--sticky-bar-offset'];

/**
 * 桌面端双向粘性侧栏的基础定位类名（与 useBidirectionalSticky 配套使用）
 * 未超屏时由原生 CSS sticky + transition 控制；超屏时由 Hook 接管 style.top。
 */
export const BIDIRECTIONAL_STICKY_CLASS =
  'sticky top-[calc(var(--header-offset)+var(--sticky-bar-offset,0px))] transition-[top] duration-200';

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

/**
 * 将 CSS 长度值（px / rem / em / calc(...) 等）解析为像素数
 */
function resolveCssLengthToPx(el, value, rootFontSize, elFontSize) {
  if (!value) return 0;
  const trimmed = value.trim();
  if (!trimmed || trimmed === '0') return 0;

  if (/^-?\d*\.?\d+px$/.test(trimmed)) {
    return Number.parseFloat(trimmed) || 0;
  }
  if (/^-?\d*\.?\d+rem$/.test(trimmed)) {
    return (Number.parseFloat(trimmed) || 0) * rootFontSize;
  }
  if (/^-?\d*\.?\d+em$/.test(trimmed)) {
    return (Number.parseFloat(trimmed) || 0) * elFontSize;
  }

  // 兜底：对 calc() / clamp() / vh 等复杂表达式借助脱离文档流的探针交由浏览器精确计算
  const host = el.parentElement || document.documentElement;
  const probe = document.createElement('div');
  probe.style.cssText =
    `position:fixed;top:${trimmed};left:0;width:0;height:0;visibility:hidden;pointer-events:none;`;
  host.appendChild(probe);
  const px = probe.getBoundingClientRect().top;
  probe.remove();
  return Number.isFinite(px) ? px : 0;
}

/**
 * 双向粘性侧栏 Hook（Bidirectional / Smart Sticky）
 *
 * - 当侧栏内容未超出视口高度时：保持纯 CSS sticky 吸顶，不接管 style.top（保留原有过渡动画）。
 * - 当侧栏内容超出视口高度时：无需内部滚动条，随主页面滚动动态夹逼 style.top：
 *   向下滚动时自然露出底部后吸底停住；向上滚动时立刻反向跟随并在顶部吸顶停住。
 * - 自动响应侧栏高度变化（异步内容/登录态切换）、窗口缩放、全站字号缩放与动态顶部偏移变量变化。
 *
 * @param {object} [options]
 * @param {boolean} [options.enabled=true] - 是否启用（如移动端隐藏/抽屉态可传 false）
 * @param {number} [options.bottomGap=24] - 吸底时距离视口底部的留白（px）
 * @param {string[]} [options.topOffsetVars] - 需要累加的顶部偏移 CSS 自定义属性列表
 */
export function useBidirectionalSticky({
  enabled = true,
  bottomGap = 24,
  topOffsetVars = DEFAULT_TOP_OFFSET_VARS,
} = {}) {
  const ref = useRef(null);
  const varsKey = topOffsetVars.join(',');

  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el || typeof window === 'undefined') {
      return undefined;
    }

    const offsetVarList = varsKey ? varsKey.split(',') : [];

    let isOverflowing = false;
    let currentTop = 0;
    let lastScrollY = 0;
    let cachedMaxTop = 0;
    let cachedMinTop = 0;
    let appliedTop = null;

    const getClampedScrollY = () => {
      const maxScroll = Math.max(
        document.documentElement.scrollHeight - window.innerHeight,
        0,
      );
      return clamp(window.scrollY, 0, maxScroll);
    };

    const measureOffsets = () => {
      const rootFontSize =
        Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const computed = getComputedStyle(el);
      const elFontSize = Number.parseFloat(computed.fontSize) || rootFontSize;

      const maxTop = offsetVarList.reduce(
        (sum, varName) =>
          sum +
          resolveCssLengthToPx(
            el,
            computed.getPropertyValue(varName),
            rootFontSize,
            elFontSize,
          ),
        0,
      );

      const sidebarHeight = el.offsetHeight;
      const viewportHeight = window.innerHeight;
      const minTop = viewportHeight - sidebarHeight - bottomGap;

      return { maxTop, minTop, sidebarHeight };
    };

    const writeTop = (value) => {
      const rounded = Math.round(value * 100) / 100;
      if (appliedTop === rounded) return;
      appliedTop = rounded;
      el.style.top = `${rounded}px`;
    };

    const resetToNativeSticky = () => {
      el.style.top = '';
      el.style.transitionProperty = '';
      appliedTop = null;
      isOverflowing = false;
    };

    const syncLayout = () => {
      const prevMaxTop = cachedMaxTop;
      const { maxTop, minTop, sidebarHeight } = measureOffsets();
      cachedMaxTop = maxTop;
      cachedMinTop = minTop;

      // 元素处于隐藏态（如响应式 hidden）或高度足以完整放入视口时，退回纯原生 CSS sticky
      if (sidebarHeight <= 0 || minTop >= maxTop) {
        if (appliedTop !== null || isOverflowing) {
          resetToNativeSticky();
        }
        lastScrollY = getClampedScrollY();
        return;
      }

      const scrollY = getClampedScrollY();

      if (!isOverflowing) {
        isOverflowing = true;
        // 双向跟随模式关闭 top 过渡，避免逐帧更新出现滞后抖动
        el.style.transitionProperty = 'none';
        currentTop = scrollY <= 0
          ? maxTop
          : clamp(el.getBoundingClientRect().top, minTop, maxTop);
      } else if (scrollY <= 0) {
        // 路由切换或脚本回顶时若先触发 Observer，确保立即归位到吸顶位置
        currentTop = maxTop;
      } else {
        const delta = scrollY - lastScrollY;
        if (Math.abs(currentTop - prevMaxTop) < 1 && maxTop !== prevMaxTop) {
          // 原本贴顶且顶部偏移量变化时，先对齐新的吸顶线，再扣除未消费的滚动增量
          currentTop = clamp(maxTop - delta, minTop, maxTop);
        } else {
          currentTop = clamp(currentTop - delta, minTop, maxTop);
        }
      }

      lastScrollY = scrollY;
      writeTop(currentTop);
    };

    const handleScroll = () => {
      const scrollY = getClampedScrollY();

      if (!isOverflowing) {
        lastScrollY = scrollY;
        return;
      }

      const delta = scrollY - lastScrollY;
      lastScrollY = scrollY;

      if (scrollY <= 0) {
        currentTop = cachedMaxTop;
      } else if (delta !== 0) {
        currentTop = clamp(currentTop - delta, cachedMinTop, cachedMaxTop);
      } else {
        return;
      }

      writeTop(currentTop);
    };

    lastScrollY = getClampedScrollY();
    syncLayout();

    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', syncLayout, { passive: true });

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncLayout) : null;
    resizeObserver?.observe(el);

    // 监听根节点行内样式与类名变化（如动态吸顶偏移变量、全站字号缩放类名）
    const mutationObserver =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(syncLayout)
        : null;
    mutationObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'class'],
    });

    return () => {
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', syncLayout);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      resetToNativeSticky();
    };
  }, [enabled, bottomGap, varsKey]);

  return ref;
}
