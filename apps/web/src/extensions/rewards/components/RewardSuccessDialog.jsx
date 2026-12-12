'use client';

import { useEffect } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import confetti from 'canvas-confetti';
import { Coins, Heart } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import {
  useDefaultCurrencyName,
  useLedger,
} from '@/extensions/ledger/contexts/LedgerContext';
import { formatCredits } from '@/extensions/ledger/utils/formatters';

/**
 * 根据打赏金额分级触发彩带动画，尊重 prefers-reduced-motion 并返回清理函数
 * @param {number} amount
 * @returns {Function} cleanup
 */
function launchRewardConfetti(amount) {
  if (typeof window === 'undefined') return () => {};
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
    return () => {};
  }

  let secondaryTimer = null;
  let rafId = null;
  let cancelled = false;

  const defaults = {
    origin: { y: 0.68 },
    zIndex: 9999,
  };

  function fire(particleRatio, opts) {
    if (cancelled) return;
    confetti({
      ...defaults,
      ...opts,
      particleCount: Math.floor(180 * particleRatio),
    });
  }

  // Level 1: 小额 (< 10)
  if (amount < 10) {
    fire(0.45, {
      spread: 45,
      startVelocity: 42,
      scalar: 0.85,
      colors: ['#F59E0B', '#FBBF24', '#FB7185'],
    });
    return () => {
      cancelled = true;
    };
  }

  // Level 2: 中额 (10 - 99)
  if (amount < 100) {
    const colors = ['#F59E0B', '#FBBF24', '#FB7185', '#F43F5E'];
    fire(0.25, { spread: 28, startVelocity: 52, colors });
    fire(0.2, { spread: 60, colors });
    fire(0.3, { spread: 95, decay: 0.91, scalar: 0.85, colors });
    fire(0.1, { spread: 120, startVelocity: 26, decay: 0.92, scalar: 1.15, colors });
    return () => {
      cancelled = true;
    };
  }

  // Level 3: 大额 (100 - 499)
  if (amount < 500) {
    const colors = ['#F59E0B', '#FBBF24', '#FB7185', '#F43F5E', '#EA580C'];
    fire(0.3, { spread: 60, startVelocity: 58, colors });
    fire(0.3, { spread: 100, decay: 0.9, scalar: 1.0, colors });
    fire(0.2, { spread: 135, startVelocity: 30, decay: 0.9, scalar: 1.15, colors });
    secondaryTimer = setTimeout(() => {
      fire(0.2, { spread: 115, startVelocity: 45, colors });
    }, 200);
    return () => {
      cancelled = true;
      if (secondaryTimer) clearTimeout(secondaryTimer);
    };
  }

  // Level 4: 超大额 (500+)
  const end = Date.now() + 900;
  const colors = ['#F59E0B', '#FBBF24', '#FB7185', '#F43F5E', '#FDE68A'];

  const frame = () => {
    if (cancelled) return;
    confetti({
      particleCount: 3,
      angle: 60,
      spread: 55,
      origin: { x: 0 },
      colors,
      zIndex: 9999,
    });
    confetti({
      particleCount: 3,
      angle: 120,
      spread: 55,
      origin: { x: 1 },
      colors,
      zIndex: 9999,
    });

    if (Date.now() < end) {
      rafId = requestAnimationFrame(frame);
    }
  };
  frame();

  return () => {
    cancelled = true;
    if (rafId) cancelAnimationFrame(rafId);
  };
}

/**
 * 打赏成功内容视图（可在同一 Dialog 内与表单平滑切换，也可由 RewardSuccessDialog 独立包裹）
 * 遵循全站 5 套主题（浅/深模式）语义配色
 * @param {Object} props
 * @param {boolean} props.active - 是否处于激活展示态（用于触发彩带）
 * @param {number} props.amount - 打赏金额
 * @param {string} [props.recipientName] - 受赏人名称
 * @param {Function} props.onClose - 关闭回调
 * @param {Function} [props.onViewHistory] - 查看打赏记录回调
 */
