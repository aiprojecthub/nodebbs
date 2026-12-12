'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Plus,
  ChevronDown,
  Table2,
  Video,
  Music,
  Minus,
  ShieldCheck,
  BarChart3,
  Gift,
  Paperclip,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from '@/components/ui/popover';
import { usePermission } from '@/hooks/usePermission';
import { MEDIA_TOOL_CONFIG } from '@/components/common/MarkdownEditor/tools/media';
import { InsertUrlForm } from '@/components/common/MarkdownEditor/tools/media/InsertForm';
import { TableGrid } from '@/components/common/MarkdownEditor/tools/table/TableSelector';
import { buildTableMarkdown } from '@/components/common/MarkdownEditor/tools/table';
import { ProtectedTool } from '@/components/common/MarkdownEditor/tools/protected';
import { PollTool, POLL_TOOL_PERMISSION } from '@/components/common/MarkdownEditor/tools/poll';
import { LotteryTool, LOTTERY_TOOL_PERMISSION } from '@/components/common/MarkdownEditor/tools/lottery';
import { AttachmentTool, ATTACHMENT_TOOL_PERMISSION } from '@/components/common/MarkdownEditor/tools/attachment';

// 所有可收纳进「+ 插入」菜单的工具定义（权限与弹窗组件单一收口）
const INSERT_ITEM_DEFS = {
  table: {
    label: '表格',
    icon: Table2,
    kind: 'popover',
    popoverWidthClass: 'w-auto',
  },
  video: {
    label: MEDIA_TOOL_CONFIG.video.title,
    icon: Video,
    kind: 'popover',
    popoverWidthClass: 'w-80',
  },
  audio: {
    label: MEDIA_TOOL_CONFIG.audio.title,
    icon: Music,
    kind: 'popover',
    popoverWidthClass: 'w-80',
  },
  horizontalRule: {
    label: '分割线',
    icon: Minus,
    kind: 'action',
    run: (editor) => editor.insertBlock('---'),
  },
  protected: {
    label: '回复可见',
    icon: ShieldCheck,
    kind: 'dialog',
    DialogTool: ProtectedTool,
  },
  poll: {
    label: '投票',
    icon: BarChart3,
    kind: 'dialog',
    permission: POLL_TOOL_PERMISSION,
    DialogTool: PollTool,
  },
  lottery: {
    label: '抽奖',
    icon: Gift,
    kind: 'dialog',
    permission: LOTTERY_TOOL_PERMISSION,
    DialogTool: LotteryTool,
  },
  attachment: {
    label: '附件',
    icon: Paperclip,
    kind: 'dialog',
    permission: ATTACHMENT_TOOL_PERMISSION,
    DialogTool: AttachmentTool,
  },
};

/**
 * 「+ 插入」下拉菜单工具：收纳低频与扩展插入项
 */
