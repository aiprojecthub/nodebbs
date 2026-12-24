'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { MessageSquare, CheckCircle2 } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useTopicContext } from '@/modules/forum/contexts/TopicContext';

/**
 * Discourse 风格楼层阅读进度卡片（桌面端话题侧边栏）
 * - 基于主帖与当前页所有楼层的真实几何位置 + 动态阅读焦点线计算，确保滚至末楼底部时必然触达 100%
 * - 支持单帖长文（无回复时按正文滚动进度）、单页多楼、多页分段进度，以及在线新回复/删帖的 DOM 变化感知
 * - 避免使用固定高阈值 IntersectionObserver + Math.min 导致末楼被回复框/页脚垫高而永远无法到 100% 的问题
 */
export default function TopicReadingProgress({
  totalPosts = 0,
  currentPage = 1,
  totalPages = 1,
  limit = 20,
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { topic } = useTopicContext();

  const [state, setState] = useState({
    activePostNumber: 1,
    activeOrdinal: 1,
    totalCount: Math.max(1, totalPosts + 1),
    progress: 0,
  });

  const rafRef = useRef(0);
  const cardRef = useRef(null);

  const measure = useCallback(() => {
    const rawNodes = Array.from(document.querySelectorAll('[data-post-number]'));
    if (rawNodes.length === 0) return;

    const nodes = rawNodes
      .map((el) => ({
        el,
        postNumber: Number(el.getAttribute('data-post-number')) || 1,
        rect: el.getBoundingClientRect(),
      }))
      .sort((a, b) => a.rect.top - b.rect.top);

    const vh = window.innerHeight || 800;
    const scrollY = window.scrollY || 0;
    const docHeight = document.documentElement.scrollHeight;
    const maxScroll = Math.max(0, docHeight - vh);

    // 区分当前页回复数与全帖总条数（自动兼容软删导致的楼层号断层与实时新增/删除回复）
    const repliesOnPage = nodes.filter((n) => n.postNumber !== 1).length;
    const totalReplies =
      totalPages <= 1
        ? repliesOnPage
        : Math.max(totalPosts, (currentPage - 1) * limit + repliesOnPage);
    const totalCount = 1 + totalReplies;

    // 情况 1：纯主帖（暂无回复）— 按正文已阅读区域计算 0% ~ 100%
    if (totalCount === 1) {
      const mainRect = nodes[0].rect;
      const atBottom = maxScroll <= 16 || scrollY >= maxScroll - 24;
      let progress;

      if (atBottom || mainRect.height <= 0 || mainRect.bottom <= vh - 16) {
        progress = 100;
      } else {
        const readableBottom = mainRect.top + scrollY + mainRect.height;
        const endScrollY = Math.max(1, Math.min(maxScroll, readableBottom - vh + 24));
        const ratio = Math.min(1, Math.max(0, scrollY / endScrollY));
        progress = Math.round(ratio * 100);
      }

      setState((prev) =>
        prev.activePostNumber === 1 &&
        prev.activeOrdinal === 1 &&
        prev.totalCount === 1 &&
        prev.progress === progress
          ? prev
          : {
              activePostNumber: 1,
              activeOrdinal: 1,
              totalCount: 1,
              progress,
            }
      );
      return;
    }

    // 情况 2：包含回复 — 计算本页从顶部滚至末楼底部的归一化进度 t ∈ [0, 1]
    const lastNode = nodes[nodes.length - 1];
    const lastBottomDocY = lastNode.rect.bottom + scrollY;
    // 当末楼底部进入视口（留 24px 缓冲）或页面已触底时，即视为本页读完，不受下方回复框与 Footer 高度干扰
    const endScrollY = Math.max(0, Math.min(maxScroll, lastBottomDocY - vh + 24));

    let t;
    if (endScrollY <= 16) {
      // 本页所有楼层在首屏内已完整可见
      t = 1;
    } else if (scrollY >= endScrollY - 16 || scrollY >= maxScroll - 16) {
      t = 1;
    } else {
      t = Math.min(1, Math.max(0, scrollY / endScrollY));
    }

    // 动态阅读焦点线：从吸顶导航下方（120px）随滚动平滑扫向视口底部（vh - 32px）
    const topAnchor = Math.min(120, vh * 0.2);
    const bottomAnchor = Math.max(topAnchor, vh - 32);
    const focusY = topAnchor + t * (bottomAnchor - topAnchor);

    let activeIdx = 0;
    if (t >= 0.995) {
      activeIdx = nodes.length - 1;
    } else if (scrollY <= 16) {
      activeIdx = 0;
    } else {
      for (let i = 0; i < nodes.length; i++) {
        if (nodes[i].rect.top <= focusY) {
          activeIdx = i;
        } else {
          break;
        }
      }
    }

    const activeNode = nodes[activeIdx];
    const activePostNumber = activeNode.postNumber;

    // 计算当前楼层在全帖中的连续序号（1 ~ totalCount）
    let activeOrdinal;
    if (activePostNumber === 1) {
      activeOrdinal = 1;
    } else {
      const replyIdx = nodes
        .slice(0, activeIdx + 1)
        .filter((n) => n.postNumber !== 1).length;
      activeOrdinal = Math.min(totalCount, 1 + (currentPage - 1) * limit + replyIdx);
    }

    // 多页按本页覆盖的全局区间插值，末页触底必达 100%
    const pageStartRatio =
      currentPage === 1 ? 0 : Math.min(1, (1 + (currentPage - 1) * limit) / totalCount);
    const pageEndRatio =
      currentPage >= totalPages
        ? 1
        : Math.min(1, (1 + currentPage * limit) / totalCount);

    const progress = Math.min(
      100,
      Math.max(0, Math.round((pageStartRatio + t * (pageEndRatio - pageStartRatio)) * 100))
    );

    setState((prev) =>
      prev.activePostNumber === activePostNumber &&
      prev.activeOrdinal === activeOrdinal &&
      prev.totalCount === totalCount &&
      prev.progress === progress
        ? prev
        : {
            activePostNumber,
            activeOrdinal,
            totalCount,
            progress,
          }
    );
  }, [currentPage, totalPages, totalPosts, limit]);

  useEffect(() => {
    const scheduleMeasure = () => {
      if (rafRef.current) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = 0;
        measure();
      });
    };

    // 首次挂载与图片/Markdown 异步撑开后各校准一次
    scheduleMeasure();
    const settleTimer = window.setTimeout(scheduleMeasure, 300);

    window.addEventListener('scroll', scheduleMeasure, { passive: true });
    window.addEventListener('resize', scheduleMeasure, { passive: true });

    // 监听回复列表动态增删（发布新回复 / 删除回复），忽略进度卡片自身重绘
    const observer = new MutationObserver((records) => {
      const cardEl = cardRef.current;
      const relevant = records.some(
        (r) =>
          (r.addedNodes.length > 0 || r.removedNodes.length > 0) &&
          (!cardEl || !cardEl.contains(r.target))
      );
      if (relevant) {
        scheduleMeasure();
      }
    });
    const mainEl = document.querySelector('main') || document.body;
    observer.observe(mainEl, { childList: true, subtree: true });

    return () => {
      window.clearTimeout(settleTimer);
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      window.removeEventListener('scroll', scheduleMeasure);
      window.removeEventListener('resize', scheduleMeasure);
      observer.disconnect();
    };
  }, [topic.id, currentPage, measure]);

  const handleJumpPage = (value) => {
    const nextPage = Number(value);
    if (nextPage >= 1 && nextPage <= totalPages && nextPage !== currentPage) {
      const isFloorRoute = pathname !== `/topic/${topic.id}`;
      router.push(`/topic/${topic.id}?p=${nextPage}`, { scroll: isFloorRoute });
    }
  };

  const isCompleted = state.progress >= 100;

  return (
    <div ref={cardRef} className="card-base p-4 space-y-2.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-foreground flex items-center gap-1.5">
          {isCompleted ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-primary" />
          ) : (
            <MessageSquare className="w-3.5 h-3.5 text-primary" />
          )}
          阅读进度
        </span>
        <span
          className={`font-mono tabular-nums ${
            isCompleted ? 'text-primary font-semibold' : 'text-muted-foreground'
          }`}
        >
          {state.progress}%
        </span>
      </div>

      {/* 进度条 */}
      <div
        className="h-1.5 w-full rounded-full bg-muted overflow-hidden"
        role="progressbar"
        aria-valuenow={state.progress}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="当前阅读进度"
      >
        <div
          className="h-full bg-primary rounded-full transition-[width] duration-150 ease-out"
          style={{ width: `${state.progress}%` }}
        />
      </div>

      {/* 楼层明细 */}
      <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
        <span>
          {state.totalCount === 1
            ? '主帖正文'
            : `当前 #${state.activePostNumber}（${state.activeOrdinal} / ${state.totalCount}）`}
        </span>
        <span>{isCompleted ? '已读完' : state.totalCount === 1 ? '暂无回复' : `共 ${state.totalCount - 1} 条回复`}</span>
      </div>

      {/* 多页快捷跳页 */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/50 text-xs text-muted-foreground">
          <span>快速跳页</span>
          <Select value={String(currentPage)} onValueChange={handleJumpPage}>
            <SelectTrigger
              size="sm"
              aria-label="跳转到指定页码"
              className="data-[size=sm]:h-7 px-2.5 gap-1.5 text-xs text-foreground tabular-nums bg-background"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" className="max-h-60 min-w-[7.5rem]">
              {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
                <SelectItem key={p} value={String(p)} className="text-xs tabular-nums">
                  第 {p} / {totalPages} 页
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </div>
  );
}
