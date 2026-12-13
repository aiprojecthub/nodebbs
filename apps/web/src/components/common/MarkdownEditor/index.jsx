'use client';

import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import {
  Eye,
  Columns2,
  Type,
  Terminal,
  Table2,
  Quote,
  ListChecks,
  Minus,
  Lock,
  Loader2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import UserAvatar from '@/components/user/UserAvatar';
import MarkdownRender from '@/components/common/MarkdownRender';
import { apiClient } from '@/lib/api';
import { useEditorCore } from '@/components/common/MarkdownEditor/hooks/useEditorCore';
import { ToolRegistry, InsertMenu } from '@/components/common/MarkdownEditor/tools';
import { useImageUpload } from '@/components/common/MarkdownEditor/tools/image/useImageUpload';
import { getTriggerMenuPosition } from '@/components/common/MarkdownEditor/utils/getCaretCoordinates';

// 编辑 / 分屏 / 纯预览三态共享默认高度（统一 dvh，短视口下避免 min-h 压过 max-h）
const DEFAULT_EDITOR_HEIGHT_CLASS = 'min-h-48 max-h-[40dvh] lg:max-h-90';

// 默认工具栏配置（低频插入项收纳在「+ 插入」菜单中）
const DEFAULT_TOOLBAR = [
  'heading', '|',
  'bold', 'italic', 'strike',
  '|',
  'code', 'quote', 'codeBlock',
  '|',
  'bulletList', 'orderedList', 'checklist',
  '|',
  'link', 'image', 'emoji',
  { type: 'insert', items: ['table', 'video', 'audio', 'horizontalRule'] },
];

/**
 * 判断工具栏（含分组下拉菜单内）是否启用了指定工具
 */
function hasToolbarItem(toolbar, id) {
  return toolbar.some((item) => {
    if (typeof item === 'string') return item === id;
    if (item && Array.isArray(item.items)) return item.items.includes(id);
    return false;
  });
}

const SLASH_COMMANDS = [
  { id: 'code', label: '代码块', hint: '/code', icon: Terminal, snippet: '```js\n\n```', caretOffset: 6 },
  { id: 'table', label: '表格', hint: '/table', icon: Table2, snippet: '| 列 1 | 列 2 |\n| --- | --- |\n| 内容 | 内容 |', caretOffset: 2 },
  { id: 'quote', label: '引用块', hint: '/quote', icon: Quote, snippet: '> ', caretOffset: 2 },
  { id: 'checklist', label: '任务列表', hint: '/checklist', icon: ListChecks, snippet: '- [ ] ', caretOffset: 6 },
  { id: 'hr', label: '分割线', hint: '/hr', icon: Minus, snippet: '\n---\n', caretOffset: 5 },
  { id: 'protected', label: '回复可见块', hint: '/protected', icon: Lock, snippet: ':::protected{type="reply"}\n\n:::', caretOffset: 27 },
];

/**
 * 检测光标前是否处于 @mention 或 /slash 触发上下文
 */
function detectTrigger(text, caretPos) {
  const before = text.slice(0, caretPos);

  // @mention：行首或空白后紧跟 @ + 1~32 位用户名字符
  const mentionMatch = before.match(/(?:^|[\s(>\[（【,，])@([a-zA-Z0-9_.-]{1,32})$/);
  if (mentionMatch) {
    const query = mentionMatch[1];
    return { type: 'mention', query, start: caretPos - query.length - 1, end: caretPos };
  }

  // /slash：行首或空白后紧跟 / + 0~16 位小写字母
  const slashMatch = before.match(/(?:^|\n)\/([a-zA-Z]{0,16})$/);
  if (slashMatch) {
    const query = slashMatch[1].toLowerCase();
    return { type: 'slash', query, start: caretPos - query.length - 1, end: caretPos };
  }

  return null;
}

/**
 * MarkdownEditor - 企业级社区编辑器
 * 支持：源码/分屏/预览三视图、Cmd+B/I/K 快捷键、@mention 自动补全、/ 斜杠命令、保留撤销栈的富文本插入
 */
export default function MarkdownEditor({
  value = '',
  onChange,
  className,
  editorClassName,
  placeholder = '开始编辑... 输入 @ 提及成员，行首输入 / 插入组件',
  toolbar = DEFAULT_TOOLBAR,
  disabled = false,
  minimal = false,
  onUpload,
  uploadType = 'topics',
  topicId,
  onSearchUsers,
  onKeyDown: externalOnKeyDown,
  ...props
}) {
  // 'edit' | 'split' | 'preview'
  const [viewMode, setViewMode] = useState('edit');
  const [isExpanded, setIsExpanded] = useState(!minimal);
  const textareaRef = useRef(null);
  const menuListRef = useRef(null);
  const keyboardNavRef = useRef(false);
  const lastPointerRef = useRef({ x: -1, y: -1 });

  // @mention / /slash 弹层状态
  const [trigger, setTrigger] = useState(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [mentionUsers, setMentionUsers] = useState([]);
  const [mentionLoading, setMentionLoading] = useState(false);
  const [menuPosition, setMenuPosition] = useState(null);

  const editorCore = useEditorCore(onChange, textareaRef);

  const { handlePaste, handleDrop } = useImageUpload({
    onUpload,
    uploadType,
    insertBlock: editorCore.insertBlock,
    onChange,
    textareaRef,
  });

  useEffect(() => {
    if (!minimal) {
      setIsExpanded(true);
    }
  }, [minimal]);

  // 监听 @mention 查询并防抖拉取匹配用户
  useEffect(() => {
    if (!trigger || trigger.type !== 'mention') {
      setMentionUsers([]);
      setMentionLoading(false);
      return;
    }

    let cancelled = false;
    setMentionLoading(true);
    const timer = setTimeout(async () => {
      try {
        const items = onSearchUsers
          ? await onSearchUsers(trigger.query)
          : (await apiClient.get('/search', { q: trigger.query, type: 'users', page: 1, limit: 6 }))?.items || [];
        if (!cancelled) {
          setMentionUsers(Array.isArray(items) ? items : []);
          keyboardNavRef.current = true;
          setActiveIndex(0);
        }
      } catch {
        if (!cancelled) setMentionUsers([]);
      } finally {
        if (!cancelled) setMentionLoading(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [trigger?.type, trigger?.query]);

  const filteredSlashCommands = trigger?.type === 'slash'
    ? SLASH_COMMANDS.filter((cmd) => {
        if (cmd.id === 'protected' && !hasToolbarItem(toolbar, 'protected')) return false;
        return !trigger.query || cmd.id.includes(trigger.query) || cmd.label.includes(trigger.query);
      })
    : [];

  const menuItems = trigger?.type === 'mention' ? mentionUsers : filteredSlashCommands;
  const showMenu = Boolean(trigger && !disabled && (trigger.type === 'mention' ? (mentionLoading || mentionUsers.length > 0) : filteredSlashCommands.length > 0));

  // 根据触发字符（@ / /）在 textarea 内的真实光标坐标定位弹层
  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!showMenu || !trigger || !textarea) {
      setMenuPosition(null);
      return;
    }

    const updatePosition = () => {
      setMenuPosition(getTriggerMenuPosition(textarea, trigger.start));
    };

    const handleWindowScroll = (e) => {
      if (menuListRef.current && e.target instanceof Node && menuListRef.current.contains(e.target)) {
        return;
      }
      updatePosition();
    };

    updatePosition();
    textarea.addEventListener('scroll', updatePosition, { passive: true });
    window.addEventListener('scroll', handleWindowScroll, { capture: true, passive: true });
    window.addEventListener('resize', updatePosition);

    let resizeObserver = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(updatePosition);
      resizeObserver.observe(textarea);
    }

    return () => {
      textarea.removeEventListener('scroll', updatePosition);
      window.removeEventListener('scroll', handleWindowScroll, { capture: true });
      window.removeEventListener('resize', updatePosition);
      resizeObserver?.disconnect();
    };
  }, [showMenu, trigger?.start, trigger?.type, value, viewMode]);

  const hasMenuPosition = Boolean(menuPosition);

  // 键盘上下切换选项时，保证当前高亮项在弹层可视区域内（仅滚动列表容器本身，不影响页面滚动）
  useLayoutEffect(() => {
    const menu = menuListRef.current;
    if (!showMenu || !hasMenuPosition || !menu || menuItems.length === 0) return;
    if (!keyboardNavRef.current) return;
    keyboardNavRef.current = false;

    const activeEl = menu.querySelector('[role="option"][aria-selected="true"]');
    if (!activeEl) return;

    const pad = 4;
    const itemTop = activeEl.offsetTop;
    const itemBottom = itemTop + activeEl.offsetHeight;
    const viewTop = menu.scrollTop;
    const viewBottom = viewTop + menu.clientHeight;

    if (itemBottom > viewBottom - pad) {
      menu.scrollTop = itemBottom - menu.clientHeight + pad;
    } else if (itemTop < viewTop + pad) {
      menu.scrollTop = Math.max(0, itemTop - pad);
    }
  }, [showMenu, hasMenuPosition, activeIndex, mentionUsers, menuItems.length, trigger?.type]);

  const applyMentionSelection = useCallback((user) => {
    if (!trigger) return;
    const insert = `@${user.username} `;
    editorCore.applyEdit(trigger.start, trigger.end, insert, trigger.start + insert.length, trigger.start + insert.length);
    setTrigger(null);
  }, [editorCore, trigger]);

  const applySlashSelection = useCallback((cmd) => {
    if (!trigger) return;
    const caret = trigger.start + cmd.caretOffset;
    editorCore.applyEdit(trigger.start, trigger.end, cmd.snippet, caret, caret);
    setTrigger(null);
  }, [editorCore, trigger]);

  const handleTextChange = (e) => {
    const nextValue = e.target.value;
    const caretPos = e.target.selectionStart ?? nextValue.length;
    onChange?.(nextValue);
    const nextTrigger = detectTrigger(nextValue, caretPos);
    setTrigger(nextTrigger);
    if (nextTrigger?.type === 'slash') {
      keyboardNavRef.current = true;
      setActiveIndex(0);
    }
  };

  const handleOptionMouseMove = (idx, e) => {
    const last = lastPointerRef.current;
    if (last.x === e.clientX && last.y === e.clientY) return;
    lastPointerRef.current = { x: e.clientX, y: e.clientY };
    if (idx !== activeIndex) {
      keyboardNavRef.current = false;
      setActiveIndex(idx);
    }
  };

  const handleKeyDown = (e) => {
    // 1. 弹层打开时拦截上下键、Enter、Tab、Escape
    if (showMenu && menuItems.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        keyboardNavRef.current = true;
        setActiveIndex((prev) => (prev + 1) % menuItems.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        keyboardNavRef.current = true;
        setActiveIndex((prev) => (prev - 1 + menuItems.length) % menuItems.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const chosen = menuItems[activeIndex] || menuItems[0];
        if (trigger.type === 'mention') {
          applyMentionSelection(chosen);
        } else {
          applySlashSelection(chosen);
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setTrigger(null);
        return;
      }
    }

    // 2. 常用 Markdown 快捷键（Cmd/Ctrl + B / I / K）
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
      const key = e.key.toLowerCase();
      if (key === 'b') {
        e.preventDefault();
        editorCore.insertText('**', '**');
        return;
      }
      if (key === 'i') {
        e.preventDefault();
        editorCore.insertText('*', '*');
        return;
      }
      if (key === 'k') {
        e.preventDefault();
        const sel = editorCore.getSelection();
        if (sel) {
          editorCore.insertText('[', '](https://)');
        } else {
          editorCore.insertText('[链接文字](', ')');
        }
        return;
      }
    }

    externalOnKeyDown?.(e);
  };

  const showToolbar = isExpanded || !minimal;
  const isPreviewOnly = viewMode === 'preview';
  const isSplit = viewMode === 'split';

  const toolConfig = {
    onUpload,
    uploadType,
    textareaRef,
    onChange,
    topicId,
  };

  const toggleViewMode = (mode) => {
    setViewMode((prev) => (prev === mode ? 'edit' : mode));
  };

  return (
    <div className={cn('flex flex-col', className)}>
      {/* 工具栏 */}
      {showToolbar && (
        <div className="flex items-start justify-between gap-1.5 px-2 py-1.5 border border-b-0 rounded-t-lg bg-muted/30">
          <div className="flex flex-1 min-w-0 items-center gap-0.5 flex-wrap">
            {toolbar.map((item, index) => {
              if (item === '|') {
                return <div key={index} className="w-px h-5 bg-border mx-0.5" />;
              }

              if (item && typeof item === 'object' && item.type === 'insert') {
                return (
                  <InsertMenu
                    key={`insert-${index}`}
                    items={item.items}
                    editor={editorCore}
                    disabled={isPreviewOnly || disabled}
                    config={toolConfig}
                  />
                );
              }

              const ToolComponent = ToolRegistry[item];
              if (!ToolComponent) return null;

              return (
                <ToolComponent
                  key={item}
                  editor={editorCore}
                  disabled={isPreviewOnly || disabled}
                  config={toolConfig}
                />
              );
            })}
          </div>

          {/* 双图标视图开关：分屏 / 预览（再次点击退回源码编辑） */}
          <div className="flex items-center gap-0.5 bg-muted/70 p-0.5 rounded-md shrink-0">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => toggleViewMode('split')}
                  className={cn(
                    'hidden md:inline-flex h-7 w-7',
                    isSplit
                      ? 'bg-background text-foreground shadow-xs hover:bg-background'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                  disabled={disabled}
                  aria-pressed={isSplit}
                  aria-label={isSplit ? '退出分屏预览' : '左右分屏预览'}
                >
                  <Columns2 className="h-3.5 w-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {isSplit ? '退出分屏预览' : '左右分屏预览'}
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => toggleViewMode('preview')}
                  className={cn(
                    'h-7 w-7',
                    isPreviewOnly
                      ? 'bg-background text-foreground shadow-xs hover:bg-background'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                  disabled={disabled}
                  aria-pressed={isPreviewOnly}
                  aria-label={isPreviewOnly ? '退出预览' : '纯预览模式'}
                >
                  <Eye className="h-3.5 w-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {isPreviewOnly ? '退出预览' : '纯预览模式'}
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
      )}

      {/* 内容区域 */}
      <div className={cn('bg-card flex-1 relative group', showToolbar ? 'rounded-b-lg' : 'rounded-lg')}>
        {/* 触发展开的按钮 */}
        {minimal && !isExpanded && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute top-2 right-2 z-10 h-8 w-8 text-muted-foreground hover:text-foreground opacity-60 hover:opacity-100 transition"
            onClick={() => setIsExpanded(true)}
            title="展开 Markdown 工具栏"
            aria-label="展开 Markdown 工具栏"
            disabled={disabled}
          >
            <Type className="h-4 w-4" />
          </Button>
        )}

        {isPreviewOnly ? (
          <article
            className={cn(
              DEFAULT_EDITOR_HEIGHT_CLASS,
              'overflow-y-auto p-4 border rounded-lg prose max-w-none markdown-body wrap-break-word',
              showToolbar && 'rounded-tl-none rounded-tr-none',
              editorClassName,
            )}
          >
            {value?.trim() ? (
              <MarkdownRender content={value} />
            ) : (
              <p className="text-sm text-muted-foreground">暂无可预览内容</p>
            )}
          </article>
        ) : (
          <div className={cn(isSplit && 'grid grid-cols-1 md:grid-cols-2')}>
            <div className={cn('relative', isSplit && 'h-full')}>
              <Textarea
                ref={textareaRef}
                {...props}
                value={value}
                onChange={handleTextChange}
                onKeyDown={handleKeyDown}
                onBlur={() => setTimeout(() => setTrigger(null), 150)}
                placeholder={placeholder}
                disabled={disabled}
                onPaste={handlePaste}
                onDrop={handleDrop}
                className={cn(
                  DEFAULT_EDITOR_HEIGHT_CLASS,
                  'resize-y overflow-y-auto field-sizing-fixed sm:field-sizing-content wrap-break-word',
                  showToolbar ? 'rounded-tl-none rounded-tr-none' : 'rounded-lg',
                  isSplit && 'md:h-full md:rounded-br-none md:border-r-0',
                  editorClassName,
                )}
              />

              {/* @mention 与 /slash 快捷弹层 */}
              {showMenu && menuPosition && (
                <div
                  style={menuPosition}
                  className="absolute z-30 w-64 max-w-[calc(100%-1rem)] max-h-60 flex flex-col overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-lg"
                >
                  <div className="shrink-0 px-3 py-1.5 text-xs font-medium text-muted-foreground border-b border-border/50">
                    {trigger.type === 'mention' ? '提及成员（↑↓ 选择，Enter 插入）' : '快捷插入（↑↓ 选择，Enter 插入）'}
                  </div>

                  <div
                    ref={menuListRef}
                    role="listbox"
                    aria-label={trigger.type === 'mention' ? '提及用户建议' : '快捷命令'}
                    className="relative flex-1 min-h-0 overflow-y-auto overscroll-contain p-1"
                  >
                    {trigger.type === 'mention' && mentionLoading && mentionUsers.length === 0 ? (
                      <div className="flex items-center justify-center gap-2 py-4 text-xs text-muted-foreground">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        搜索成员...
                      </div>
                    ) : trigger.type === 'mention' ? (
                      mentionUsers.map((u, idx) => (
                        <button
                          key={u.id}
                          type="button"
                          role="option"
                          aria-selected={idx === activeIndex}
                          onMouseMove={(e) => handleOptionMouseMove(idx, e)}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            applyMentionSelection(u);
                          }}
                          className={cn(
                            'w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left text-xs cursor-pointer',
                            idx === activeIndex && 'bg-accent text-accent-foreground',
                          )}
                        >
                          <UserAvatar url={u.avatar} name={u.name || u.username} size="xs" />
                          <div className="min-w-0 flex-1">
                            <div className="font-medium truncate">{u.name || u.username}</div>
                            <div className="text-muted-foreground truncate">@{u.username}</div>
                          </div>
                        </button>
                      ))
                    ) : (
                      filteredSlashCommands.map((cmd, idx) => {
                        const Icon = cmd.icon;
                        return (
                          <button
                            key={cmd.id}
                            type="button"
                            role="option"
                            aria-selected={idx === activeIndex}
                            onMouseMove={(e) => handleOptionMouseMove(idx, e)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              applySlashSelection(cmd);
                            }}
                            className={cn(
                              'w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-left text-xs cursor-pointer',
                              idx === activeIndex && 'bg-accent text-accent-foreground',
                            )}
                          >
                            <span className="flex items-center gap-2 font-medium">
                              <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                              {cmd.label}
                            </span>
                            <span className="font-mono text-muted-foreground">{cmd.hint}</span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {isSplit && (
              <article
                className={cn(
                  'hidden md:block',
                  DEFAULT_EDITOR_HEIGHT_CLASS,
                  'overflow-y-auto p-4 border rounded-br-lg bg-muted/15 prose max-w-none markdown-body wrap-break-word',
                  editorClassName,
                )}
              >
                {value?.trim() ? (
                  <MarkdownRender content={value} />
                ) : (
                  <p className="text-sm text-muted-foreground">实时预览将显示在此处...</p>
                )}
              </article>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
