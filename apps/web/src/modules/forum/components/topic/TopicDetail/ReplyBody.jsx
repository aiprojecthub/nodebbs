'use client';

import dynamic from 'next/dynamic';
import { Button } from '@/components/ui/button';
import { Pencil, Loader2 } from 'lucide-react';
import MarkdownRender from '@/components/common/MarkdownRender';

const MarkdownEditor = dynamic(
  () => import('@/components/common/MarkdownEditor'),
  { ssr: false }
);

/**
 * 回复正文内容 + 编辑模式
 * 默认完整展示优质长回复（移除激进的 300px 截断，避免长回答与最佳答案阅读受阻）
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

  return (
    <div className="max-w-none prose prose-stone dark:prose-invert prose-sm sm:prose-base wrap-break-word">
      <MarkdownRender content={content} />
    </div>
  );
}