export function InsertMenu({ items = [], editor, disabled, config }) {
  const { hasPermission } = usePermission();
  const [menuOpen, setMenuOpen] = useState(false);
  // popoverOpen 与 activePopover 拆分，避免 Popover 退场动画期间卸载内容闪烁空框
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [activePopover, setActivePopover] = useState(null);
  const [activeDialog, setActiveDialog] = useState(null);

  const pendingSelectionRef = useRef(null);
  const pendingPopoverActionRef = useRef(null);

  // 切换到预览或禁用状态时关闭所有浮层/弹窗，并清空挂起的延迟动作
  useEffect(() => {
    if (disabled) {
      pendingSelectionRef.current = null;
      pendingPopoverActionRef.current = null;
      setMenuOpen(false);
      setPopoverOpen(false);
      setActiveDialog(null);
    }
  }, [disabled]);

  // 过滤无权限项，并清除首尾与连续的分隔线
  const visibleItems = useMemo(() => {
    const filtered = items.filter((item) => {
      if (item === '|') return true;
      const def = INSERT_ITEM_DEFS[item];
      if (!def) return false;
      if (def.permission && !hasPermission(def.permission)) return false;
      return true;
    });

    const cleaned = [];
    for (const item of filtered) {
      if (item === '|') {
        if (cleaned.length > 0 && cleaned[cleaned.length - 1] !== '|') {
          cleaned.push(item);
        }
      } else {
        cleaned.push(item);
      }
    }
    if (cleaned[cleaned.length - 1] === '|') {
      cleaned.pop();
    }
    return cleaned;
  }, [items, hasPermission]);

  const dialogItemIds = useMemo(
    () => visibleItems.filter((item) => item !== '|' && INSERT_ITEM_DEFS[item]?.DialogTool),
    [visibleItems],
  );

  if (visibleItems.length === 0) {
    return null;
  }

  // DropdownMenu 关闭、焦点锁解除后再执行插入或打开下一层浮层，
  // 避免焦点回弹到触发按钮或破坏 textarea 的原生撤销栈
  const handleMenuCloseAutoFocus = (e) => {
    const nextId = pendingSelectionRef.current;
    pendingSelectionRef.current = null;
    if (!nextId || disabled) return;
    e.preventDefault();

    const def = INSERT_ITEM_DEFS[nextId];
    if (!def) return;

    const kindHandlers = {
      action: () => def.run?.(editor),
      popover: () => {
        setActivePopover(nextId);
        setPopoverOpen(true);
      },
      dialog: () => setActiveDialog(nextId),
    };
    kindHandlers[def.kind]?.();
  };

  // Popover 关闭、焦点锁解除后再落地编辑，保留撤销栈并将光标归还编辑器
  const handlePopoverCloseAutoFocus = (e) => {
    const action = pendingPopoverActionRef.current;
    pendingPopoverActionRef.current = null;
    if (!action || disabled) return;
    e.preventDefault();
    action();
  };

  const handleConfirmTable = (rows, cols) => {
    pendingPopoverActionRef.current = () => {
      editor.insertText(buildTableMarkdown(rows, cols));
    };
    setPopoverOpen(false);
  };

  const handleConfirmMedia = (type, url) => {
    const media = MEDIA_TOOL_CONFIG[type];
    if (!media) return;
    pendingPopoverActionRef.current = () => {
      editor.insertBlock(media.buildBlock(url));
    };
    setPopoverOpen(false);
  };

  const popoverDef = activePopover ? INSERT_ITEM_DEFS[activePopover] : null;
  const mediaConfig = activePopover ? MEDIA_TOOL_CONFIG[activePopover] : null;

  return (
    <>
      <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
        <PopoverAnchor asChild>
          <div className="inline-flex">
            <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 gap-0.5 px-1.5"
                  disabled={disabled}
                  title="插入更多"
                  aria-label="插入更多"
                >
                  <Plus className="h-4 w-4" />
                  <span className="hidden sm:inline text-xs">插入</span>
                  <ChevronDown className="h-3 w-3 opacity-50" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                onCloseAutoFocus={handleMenuCloseAutoFocus}
              >
                {visibleItems.map((item, idx) => {
                  if (item === '|') {
                    return <DropdownMenuSeparator key={`sep-${idx}`} />;
                  }
                  const def = INSERT_ITEM_DEFS[item];
                  const Icon = def.icon;
                  return (
                    <DropdownMenuItem
                      key={item}
                      onSelect={() => {
                        pendingSelectionRef.current = item;
                      }}
                      className="gap-2 cursor-pointer"
                    >
                      <Icon className="h-4 w-4" />
                      <span>{def.label}</span>
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </PopoverAnchor>

        <PopoverContent
          className={cn('p-3', popoverDef?.popoverWidthClass || 'w-80')}
          align="start"
          onCloseAutoFocus={handlePopoverCloseAutoFocus}
        >
          {activePopover === 'table' && (
            <TableGrid onConfirm={handleConfirmTable} />
          )}
          {mediaConfig && (
            <InsertUrlForm
              key={activePopover}
              title={mediaConfig.title}
              placeholder={mediaConfig.placeholder}
              onConfirm={(url) => handleConfirmMedia(activePopover, url)}
            />
          )}
        </PopoverContent>
      </Popover>

      {dialogItemIds.map((id) => {
        const DialogTool = INSERT_ITEM_DEFS[id].DialogTool;
        return (
          <DialogTool
            key={id}
            editor={editor}
            disabled={disabled}
            config={config}
            open={activeDialog === id}
            onOpenChange={(open) => {
              if (!open) setActiveDialog(null);
            }}
          />
        );
      })}
    </>
  );
}
