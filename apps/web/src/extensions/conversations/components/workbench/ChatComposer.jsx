'use client';

import { useState, useEffect, useRef } from 'react';
import { Send, Loader2, Smile } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { EmojiPicker } from '@/components/common/Emoji/EmojiPicker';
import { isExtensionEnabled } from '@/extensions';

/**
 * 聊天窗底部输入栏：
 * - 独立维护草稿状态，输入字符时不触发消息列表重渲染
 * - 支持中文/日文输入法 isComposing 保护、表情包插入、不可发信态前置提示条
 */
export function ChatComposer({
  conversationId,
  displayName,
  canSend,
  disableReason,
  maxMessageLength = 2000,
  sending = false,
  onSend,
}) {
  const [draft, setDraft] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const textareaRef = useRef(null);
  const emojisEnabled = isExtensionEnabled('emojis');

  useEffect(() => {
    setDraft('');
    setEmojiOpen(false);
  }, [conversationId]);

  const handleSubmit = () => {
    const trimmed = draft.trim();
    if (!trimmed || sending || !canSend) return;
    if (trimmed.length > maxMessageLength) {
      toast.error(`消息内容不能超过 ${maxMessageLength} 个字符`);
      return;
    }
    setDraft('');
    onSend?.(trimmed);
  };

  const handleInsertEmoji = (code) => {
    const token = `:emoji[${code}]`;
    const textarea = textareaRef.current;
    if (textarea && typeof textarea.selectionStart === 'number') {
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const next = draft.slice(0, start) + token + draft.slice(end);
      if (next.length > maxMessageLength) {
        toast.error(`消息内容不能超过 ${maxMessageLength} 个字符`);
        setEmojiOpen(false);
        return;
      }
      setDraft(next);
      requestAnimationFrame(() => {
        textarea.focus();
        const cursor = start + token.length;
        textarea.setSelectionRange(cursor, cursor);
      });
    } else {
      if (draft.length + token.length > maxMessageLength) {
        toast.error(`消息内容不能超过 ${maxMessageLength} 个字符`);
        setEmojiOpen(false);
        return;
      }
      setDraft((prev) => prev + token);
    }
    setEmojiOpen(false);
  };

  return (
    <footer className="p-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pb-3 border-t border-border/60 bg-card/50 shrink-0">
      {!canSend ? (
        <div className="rounded-xl border border-border/70 bg-muted/50 px-4 py-3 text-center text-xs text-muted-foreground">
          {disableReason || '当前会话暂不支持发送消息'}
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="rounded-xl border border-border/70 bg-background/90 p-1.5 flex items-end gap-1.5 focus-within:ring-1 focus-within:ring-primary/40">
            {emojisEnabled && (
              <Popover open={emojiOpen} onOpenChange={setEmojiOpen}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="选择表情"
                    className="h-9 w-9 shrink-0 text-muted-foreground hover:text-foreground rounded-lg"
                  >
                    <Smile className="h-4.5 w-4.5" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  side="top"
                  align="start"
                  className="w-80 max-w-[calc(100vw-2rem)] p-0"
                >
                  <EmojiPicker onSelect={handleInsertEmoji} />
                </PopoverContent>
              </Popover>
            )}

            <Textarea
              ref={textareaRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                // 中文/日文输入法组字期间按回车绝不误发
                if (e.nativeEvent?.isComposing || e.isComposing) return;
                const isTouch =
                  typeof window !== 'undefined' &&
                  window.matchMedia?.('(pointer: coarse)').matches;
                if (!isTouch && e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder={`发消息给 ${displayName}...`}
              maxLength={maxMessageLength}
              rows={1}
              className="flex-1 min-h-9 max-h-32 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0 py-2 px-2 text-sm"
            />

            <Button
              type="button"
              size="icon"
              aria-label="发送消息"
              disabled={sending || !draft.trim()}
              onClick={handleSubmit}
              className="h-9 w-9 shrink-0 rounded-lg"
            >
              {sending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
            </Button>
          </div>

          <div className="flex items-center justify-between px-1 text-[11px] text-muted-foreground">
            <span className="hidden sm:inline">Enter 发送，Shift + Enter 换行</span>
            <span className="tabular-nums ml-auto">
              {draft.length}/{maxMessageLength}
            </span>
          </div>
        </div>
      )}
    </footer>
  );
}
