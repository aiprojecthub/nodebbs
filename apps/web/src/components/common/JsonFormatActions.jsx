'use client';

import { useMemo } from 'react';
import { toast } from 'sonner';
import { CheckCircle2, AlertCircle, Wand2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * 校验 JSON 字符串状态
 * @param {string} value
 * @returns {'valid' | 'invalid' | null}
 */
export function getJsonStatus(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return null;
  try {
    JSON.parse(trimmed);
    return 'valid';
  } catch {
    return 'invalid';
  }
}

/**
 * JSON 实时校验状态提示 + 一键格式化操作条
 */
export function JsonFormatActions({ value, onFormat }) {
  const status = useMemo(() => getJsonStatus(value), [value]);
  const hasContent = Boolean(String(value || '').trim());

  const handleFormat = () => {
    const trimmed = String(value || '').trim();
    if (!trimmed) return;
    try {
      const formatted = JSON.stringify(JSON.parse(trimmed), null, 2);
      onFormat?.(formatted);
    } catch {
      toast.error('JSON 语法有误，无法格式化');
    }
  };

  return (
    <div className="flex items-center gap-2.5">
      {status === 'valid' && (
        <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="h-3.5 w-3.5" />
          JSON 有效
        </span>
      )}
      {status === 'invalid' && (
        <span className="inline-flex items-center gap-1 text-xs text-destructive">
          <AlertCircle className="h-3.5 w-3.5" />
          JSON 语法有误
        </span>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7 px-2.5 text-xs gap-1"
        onClick={handleFormat}
        disabled={!hasContent}
      >
        <Wand2 className="h-3 w-3" />
        格式化
      </Button>
    </div>
  );
}