export function RewardSuccessView({
  active = true,
  amount,
  recipientName,
  onClose,
  onViewHistory,
}) {
  const currencyName = useDefaultCurrencyName();
  const { defaultCurrency } = useLedger();
  const prefersReducedMotion = useReducedMotion();
  const currencySymbol = defaultCurrency?.symbol;

  useEffect(() => {
    if (!active) return undefined;

    let cleanupConfetti = () => {};
    const timer = setTimeout(() => {
      cleanupConfetti = launchRewardConfetti(amount);
    }, 180);

    return () => {
      clearTimeout(timer);
      cleanupConfetti();
    };
  }, [active, amount]);

  return (
    <div className="relative flex flex-col items-center text-center px-6 pt-10 pb-6 overflow-hidden">
      {/* 顶部柔和氛围光：适配 5 套主题的浅/深模式 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-36 bg-linear-to-b from-amber-500/12 via-amber-500/4 to-transparent dark:from-amber-400/14 dark:via-amber-400/4"
      />

      {/* 心意徽章 */}
      <motion.div
        initial={prefersReducedMotion ? false : { scale: 0.72, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={
          prefersReducedMotion
            ? { duration: 0 }
            : { type: 'spring', stiffness: 360, damping: 24 }
        }
        className="relative z-10 mb-5 flex size-16 items-center justify-center rounded-full bg-amber-500/12 ring-1 ring-amber-500/25 dark:bg-amber-400/15 dark:ring-amber-400/30"
      >
        <Heart className="size-8 text-rose-500 fill-rose-500 dark:text-rose-400 dark:fill-rose-400" />
      </motion.div>

      {/* 标题与金额 */}
      <motion.div
        initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={
          prefersReducedMotion
            ? { duration: 0 }
            : { delay: 0.08, duration: 0.22, ease: [0.2, 0, 0, 1] }
        }
        className="relative z-10 flex flex-col items-center w-full"
      >
        <DialogTitle className="text-xl font-semibold tracking-tight text-foreground text-balance">
          打赏成功
        </DialogTitle>

        <div className="mt-4 inline-flex items-baseline gap-1.5 rounded-full bg-amber-500/10 px-4 py-1.5 ring-1 ring-amber-500/20 dark:bg-amber-400/12 dark:ring-amber-400/25">
          {currencySymbol ? (
            <span className="text-base leading-none">{currencySymbol}</span>
          ) : (
            <Coins className="size-4 self-center shrink-0 text-amber-600 dark:text-amber-400" />
          )}
          <span className="text-2xl font-bold tabular-nums tracking-tight text-amber-700 dark:text-amber-300">
            {formatCredits(amount)}
          </span>
          <span className="text-sm font-medium text-amber-700/80 dark:text-amber-300/80">
            {currencyName}
          </span>
        </div>

        <DialogDescription className="mt-3 max-w-xs text-sm leading-relaxed text-muted-foreground text-pretty">
          {recipientName
            ? `已送达给 ${recipientName}，您的支持是创作者最大的动力`
            : '您的支持是创作者最大的动力'}
        </DialogDescription>
      </motion.div>

      {/* 操作区 */}
      <motion.div
        initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={
          prefersReducedMotion
            ? { duration: 0 }
            : { delay: 0.16, duration: 0.2, ease: [0.2, 0, 0, 1] }
        }
        className="relative z-10 mt-7 flex w-full flex-col gap-2"
      >
        <Button
          type="button"
          className="w-full active:scale-[0.98]"
          onClick={onClose}
        >
          完成
        </Button>
        {onViewHistory && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full text-muted-foreground hover:text-foreground"
            onClick={onViewHistory}
          >
            查看打赏记录
          </Button>
        )}
      </motion.div>
    </div>
  );
}

/**
 * 独立打赏成功对话框（向后兼容外部直接调用）
 * @param {Object} props
 * @param {boolean} props.open
 * @param {Function} props.onOpenChange
 * @param {number} props.amount - 打赏金额
 * @param {string} [props.recipientName] - 受赏人名称
 * @param {Function} [props.onViewHistory] - 查看打赏记录回调
 */
export function RewardSuccessDialog({
  open,
  onOpenChange,
  amount,
  recipientName,
  onViewHistory,
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[400px] p-0 gap-0 overflow-hidden">
        <RewardSuccessView
          active={open}
          amount={amount}
          recipientName={recipientName}
          onClose={() => onOpenChange(false)}
          onViewHistory={onViewHistory}
        />
      </DialogContent>
    </Dialog>
  );
}
