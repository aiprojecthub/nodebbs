'use client';

import { useState, useCallback, useEffect, useMemo } from 'react';
import { Loader2, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';

// ============= 共享内容组件 =============
function ConfirmPopoverContent({
  title = '确认操作',
  description,
  confirmText = '确认',
  cancelText = '取消',
  variant = 'default',
  loading = false,
  onConfirm,
  onCancel,
}) {
  const isDestructive = variant === 'destructive';

  return (
    <div className="space-y-3">
      {/* 标题区域 */}
      <div className="flex items-start gap-3">
        {isDestructive && (
          <div className="h-8 w-8 rounded-full bg-destructive/10 flex items-center justify-center shrink-0">
            <AlertTriangle className="h-4 w-4 text-destructive" />
          </div>
        )}
        <div className="space-y-1 flex-1">
          <h4 className="font-medium text-sm leading-none">{title}</h4>
          {description && (
            <p className="text-xs text-muted-foreground">{description}</p>
          )}
        </div>
      </div>

      {/* 按钮区域 */}
      <div className="flex justify-end gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={onCancel}
          disabled={loading}
          className="h-8"
          autoFocus
        >
          {cancelText}
        </Button>
        <Button
          variant={isDestructive ? 'destructive' : 'default'}
          size="sm"
          onClick={onConfirm}
          disabled={loading}
          className="h-8 gap-1.5"
        >
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {confirmText}
        </Button>
      </div>
    </div>
  );
}

// ============= 全局状态管理（类似 sonner toast） =============
let listeners = [];
let memoryState = {
  id: 0,
  open: false,
  position: { x: 0, y: 0, width: 0, height: 0 },
  triggerElement: null,
  options: {},
  resolve: null,
};

function dispatch(action) {
  memoryState = { ...memoryState, ...action };
  listeners.forEach((listener) => listener(memoryState));
}

function subscribe(listener) {
  listeners.push(listener);
  return () => {
    listeners = listeners.filter((l) => l !== listener);
  };
}

function createVirtualRect(x, y, width = 0, height = 0) {
  return {
    x,
    y,
    width,
    height,
    top: y,
    left: x,
    right: x + width,
    bottom: y + height,
  };
}

/**
 * 查找持久存在的触发元素（自动检测回退机制）
 * 支持 Radix UI 的 DropdownMenu、Popover 等组件
 * 当从这些组件的菜单项触发时，会自动找到对应的触发器按钮
 */
function findPersistentTrigger(element) {
  if (!element) return null;

  // 检测 Radix Popper（DropdownMenu、Popover 等）
  const popperContent = element.closest('[data-radix-popper-content-wrapper]');

  if (popperContent) {
    // 方法1：通过 aria-controls 找到触发器
    const popperId = popperContent.querySelector('[data-radix-menu-content]')?.id;
    if (popperId) {
      const trigger = document.querySelector(`[aria-controls="${popperId}"]`);
      if (trigger) return trigger;
    }

    // 方法2：查找当前打开状态的触发器
    const openTrigger = document.querySelector('[data-state="open"][aria-haspopup="menu"]');
    if (openTrigger) return openTrigger;
  }

  // 未检测到特殊场景，返回原元素
  return element;
}

/**
 * confirm - 函数式确认弹出层
 *
 * @param {Event|null} event - 触发事件，用于定位弹出层
 * @param {Object} options - 配置选项
 * @param {HTMLElement} options.anchorElement - 可选，明确指定锚点元素（优先级最高）
 * @param {string} options.title - 标题
 * @param {string} options.description - 描述
 * @param {string} options.confirmText - 确认按钮文本
 * @param {string} options.cancelText - 取消按钮文本
 * @param {'default'|'destructive'} options.variant - 样式变体
 *
 * @example
 * // 基础用法（自动定位）
 * const confirmed = await confirm(e, { title: '确认删除' });
 *
 * @example
 * // 指定锚点元素（推荐用于动态卸载的场景）
 * const buttonRef = useRef(null);
 * const confirmed = await confirm(e, {
 *   anchorElement: buttonRef.current,
 *   title: '确认删除',
 * });
 */
export function confirm(event, options = {}) {
  let position = { x: 0, y: 0, width: 0, height: 0 };
  let anchorElement = null;

  // 优先级：anchorElement > 自动检测持久元素 > event.currentTarget
  if (options.anchorElement && options.anchorElement instanceof HTMLElement) {
    anchorElement = options.anchorElement;
  } else {
    anchorElement = findPersistentTrigger(event?.currentTarget);
  }

  if (anchorElement) {
    const rect = anchorElement.getBoundingClientRect();
    position = {
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
    };
  } else if (event?.clientX !== undefined) {
    position = {
      x: event.clientX,
      y: event.clientY,
      width: 0,
      height: 0,
    };
  } else if (typeof window !== 'undefined') {
    position = {
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
      width: 0,
      height: 0,
    };
  }

  return new Promise((resolve) => {
    if (memoryState.open && memoryState.resolve) {
      memoryState.resolve(false);
    }
    dispatch({
      id: memoryState.id + 1,
      open: true,
      position,
      triggerElement: anchorElement,
      options,
      resolve,
    });
  });
}

// ============= Portal 组件（放在 layout 中渲染弹出层） =============
// 使用 Radix Popover (modal) + virtualRef，使其在 Dialog / Drawer 等 Radix 模态层内部
// 自动接入同一个 DismissableLayer 与 FocusScope 栈，避免 pointer-events 锁死与焦点争夺。
export function ConfirmPopoverPortal() {
  const [state, setState] = useState(memoryState);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    return subscribe(setState);
  }, []);

  // 每次打开新确认框时重置 loading，避免上一轮异步回调影响新弹窗
  useEffect(() => {
    setLoading(false);
  }, [state.id]);

  const virtualAnchorRef = useMemo(() => {
    const { triggerElement, position } = state;
    const virtualElement = {
      getBoundingClientRect() {
        if (triggerElement && triggerElement.isConnected) {
          const rect = triggerElement.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            return rect;
          }
        }
        return createVirtualRect(
          position.x,
          position.y,
          position.width,
          position.height,
        );
      },
    };
    if (triggerElement && triggerElement.isConnected) {
      virtualElement.contextElement = triggerElement;
    }
    return { current: virtualElement };
  }, [state.id, state.triggerElement, state.position]);

  const handleConfirm = useCallback(async () => {
    if (loading || !state.open) return;

    const currentId = state.id;
    const currentResolve = state.resolve;
    setLoading(true);
    try {
      if (state.options.onConfirm) {
        await state.options.onConfirm();
      }
      // 仅当期间未被新的 confirm() 替换时才关闭弹窗，避免误关新确认框并悬空其 Promise
      if (memoryState.id === currentId) {
        currentResolve?.(true);
        dispatch({ open: false, resolve: null });
      }
    } catch (error) {
      console.error('ConfirmPopover onConfirm error:', error);
    } finally {
      if (memoryState.id === currentId) {
        setLoading(false);
      }
    }
  }, [loading, state]);

  const handleCancel = useCallback(() => {
    if (loading || !state.open) return;
    state.resolve?.(false);
    dispatch({ open: false, resolve: null });
  }, [loading, state]);

  const handleOpenChange = useCallback(
    (open) => {
      if (!open) {
        handleCancel();
      }
    },
    [handleCancel],
  );

  return (
    <Popover open={state.open} onOpenChange={handleOpenChange} modal>
      <PopoverAnchor virtualRef={virtualAnchorRef} />
      <PopoverContent
        side={state.options?.side || 'top'}
        align={state.options?.align || 'center'}
        sideOffset={state.options?.sideOffset ?? 8}
        collisionPadding={16}
        className={cn('z-60 w-72 p-4 shadow-lg', state.options?.className)}
        onEscapeKeyDown={(e) => {
          if (loading) e.preventDefault();
        }}
        onInteractOutside={(e) => {
          if (loading) e.preventDefault();
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (state.triggerElement?.isConnected && !state.triggerElement.disabled) {
            state.triggerElement.focus({ preventScroll: true });
          }
        }}
      >
        <ConfirmPopoverContent
          {...state.options}
          loading={loading}
          onConfirm={handleConfirm}
          onCancel={handleCancel}
        />
      </PopoverContent>
    </Popover>
  );
}

