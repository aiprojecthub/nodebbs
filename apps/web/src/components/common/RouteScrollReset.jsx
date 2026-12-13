'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * 瞬时滚动到页面顶部（兼容 Safari < 15.4 不支持 behavior: 'instant' 抛 TypeError 的情况）
 */
function scrollWindowToTopInstant() {
  try {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  } catch {
    window.scrollTo(0, 0);
  }
}

/**
 * 路由切换滚动复位兜底组件
 * - 解决 Next.js App Router 配合 sticky Header 与 loading.js 骨架屏流式渲染时，
 *   因骨架屏压缩文档高度使 scrollTop 落在 (0, headerOffset] 区间导致自动回顶跳过，
 *   进而在正文替换骨架屏时触发浏览器 Scroll Anchoring 锚定页脚、把页面拖到底部的问题。
 * - 保留浏览器前进/后退（popstate）滚动恢复、hash 锚点定位及 shouldSkip 指定的自定义滚动路由。
 */
export default function RouteScrollReset({ shouldSkip }) {
  const pathname = usePathname();
  const prevPathnameRef = useRef(pathname);
  // 记录跨 pathname popstate 的目标路径，仅在目标匹配时跳过回顶，避免同路径后退或空白处点击误判
  const popStateTargetRef = useRef(null);
  const shouldSkipRef = useRef(shouldSkip);
  shouldSkipRef.current = shouldSkip;

  useEffect(() => {
    const handlePopState = () => {
      const targetPathname = window.location.pathname;
      popStateTargetRef.current =
        targetPathname !== prevPathnameRef.current ? targetPathname : null;
    };

    const handleLinkClick = (e) => {
      // 仅在点击实际链接时覆盖待处理的 popstate 目标，避免后退等待期间误点空白处破坏滚动恢复
      if (e.target instanceof Element && e.target.closest('a[href]')) {
        popStateTargetRef.current = null;
      }
    };

    const handleFormSubmit = () => {
      popStateTargetRef.current = null;
    };

    window.addEventListener('popstate', handlePopState);
    document.addEventListener('click', handleLinkClick, true);
    document.addEventListener('submit', handleFormSubmit, true);

    return () => {
      window.removeEventListener('popstate', handlePopState);
      document.removeEventListener('click', handleLinkClick, true);
      document.removeEventListener('submit', handleFormSubmit, true);
    };
  }, []);

  useIsomorphicLayoutEffect(() => {
    const prevPathname = prevPathnameRef.current;
    if (prevPathname === pathname) {
      return;
    }
    prevPathnameRef.current = pathname;

    const isPopState = popStateTargetRef.current === pathname;
    popStateTargetRef.current = null;
    if (isPopState) {
      return;
    }

    if (window.location.hash) {
      return;
    }

    if (shouldSkipRef.current?.(pathname, prevPathname)) {
      return;
    }

    if (window.scrollY > 0 || document.documentElement.scrollTop > 0) {
      scrollWindowToTopInstant();
    }
  }, [pathname]);

  return null;
}
