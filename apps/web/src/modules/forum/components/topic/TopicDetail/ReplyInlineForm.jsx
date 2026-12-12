'use client';

import dynamic from 'next/dynamic';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

const MarkdownEditor = dynamic(
  () => import('@/components/common/MarkdownEditor'),
  { ssr: false }
);

/**
 * 楼中楼回复表单
 * 原子组件
 *
 * @param {Object} props
 * @param {Object} props.reply - 目标回复数据
 * @param {string} props.replyContent - 回复内容
 * @param {Function} props.onReplyChange - 内容变化回调
 * @param {Function} props.onSubmit - 提交回调
 * @param {Function} props.onCancel - 取消回调
 * @param {boolean} props.submitting - 是否正在提交
 */
export default function ReplyInlineForm({
  reply,
  replyContent,
  onReplyChange,
  onSubmit,
  onCancel,
  submitting,
}) {
  return (
    <div className="bg-muted/30 rounded-lg p-3 sm:p-4 border border-border/60">
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground mb-2">
        <span className="flex items-center gap-1 min-w-0">
          <span className="shrink-0">回复</span>
          <span className="font-medium text-foreground truncate">@{reply.userName || reply.userUsername}</span>
        </span>
        <span className="hidden sm:inline shrink-0">Ctrl/Cmd + Enter 发送 · Esc 取消</span>
      </div>
      <MarkdownEditor
        editorClassName="min-h-28 max-h-[35dvh] lg:max-h-70"
        placeholder="写下你的回复..."
        value={replyContent}
        onChange={onReplyChange}
        disabled={submitting}
        minimal
        autoFocus
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            onSubmit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          }
        }}
        uploadType="topics"
      />
      <div className="flex items-center justify-end gap-2 mt-3">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={submitting} className="h-8">取消</Button>
        <Button size="sm" onClick={onSubmit} disabled={submitting || !replyContent.trim()} className="h-8">
          {submitting ? (<><Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> 提交中...</>) : '发表回复'}
        </Button>
      </div>
    </div>
  );
}