// ============= 组件式 API =============
/**
 * ConfirmPopover - 确认弹出层组件（组件式）
 *
 * @example
 * <ConfirmPopover title="确认删除" onConfirm={handleDelete}>
 *   <Button>删除</Button>
 * </ConfirmPopover>
 */
export function ConfirmPopover({
  title,
  description,
  confirmText,
  cancelText,
  variant = 'default',
  onConfirm,
  children,
  disabled = false,
  align = 'center',
  side = 'top',
  sideOffset = 8,
  className,
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleConfirm = useCallback(async () => {
    if (loading) return;

    setLoading(true);
    try {
      await onConfirm?.();
      setOpen(false);
    } catch (error) {
      console.error('ConfirmPopover onConfirm error:', error);
    } finally {
      setLoading(false);
    }
  }, [loading, onConfirm]);

  const handleCancel = useCallback(() => {
    if (loading) return;
    setOpen(false);
  }, [loading]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={disabled}>
        {children}
      </PopoverTrigger>
      <PopoverContent
        align={align}
        side={side}
        sideOffset={sideOffset}
        className={cn('z-60 w-72 p-4', className)}
      >
        <ConfirmPopoverContent
          title={title}
          description={description}
          confirmText={confirmText}
          cancelText={cancelText}
          variant={variant}
          loading={loading}
          onConfirm={handleConfirm}
          onCancel={handleCancel}
        />
      </PopoverContent>
    </Popover>
  );
}

export default ConfirmPopover;
