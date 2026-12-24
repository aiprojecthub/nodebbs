'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Loader2, RotateCcw } from 'lucide-react';
import Time from '@/components/common/Time';

/**
 * 已结案举报案件的审计记录与重新打开表单
 */
export function ReportResolutionHistory({
  detail,
  onReopen,
  submitting,
}) {
  const [reopenMode, setReopenMode] = useState(false);
  const [reopenNote, setReopenNote] = useState('');

  const handleSubmitReopen = async () => {
    const ok = await onReopen?.(reopenNote.trim());
    if (ok) {
      setReopenMode(false);
      setReopenNote('');
    }
  };

  return (
    <section className="space-y-3 rounded-lg border border-border bg-muted/30 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-medium">结案审计记录</div>
        <div className="text-xs text-muted-foreground">
          处理人：{detail.resolverName || detail.resolverUsername || (detail.resolvedBy ? `#${detail.resolvedBy}` : '系统')} ·{' '}
          <Time date={detail.resolvedAt} />
        </div>
      </div>

      {Array.isArray(detail.resolutionActions) &&
        detail.resolutionActions.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {detail.resolutionActions.map((act, idx) => (
              <Badge key={`${act.key}-${idx}`} variant="secondary" className="text-xs">
                {act.summary || act.label || act.key}
              </Badge>
            ))}
          </div>
        )}

      {detail.resolverNote && (
        <div className="rounded border border-border/60 bg-background p-2.5 text-xs whitespace-pre-wrap text-foreground/90">
          {detail.resolverNote}
        </div>
      )}

      {reopenMode ? (
        <div className="space-y-2 pt-2 border-t border-border/60">
          <Label htmlFor="reopen-note" className="text-xs">
            重开说明（可选）
          </Label>
          <Textarea
            id="reopen-note"
            placeholder="说明重新打开该案件的原因..."
            value={reopenNote}
            onChange={(e) => setReopenNote(e.target.value)}
            disabled={submitting}
            maxLength={500}
            className="min-h-16 text-xs resize-none"
          />
          <div className="flex items-center gap-2 justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setReopenMode(false)}
              disabled={submitting}
            >
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleSubmitReopen}
              disabled={submitting}
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
              确认重开案件
            </Button>
          </div>
        </div>
      ) : (
        <div className="pt-1 flex justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setReopenMode(true)}
          >
            <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
            重新打开案件
          </Button>
        </div>
      )}
    </section>
  );
}
