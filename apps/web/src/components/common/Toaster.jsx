'use client';

import { CheckCircle2, Info, AlertTriangle, ShieldAlert, Loader2 } from 'lucide-react';
import { useTheme } from 'next-themes';
import { Toaster as SonnerToaster } from 'sonner';

/**
 * 全局 Toast 通知容器（顶部居中）
 * - 使用高不透明 popover 表面 + 细腻阴影与语义边框，避免压在正文/代码块上透字发糊
 * - 统一 14px 标题 / 12px 描述 / 16px 图标比例，完整适配多主题与暗色模式
 */
export function Toaster({ ...props }) {
  const { resolvedTheme } = useTheme();

  return (
    <SonnerToaster
      theme={resolvedTheme}
      position="top-center"
      offset={72}
      mobileOffset="calc(env(safe-area-inset-top, 0px) + 12px)"
      visibleToasts={3}
      className="toaster group"
      toastOptions={{
        classNames: {
          toast:
            'group toast bg-popover/95! backdrop-blur-md! text-popover-foreground! ' +
            'border! border-border/80! rounded-xl! shadow-lg! px-3.5! py-3! gap-2.5! ' +
            'data-[type=success]:border-emerald-500/30! ' +
            'data-[type=info]:border-sky-500/30! ' +
            'data-[type=warning]:border-amber-500/35! ' +
            'data-[type=error]:border-destructive/40!',
          title: 'text-sm! font-medium! leading-snug! text-foreground!',
          description: 'text-xs! text-muted-foreground! leading-relaxed!',
          icon: 'm-0! shrink-0!',
          actionButton:
            'bg-primary! text-primary-foreground! text-xs! font-medium! rounded-md! ' +
            'shadow-xs! hover:bg-primary/90!',
          cancelButton:
            'bg-muted! text-muted-foreground! text-xs! font-medium! rounded-md! ' +
            'hover:bg-muted/80!',
        },
      }}
      icons={{
        success: <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />,
        info: <Info className="h-4 w-4 text-sky-600 dark:text-sky-400" />,
        warning: <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />,
        error: <ShieldAlert className="h-4 w-4 text-destructive" />,
        loading: <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />,
      }}
      {...props}
    />
  );
}
