'use client';

import { useRef, useEffect, useLayoutEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { Pencil, Loader2, ChevronUp, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import MarkdownRender from '@/components/common/MarkdownRender';

const MarkdownEditor = dynamic(
  () => import('@/components/common/MarkdownEditor'),
  { ssr: false }
);

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

// 默认折叠高度与缓冲阈值（仅当超出高度明显大于 60px 时才触发折叠，避免多出 1~2 行也被截断）
const COLLAPSE_MAX_HEIGHT = 360;
const COLLAPSE_THRESHOLD_BUFFER = 60;

/**
 * 回复正文内容 + 长内容折叠/展开 + 编辑模式
 *
 * @param {Object} props
 * @param {string} props.content - 回复内容（Markdown）
 * @param {boolean} props.isEditing - 是否处于编辑模式
 * @param {string} props.editContent - 编辑内容
 * @param {Function} props.onEditChange - 编辑内容变化回调
 * @param {Function} props.onSubmitEdit - 提交编辑回调
 * @param {Function} props.onCancelEdit - 取消编辑回调
 * @param {boolean} props.isSubmittingEdit - 是否正在提交编辑
 */
export default function ReplyBody({
  content,
  isEditing,
  editContent,
  onEditChange,
  onSubmitEdit,
  onCancelEdit,
  isSubmittingEdit,
}) {
  const containerRef = useRef(null);
  const contentInnerRef = useRef(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [needsCollapse, setNeedsCollapse] = useState(false);

  // 使用同步布局副作用测高：首屏/退出编辑态在绘制前即完成折叠判断（无闪烁/无 360-420px CLS），
  // 同时 SSR 与无 JS 场景下完整保留正文而不做盲目裁切
  useIsomorphicLayoutEffect(() => {
    if (isEditing) return;
    const el = contentInnerRef.current;
    if (!el) return;

    const measure = () => {
      setNeedsCollapse(el.scrollHeight > COLLAPSE_MAX_HEIGHT + COLLAPSE_THRESHOLD_BUFFER);
    };

    measure();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [content, isEditing]);

  const handleToggleExpand = () => {
    if (!isExpanded) {
      setIsExpanded(true);
      return;
    }

    setIsExpanded(false);
    // 等待折叠布局提交后再按自身 scroll-margin-top 回位，避免与高度骤减竞争
    window.requestAnimationFrame(() => {
      const el = containerRef.current;
      if (!el) return;
      const topOffset = parseFloat(window.getComputedStyle(el).scrollMarginTop) || 0;
      if (el.getBoundingClientRect().top < topOffset) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  };

  if (isEditing) {
    return (
      <div className="bg-muted/30 rounded-lg p-3 sm:p-4 border border-border/50">
        <div className="flex items-center justify-between text-xs text-muted-foreground mb-2">
          <span className="flex items-center gap-1">
            <Pencil className="h-3 w-3" /> 编辑回复
          </span>
          <span className="hidden sm:inline">Ctrl/Cmd + Enter 保存 · Esc 取消</span>
        </div>
        <MarkdownEditor
          editorClassName="min-h-30 max-h-[45dvh] lg:max-h-95"
          placeholder="编辑回复内容..."
          value={editContent}
          onChange={onEditChange}
          disabled={isSubmittingEdit}
          minimal
          autoFocus
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              onSubmitEdit();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              onCancelEdit();
            }
          }}
          uploadType="topics"
        />
        <div className="flex items-center justify-end gap-2 mt-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={onCancelEdit}
            disabled={isSubmittingEdit}
            className="h-8"
          >
            取消
          </Button>
          <Button
            size="sm"
            onClick={onSubmitEdit}
            disabled={isSubmittingEdit || !editContent.trim()}
            className="h-8"
          >
            {isSubmittingEdit ? (
              <>
                <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                保存中...
              </>
            ) : (
              '保存修改'
            )}
          </Button>
        </div>
      </div>
    );
  }

  const isCollapsed = !isExpanded && needsCollapse;

  return (
    <div ref={containerRef} className="relative scroll-mt-32">
      <div
        className={cn(isCollapsed && 'overflow-hidden')}
        style={
          isCollapsed
            ? {
                maxHeight: `${COLLAPSE_MAX_HEIGHT}px`,
                maskImage: 'linear-gradient(to bottom, black 72%, transparent 100%)',
                WebkitMaskImage: 'linear-gradient(to bottom, black 72%, transparent 100%)',
              }
            : undefined
        }
      >
        <div
          ref={contentInnerRef}
          className="max-w-none prose prose-stone dark:prose-invert prose-sm sm:prose-base wrap-break-word"
        >
          <MarkdownRender content={content} />
        </div>
      </div>
      {needsCollapse && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={isExpanded}
          className="w-full mt-2 h-8 text-xs text-muted-foreground hover:bg-muted/40 hover:text-primary gap-1.5"
          onClick={handleToggleExpand}
        >
          {isExpanded ? (
            <>
              <ChevronUp className="h-3.5 w-3.5" />
              收起
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" />
              展开全部
            </>
          )}
        </Button>
      )}
    </div>
  );
}
