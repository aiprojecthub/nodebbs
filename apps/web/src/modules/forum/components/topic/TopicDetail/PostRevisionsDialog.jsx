'use client';

import { useEffect, useState } from 'react';
import { History, RotateCcw, Loader2, Trash2 } from 'lucide-react';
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
  const [canDelete, setCanDelete] = useState(false);
  const [maxRevisions, setMaxRevisions] = useState(5);
  const [restoringId, setRestoringId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [clearing, setClearing] = useState(false);

  const isBusy = Boolean(restoringId || deletingId || clearing);

  useEffect(() => {
    if (!open || !postId) {
      setRevisions([]);
      setCanRestore(false);
      setCanDelete(false);
      setLoading(false);
      setRestoringId(null);
      setDeletingId(null);
      setClearing(false);
      return;
    }

    let cancelled = false;
    setRevisions([]);
    setCanRestore(false);
    setCanDelete(false);
    setLoading(true);
    postApi
      .getRevisions(postId)
      .then((res) => {
        if (cancelled) return;
        setRevisions(res?.items || []);
        setCanRestore(Boolean(res?.canRestore));
        setCanDelete(Boolean(res?.canDelete));
        if (res?.maxRevisions) {
          setMaxRevisions(res.maxRevisions);
        }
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
    if (isBusy) return;
    setRestoringId(rev.id);
    try {
      const res = await postApi.restoreRevision(postId, rev.id);
      toast.success(
        res?.requiresApproval
          ? res.message
          : rev.version === 1
            ? '已恢复至初始版本'
            : `已恢复至 v${rev.version} 修改前的内容`,
      );
      onOpenChange(false);
      onRestored?.();
    } catch (err) {
      toast.error(err?.message || '恢复失败');
    } finally {
      setRestoringId(null);
    }
  };

  const handleDelete = async (rev) => {
    if (isBusy) return;
    setDeletingId(rev.id);
    try {
      await postApi.deleteRevision(postId, rev.id);
      setRevisions((prev) => prev.filter((item) => item.id !== rev.id));
      toast.success(`已删除编辑历史 v${rev.version}`);
    } catch (err) {
      toast.error(err?.message || '删除编辑历史失败');
    } finally {
      setDeletingId(null);
    }
  };

  const handleClearAll = async () => {
    if (isBusy) return;
    setClearing(true);
    try {
      await postApi.clearRevisions(postId);
      setRevisions([]);
      toast.success('已清空该帖的编辑历史');
    } catch (err) {
      toast.error(err?.message || '清空编辑历史失败');
    } finally {
      setClearing(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] flex flex-col gap-0 p-0 overflow-hidden">
        <DialogHeader className="shrink-0 min-w-0 p-6 pb-4 text-left">
          <div className="flex items-center justify-between gap-2 pr-8 min-w-0">
            <DialogTitle className="flex items-center gap-2 min-w-0">
              <History className="w-4 h-4 text-primary shrink-0" />
              编辑历史
            </DialogTitle>
            {canDelete && !loading && revisions.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs text-destructive hover:text-destructive hover:bg-destructive/10 shrink-0"
                disabled={isBusy}
                onClick={async (e) => {
                  const ok = await confirm(e, {
                    title: '确认清空全部编辑历史？',
                    description: '清空后该帖的所有历史修改记录将被永久删除，无法找回，且操作会记入管理日志。',
                    confirmText: '确认清空',
                    variant: 'destructive',
                  });
                  if (ok) {
                    handleClearAll();
                  }
                }}
              >
                {clearing ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Trash2 className="w-3 h-3" />
                )}
                清空历史
              </Button>
            )}
          </div>
          <DialogDescription>
            查看该内容的历次修改对比（最多保留最近 {maxRevisions} 条记录；红色为删除内容，绿色为新增内容）。
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden px-6 pb-6">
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
            <div className="space-y-4 min-w-0">
              {revisions.map((rev) => {
                const diffLines = computeLineDiff(rev.previousContent, rev.newContent);
                const titleChanged = rev.previousTitle && rev.newTitle && rev.previousTitle !== rev.newTitle;

                return (
                  <div key={rev.id} className="border border-border rounded-lg overflow-hidden min-w-0">
                    <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-muted/40 border-b border-border flex-wrap min-w-0">
                      <div className="flex items-center gap-2 min-w-0 max-w-full text-xs">
                        <span className="font-mono font-semibold text-primary tabular-nums shrink-0">
                          v{rev.version}
                        </span>
                        <UserAvatar
                          url={rev.editorAvatar}
                          name={rev.editorName || rev.editorUsername || '未知'}
                          size="xs"
                          className="shrink-0"
                        />
                        <span className="font-medium text-foreground truncate">
                          {rev.editorName || rev.editorUsername || '系统'}
                        </span>
                        <span className="text-muted-foreground shrink-0 whitespace-nowrap">
                          <Time date={rev.createdAt} fromNow />
                        </span>
                        {rev.reason && (
                          <span className="text-muted-foreground truncate" title={rev.reason}>
                            · {rev.reason}
                          </span>
                        )}
                      </div>

                      {(canRestore || canDelete) && (
                        <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                          {canRestore && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-xs"
                              disabled={isBusy}
                              onClick={async (e) => {
                                const ok = await confirm(e, {
                                  title:
                                    rev.version === 1
                                      ? '确认恢复至初始版本？'
                                      : `确认恢复至 v${rev.version} 修改前的内容？`,
                                  description: '当前内容将被替换为此次修改前的版本，并自动保留当前内容的历史记录。',
                                  confirmText: '确认恢复',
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
                              {rev.version === 1 ? '恢复至初始版本' : '恢复至修改前'}
                            </Button>
                          )}
                          {canDelete && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs text-destructive hover:text-destructive hover:bg-destructive/10"
                              disabled={isBusy}
                              onClick={async (e) => {
                                const ok = await confirm(e, {
                                  title: `确认永久删除 v${rev.version} 的编辑历史？`,
                                  description: '删除后该条修改记录将被彻底清除且无法恢复，操作会记入管理日志。',
                                  confirmText: '确认删除',
                                  variant: 'destructive',
                                });
                                if (ok) {
                                  handleDelete(rev);
                                }
                              }}
                            >
                              {deletingId === rev.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Trash2 className="w-3 h-3" />
                              )}
                              删除
                            </Button>
                          )}
                        </div>
                      )}
                    </div>

                    {titleChanged && (
                      <div className="px-3.5 py-2 border-b border-border/60 text-xs space-y-1 bg-muted/15 min-w-0">
                        <div className="text-destructive line-through wrap-anywhere">
                          标题：{rev.previousTitle}
                        </div>
                        <div className="text-chart-2 font-medium wrap-anywhere">
                          标题：{rev.newTitle}
                        </div>
                      </div>
                    )}

                    <div className="p-3 font-mono text-xs overflow-x-hidden max-h-64 overflow-y-auto space-y-0.5 bg-background">
                      {diffLines.map((line, idx) => (
                        <div
                          key={idx}
                          className={
                            line.type === 'added'
                              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 px-2 py-0.5 rounded-xs whitespace-pre-wrap wrap-anywhere'
                              : line.type === 'removed'
                                ? 'bg-destructive/10 text-destructive px-2 py-0.5 rounded-xs whitespace-pre-wrap wrap-anywhere'
                                : 'text-muted-foreground px-2 py-0.5 whitespace-pre-wrap wrap-anywhere'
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
        </div>
      </DialogContent>
    </Dialog>
  );
}
