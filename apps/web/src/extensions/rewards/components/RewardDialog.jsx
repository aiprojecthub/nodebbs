'use client';

import { useState, useEffect, useMemo } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Coins, Heart, History, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { rewardsApi, ledgerApi } from '@/lib/api';
import { cn } from '@/lib/utils';
import {
  useDefaultCurrencyName,
  useLedger,
  DEFAULT_CURRENCY_CODE,
} from '@/extensions/ledger/contexts/LedgerContext';
import { formatCredits } from '@/extensions/ledger/utils/formatters';
import { RewardSuccessView } from './RewardSuccessDialog';

const QUICK_AMOUNTS = [1, 5, 10, 20, 50, 100];

export function RewardDialog({
  open,
  onOpenChange,
  targetType = 'post',
  targetId,
  recipientName,
  postId,
  postAuthor,
  onSuccess,
  onViewHistory,
}) {
  const resolvedTargetId = targetId ?? postId;
  const resolvedRecipientName = recipientName ?? postAuthor;
  const currencyName = useDefaultCurrencyName();
  const { defaultCurrency } = useLedger();
  const currencySymbol = defaultCurrency?.symbol;
  const prefersReducedMotion = useReducedMotion();

  const [amount, setAmount] = useState('');
  const [message, setMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [balance, setBalance] = useState(null);
  const [loadingBalance, setLoadingBalance] = useState(false);
  const [minAmount, setMinAmount] = useState(1);
  const [maxAmount, setMaxAmount] = useState(1000);

  // 成功视图状态（在同一 Dialog 遮罩内切换，避免双弹窗闪烁）
  const [showSuccess, setShowSuccess] = useState(false);
  const [successAmount, setSuccessAmount] = useState(0);

  useEffect(() => {
    if (!open) return undefined;

    let cancelled = false;
    setAmount('');
    setMessage('');
    setShowSuccess(false);
    setSuccessAmount(0);

    const fetchBalance = async () => {
      setLoadingBalance(true);
      try {
        const accounts = await ledgerApi.getAccounts();
        if (cancelled) return;

        const creditsAccount = accounts.find(
          (a) => a.currency.code === DEFAULT_CURRENCY_CODE,
        );

        if (creditsAccount) {
          setBalance(Number(creditsAccount.balance));

          if (creditsAccount.currency.config) {
            try {
              const config =
                typeof creditsAccount.currency.config === 'string'
                  ? JSON.parse(creditsAccount.currency.config)
                  : creditsAccount.currency.config;

              if (config.reward_min_amount?.value) {
                setMinAmount(Number(config.reward_min_amount.value));
              }

              if (config.reward_max_amount?.value) {
                setMaxAmount(Number(config.reward_max_amount.value));
              }
            } catch (e) {
              console.error('解析货币配置失败:', e);
            }
          }
        }
      } catch (error) {
        console.error('获取账户信息失败:', error);
      } finally {
        if (!cancelled) {
          setLoadingBalance(false);
        }
      }
    };

    fetchBalance();

    return () => {
      cancelled = true;
    };
  }, [open]);

  const parsedAmount = useMemo(() => {
    if (amount.trim() === '') return null;
    const n = Number(amount);
    return Number.isInteger(n) ? n : NaN;
  }, [amount]);

  const validationError = useMemo(() => {
    if (parsedAmount === null) return '';
    if (Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      return '请输入有效的整数金额';
    }
    if (parsedAmount < minAmount) {
      return `打赏金额不能低于 ${formatCredits(minAmount)} ${currencyName}`;
    }
    if (parsedAmount > maxAmount) {
      return `打赏金额不能超过 ${formatCredits(maxAmount)} ${currencyName}`;
    }
    if (balance !== null && parsedAmount > balance) {
      return `${currencyName}余额不足`;
    }
    return '';
  }, [parsedAmount, minAmount, maxAmount, balance, currencyName]);

  const isAmountValid = parsedAmount !== null && !validationError;

  const handleQuickSelect = (value) => {
    setAmount(String(value));
  };

  const handleAmountChange = (e) => {
    const raw = e.target.value;
    // 仅允许空值或非负数字输入，避免小数点与科学计数法干扰
    if (raw === '' || /^\d+$/.test(raw)) {
      setAmount(raw);
    }
  };

  const handleSubmit = async (e) => {
    if (e) e.preventDefault();

    if (parsedAmount === null || Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      toast.error('请输入有效的打赏金额');
      return;
    }

    if (validationError) {
      toast.error(validationError);
      return;
    }

    setIsSubmitting(true);
    try {
      await rewardsApi.rewardTarget(
        targetType,
        resolvedTargetId,
        parsedAmount,
        message.trim() || undefined,
      );

      if (balance !== null) {
        setBalance(balance - parsedAmount);
      }

      if (onSuccess) {
        onSuccess(parsedAmount);
      }

      setSuccessAmount(parsedAmount);
      setAmount('');
      setMessage('');
      setShowSuccess(true);
    } catch (error) {
      toast.error(error.message || '打赏失败');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClose = () => {
    if (isSubmitting) return;
    onOpenChange(false);
  };

  const viewTransition = prefersReducedMotion
    ? { duration: 0 }
    : { duration: 0.18, ease: [0.2, 0, 0, 1] };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && isSubmitting) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        className="sm:max-w-[425px] flex flex-col p-0 gap-0 overflow-hidden"
        style={{ maxHeight: 'calc(100dvh - 2rem)' }}
      >
        <AnimatePresence mode="wait" initial={false}>
          {showSuccess ? (
            <motion.div
              key="success"
              initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
              transition={viewTransition}
            >
              <RewardSuccessView
                active={open && showSuccess}
                amount={successAmount}
                recipientName={resolvedRecipientName}
                onClose={handleClose}
                onViewHistory={onViewHistory}
              />
            </motion.div>
          ) : (
            <motion.form
              key="form"
              onSubmit={handleSubmit}
              initial={prefersReducedMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
              transition={viewTransition}
              className="flex flex-col min-h-0 flex-1"
            >
              {/* Header：固定左对齐，右侧预留关闭按钮空间 */}
              <DialogHeader className="shrink-0 p-6 pb-4 pr-12 text-left">
                <DialogTitle className="flex items-center gap-2.5 min-w-0">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-amber-500/12 text-amber-600 dark:bg-amber-400/15 dark:text-amber-400">
                    <Coins className="size-4" />
                  </span>
                  <span className="truncate">
                    打赏 {resolvedRecipientName}
                  </span>
                </DialogTitle>
                <DialogDescription>
                  向优质内容的创作者表示感谢
                </DialogDescription>
              </DialogHeader>

              {/* Body：可滚动区域 */}
              <div className="flex-1 min-h-0 overflow-y-auto px-6 pb-2 space-y-4">
                {/* 余额卡片 + 查看记录 */}
                <div className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/50 px-3.5 py-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-xs text-muted-foreground shrink-0">
                      当前余额
                    </span>
                    {loadingBalance && balance === null ? (
                      <span className="inline-block h-4 w-14 animate-pulse rounded bg-muted-foreground/15" />
                    ) : (
                      <span className="inline-flex items-baseline gap-1 font-semibold text-sm text-foreground tabular-nums truncate">
                        {currencySymbol ? (
                          <span className="text-xs">{currencySymbol}</span>
                        ) : (
                          <Coins className="size-3.5 self-center text-amber-600 dark:text-amber-400 shrink-0" />
                        )}
                        <span>
                          {balance !== null ? formatCredits(balance) : '-'}
                        </span>
                        <span className="text-xs font-normal text-muted-foreground">
                          {currencyName}
                        </span>
                      </span>
                    )}
                  </div>

                  {onViewHistory && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="-mr-1.5 gap-1 text-muted-foreground hover:text-foreground shrink-0"
                      onClick={onViewHistory}
                    >
                      <History className="size-3.5" />
                      记录
                    </Button>
                  )}
                </div>

                {/* 快速选择金额 */}
                <div className="space-y-2" role="group" aria-label="快速选择打赏金额">
                  <div className="text-sm font-medium leading-none">
                    快速选择
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {QUICK_AMOUNTS.map((value) => {
                      const isSelected = amount === String(value);
                      const isOutOfRange = value < minAmount || value > maxAmount;
                      const isInsufficient = balance !== null && value > balance;
                      const isDisabled = isOutOfRange || isInsufficient || isSubmitting;

                      return (
                        <Button
                          key={value}
                          type="button"
                          variant="outline"
                          disabled={isDisabled}
                          onClick={() => handleQuickSelect(value)}
                          aria-pressed={isSelected}
                          className={cn(
                            'h-10 gap-1.5 font-semibold tabular-nums transition-[color,background-color,border-color,transform] active:scale-[0.96]',
                            isSelected
                              ? 'border-amber-500/80 bg-amber-500/12 text-amber-700 hover:bg-amber-500/15 hover:text-amber-700 dark:border-amber-400/70 dark:bg-amber-400/15 dark:text-amber-300 dark:hover:bg-amber-400/20 dark:hover:text-amber-300 shadow-none'
                              : 'hover:border-amber-500/40 hover:bg-amber-500/5',
                          )}
                        >
                          {currencySymbol ? (
                            <span className="text-xs leading-none">
                              {currencySymbol}
                            </span>
                          ) : (
                            <Coins
                              className={cn(
                                'size-3.5 shrink-0',
                                isSelected
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-amber-500/80 dark:text-amber-400/80',
                              )}
                            />
                          )}
                          <span>{formatCredits(value)}</span>
                        </Button>
                      );
                    })}
                  </div>
                </div>

                {/* 自定义金额 */}
                <div className="space-y-2">
                  <Label htmlFor="reward-amount">打赏金额</Label>
                  <div className="relative">
                    <Input
                      id="reward-amount"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder={`输入金额 (${formatCredits(minAmount)}-${formatCredits(maxAmount)})`}
                      value={amount}
                      onChange={handleAmountChange}
                      disabled={isSubmitting}
                      aria-invalid={Boolean(validationError)}
                      className="pr-16 tabular-nums"
                    />
                    <span className="pointer-events-none select-none absolute right-3 top-1/2 -translate-y-1/2 max-w-16 truncate text-xs text-muted-foreground">
                      {currencyName}
                    </span>
                  </div>
                  {validationError ? (
                    <p className="text-xs text-destructive" role="alert">
                      {validationError}
                    </p>
                  ) : (
                    <p className="text-xs text-muted-foreground tabular-nums">
                      单次支持 {formatCredits(minAmount)} – {formatCredits(maxAmount)} {currencyName}
                    </p>
                  )}
                </div>

                {/* 打赏留言 */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="reward-message">留言（可选）</Label>
                    <span
                      className={cn(
                        'text-xs tabular-nums',
                        message.length >= 180
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-muted-foreground',
                      )}
                    >
                      {message.length}/200
                    </span>
                  </div>
                  <Textarea
                    id="reward-message"
                    placeholder="给作者写一句鼓励的话..."
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    disabled={isSubmitting}
                    maxLength={200}
                    rows={3}
                    className="resize-none"
                  />
                </div>
              </div>

              {/* Footer：取消 + 带金额回显的确认按钮 */}
              <DialogFooter className="shrink-0 p-6 pt-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleClose}
                  disabled={isSubmitting}
                >
                  取消
                </Button>
                <Button
                  type="submit"
                  disabled={isSubmitting || !isAmountValid}
                  className="active:scale-[0.98]"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      打赏中...
                    </>
                  ) : (
                    <>
                      <Heart className="size-4" />
                      <span className="tabular-nums">
                        {isAmountValid
                          ? `确认打赏 ${formatCredits(parsedAmount)} ${currencyName}`
                          : '确认打赏'}
                      </span>
                    </>
                  )}
                </Button>
              </DialogFooter>
            </motion.form>
          )}
        </AnimatePresence>
      </DialogContent>
    </Dialog>
  );
}
