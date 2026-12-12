'use client';

import { useEffect, useState } from 'react';
import { History, RotateCcw, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import UserAvatar from '@/components/user/UserAvatar';
import Time from '@/components/common/Time';
import { confirm } from '@/components/common/ConfirmPopover';
import { postApi } from '@/modules/forum/api';

/**
 * 轻量逐行 Diff 计算（LCS 算法，用于编辑历史对比）
 */
function computeLineDiff(beforeText = '', afterText = '') {
  const a = String(beforeText).split('\n');
  const b = String(afterText).split('\n');
  const m = a.length;
  const n = b.length;

  // 防止极端超长文本 O(m*n) 过大，超出阈值退化为块对比
  if (m * n > 250000) {
    return [
      ...a.map((text) => ({ type: 'removed', text })),
      ...b.map((text) => ({ type: 'added', text })),
    ];
  }

  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const lines = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      lines.push({ type: 'same', text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ type: 'removed', text: a[i] });
      i++;
    } else {
      lines.push({ type: 'added', text: b[j] });
      j++;
    }
  }
  while (i < m) lines.push({ type: 'removed', text: a[i++] });
  while (j < n) lines.push({ type: 'added', text: b[j++] });
  return lines;
}

/**
 * 帖子编辑历史与 Diff 回滚弹窗
 */
export default function PostRevisionsDialog({ open, onOpenChange, postId, onRestored }) {
  const [loading, setLoading] = useState(false);
  const [revisions, setRevisions] = useState([]);
  const [canRestore, setCanRestore] = useState(false);
  const [restoringId, setRestoringId] = useState(null);

  useEffect(() => {
    if (!open || !postId) return;
    let cancelled = false;
    setLoading(true);
    postApi
      .getRevisions(postId)
      .then((res) => {
        if (cancelled) return;
        setRevisions(res?.items || []);
        setCanRestore(Boolean(res?.canRestore));
      })
      .catch((err) => {
        if (!cancelled) {
          toast.error(err?.message || '加载编辑历史失败');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, postId]);

  const handleRestore = async (rev) => {
    if (restoringId) return;
    setRestoringId(rev.id);
    try {
      await postApi.restoreRevision(postId, rev.id);
      toast.success(`已回滚至版本 v${rev.version} 修改前的内容`);
      onOpenChange(false);
      onRestored?.();
    } catch (err) {
      toast.error(err?.message || '回滚失败');
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <History className="w-4 h-4 text-primary" />
            编辑历史
          </DialogTitle>
          <DialogDescription>
            查看该内容的历次修改对比（红色为删除内容，绿色为新增内容）。
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="w-4 h-4 animate-spin" />
            加载历史记录...
          </div>
        ) : revisions.length === 0 ? (
          <div className="py-10 text-center text-sm text-muted-foreground">
            暂无已记录的编辑版本快照
          </div>
        ) : (
          <div className="space-y-4">
            {revisions.map((rev) => {
              const diffLines = computeLineDiff(rev.previousContent, rev.newContent);
              const titleChanged = rev.previousTitle && rev.newTitle && rev.previousTitle !== rev.newTitle;

              return (
                <div key={rev.id} className="border border-border rounded-lg overflow-hidden">
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-muted/40 border-b border-border flex-wrap">
                    <div className="flex items-center gap-2 min-w-0 text-xs">
                      <span className="font-mono font-semibold text-primary tabular-nums">
                        v{rev.version}
                      </span>
                      <UserAvatar
                        url={rev.editorAvatar}
                        name={rev.editorName || rev.editorUsername || '未知'}
                        size="xs"
                      />
                      <span className="font-medium text-foreground truncate">
                        {rev.editorName || rev.editorUsername || '系统'}
                      </span>
                      <span className="text-muted-foreground">
                        <Time date={rev.createdAt} fromNow />
                      </span>
                      {rev.reason && (
                        <span className="text-muted-foreground truncate">· {rev.reason}</span>
                      )}
                    </div>

                    {canRestore && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        disabled={restoringId === rev.id}
                        onClick={async (e) => {
                          const ok = await confirm(e, {
                            title: `确认回滚至 v${rev.version} 修改前的内容？`,
                            description: '当前正文将被覆盖，系统会自动保留本次回滚前的版本快照。',
                            confirmText: '确认回滚',
                          });
                          if (ok) {
                            handleRestore(rev);
                          }
                        }}
                      >
                        {restoringId === rev.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <RotateCcw className="w-3 h-3" />
                        )}
                        回滚至此版本前
                      </Button>
                    )}
                  </div>

                  {titleChanged && (
                    <div className="px-3.5 py-2 border-b border-border/60 text-xs space-y-1 bg-muted/15">
                      <div className="text-destructive line-through wrap-break-word">
                        标题：{rev.previousTitle}
                      </div>
                      <div className="text-chart-2 font-medium wrap-break-word">
                        标题：{rev.newTitle}
                      </div>
                    </div>
                  )}

                  <div className="p-3 font-mono text-xs overflow-x-auto max-h-64 overflow-y-auto space-y-0.5 bg-background">
                    {diffLines.map((line, idx) => (
                      <div
                        key={idx}
                        className={
                          line.type === 'added'
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 px-2 py-0.5 rounded-xs whitespace-pre-wrap wrap-break-word'
                            : line.type === 'removed'
                              ? 'bg-destructive/10 text-destructive px-2 py-0.5 rounded-xs whitespace-pre-wrap wrap-break-word'
                              : 'text-muted-foreground px-2 py-0.5 whitespace-pre-wrap wrap-break-word'
                        }
                      >
                        <span className="inline-block w-4 select-none opacity-60">
                          {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                        </span>
                        {line.text || ' '}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
