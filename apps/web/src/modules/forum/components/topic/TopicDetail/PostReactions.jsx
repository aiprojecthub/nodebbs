'use client';

import { useState, useEffect } from 'react';
import { Loader2, SmilePlus, ThumbsUp } from 'lucide-react';
import { toast } from 'sonner';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { postApi } from '@/modules/forum/api';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';

const ALL_REACTION_EMOJIS = ['👍', '❤️', '🎉', '🚀', '👀', '💡'];
const EXTRA_REACTION_EMOJIS = ['❤️', '🎉', '🚀', '👀', '💡'];

/**
 * 统一表态与点赞胶囊条（GitHub Discussions 风格）
 * - 当传入 `like` prop 时，将主点赞（👍）与多态 Emoji 表情合并为同一行视觉胶囊，
 *   兼容既有 likes 表统计/徽章/通知，同时彻底消除「独立点赞 + 👍 Reaction」的双按钮冗余。
 */
export default function PostReactions({
  postId,
  initialReactions = [],
  disabled = false,
  like = null,
}) {
  const { isAuthenticated, openLoginDialog, isBanned } = useAuth();
  const [reactions, setReactions] = useState(initialReactions);
  const [open, setOpen] = useState(false);
  const [busyEmoji, setBusyEmoji] = useState(null);

  useEffect(() => {
    setReactions(initialReactions || []);
  }, [initialReactions]);

  if (!postId) return null;

  const pickerEmojis = like ? EXTRA_REACTION_EMOJIS : ALL_REACTION_EMOJIS;
  const visibleReactions = like
    ? reactions.filter((r) => r.emoji !== '👍')
    : reactions;

  const handleToggle = async (emoji) => {
    if (!isAuthenticated) {
      openLoginDialog();
      return;
    }
    if (isBanned) {
      toast.error('账号已被封禁，无法表态');
      return;
    }
    if (disabled || busyEmoji) return;

    setOpen(false);
    setBusyEmoji(emoji);

    const prev = reactions;
    const existing = prev.find((r) => r.emoji === emoji);
    let next;
    if (existing) {
      if (existing.reacted) {
        next = existing.count <= 1
          ? prev.filter((r) => r.emoji !== emoji)
          : prev.map((r) => (r.emoji === emoji ? { ...r, count: r.count - 1, reacted: false } : r));
      } else {
        next = prev.map((r) => (r.emoji === emoji ? { ...r, count: r.count + 1, reacted: true } : r));
      }
    } else {
      next = [...prev, { emoji, count: 1, reacted: true }].sort(
        (a, b) => ALL_REACTION_EMOJIS.indexOf(a.emoji) - ALL_REACTION_EMOJIS.indexOf(b.emoji)
      );
    }
    setReactions(next);

    try {
      const res = await postApi.toggleReaction(postId, emoji);
      if (Array.isArray(res?.reactions)) {
        setReactions(res.reactions);
      }
    } catch (err) {
      setReactions(prev);
      toast.error(err?.message || '表态失败');
    } finally {
      setBusyEmoji(null);
    }
  };

  return (
    <div className="flex items-center flex-wrap gap-1.5">
      {/* 合并后的主点赞胶囊（始终居首，复用原 likes 数据与统计） */}
      {like && (
        <button
          type="button"
          onClick={() => {
            if (!isAuthenticated) {
              openLoginDialog();
              return;
            }
            if (isBanned) {
              toast.error('账号已被封禁，无法点赞');
              return;
            }
            like.onToggle?.();
          }}
          disabled={disabled || isBanned || like.loading}
          aria-pressed={Boolean(like.isLiked)}
          title={isBanned ? '账号已被封禁，无法点赞' : like.isLiked ? '取消赞' : '赞'}
          className={cn(
            'inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-xs border transition-colors cursor-pointer tabular-nums active:scale-[0.96]',
            like.isLiked
              ? 'bg-primary/10 border-primary/40 text-primary font-medium'
              : 'bg-muted/40 border-border/70 text-muted-foreground hover:bg-muted hover:text-foreground',
            (disabled || isBanned) && 'opacity-50 cursor-not-allowed'
          )}
        >
          {like.loading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <ThumbsUp className={cn('w-3.5 h-3.5', like.isLiked && 'fill-current')} />
          )}
          <span>{like.count > 0 ? like.count : '赞'}</span>
        </button>
      )}

      {visibleReactions.map((item) => (
        <button
          key={item.emoji}
          type="button"
          onClick={() => handleToggle(item.emoji)}
          disabled={disabled || isBanned || busyEmoji === item.emoji}
          aria-pressed={item.reacted}
          className={cn(
            'inline-flex items-center gap-1 h-7 px-2 rounded-full text-xs border transition-colors cursor-pointer tabular-nums active:scale-[0.96]',
            item.reacted
              ? 'bg-primary/10 border-primary/40 text-primary font-medium'
              : 'bg-muted/40 border-border/70 text-muted-foreground hover:bg-muted hover:text-foreground'
          )}
        >
          <span className="leading-none">{item.emoji}</span>
          <span>{item.count}</span>
        </button>
      ))}

      {!disabled && !isBanned && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="添加表情反应"
              title="添加表情反应"
              className="inline-flex items-center justify-center h-7 w-7 rounded-full border border-dashed border-border/80 text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors cursor-pointer"
            >
              <SmilePlus className="w-3.5 h-3.5" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-auto p-1.5 flex items-center gap-1">
            {pickerEmojis.map((emoji) => {
              const reacted = reactions.some((r) => r.emoji === emoji && r.reacted);
              return (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => handleToggle(emoji)}
                  className={cn(
                    'h-8 w-8 rounded-md flex items-center justify-center text-base hover:bg-accent transition-transform hover:scale-110 cursor-pointer',
                    reacted && 'bg-primary/15 ring-1 ring-primary/30'
                  )}
                >
                  {emoji}
                </button>
              );
            })}
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
