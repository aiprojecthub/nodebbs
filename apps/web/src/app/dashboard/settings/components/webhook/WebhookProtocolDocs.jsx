'use client';

import { useState } from 'react';
import { ChevronDown, ChevronRight, Code2, ShieldCheck } from 'lucide-react';
import CopyButton from '@/components/common/CopyButton';
import {
  SAMPLE_PAYLOAD_JSON,
  VERIFY_SAMPLE_CODE,
  WEBHOOK_HEADERS_DOC,
} from '@/app/dashboard/settings/components/webhook/webhookHelpers';

export function WebhookProtocolDocs() {
  const [docsOpen, setDocsOpen] = useState(false);

  return (
    <div className="bg-card border border-border rounded-xl overflow-hidden">
      <button
        type="button"
        onClick={() => setDocsOpen((v) => !v)}
        className="w-full px-4 py-3.5 sm:px-5 flex items-center justify-between text-left hover:bg-muted/30 transition-colors"
      >
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="h-4 w-4 text-primary shrink-0" />
          <div>
            <div className="text-sm font-semibold">请求协议与验签接入参考</div>
            <div className="text-xs text-muted-foreground">
              查看标准请求头、Payload 结构与 Node.js 防重放验签示例代码
            </div>
          </div>
        </div>
        {docsOpen ? (
          <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />
        ) : (
          <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
        )}
      </button>

      {docsOpen && (
        <div className="border-t border-border px-4 py-4 sm:px-5 space-y-4 text-xs">
          <div className="space-y-2">
            <div className="font-semibold text-sm">标准请求头</div>
            <div className="rounded-lg border border-border/70 divide-y divide-border/60 overflow-hidden">
              {WEBHOOK_HEADERS_DOC.map(([header, desc]) => (
                <div
                  key={header}
                  className="px-3 py-2 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4"
                >
                  <code className="font-mono font-medium text-foreground sm:w-44 shrink-0">
                    {header}
                  </code>
                  <span className="text-muted-foreground">{desc}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-sm">请求体（JSON Payload）示例</span>
              <CopyButton
                value={SAMPLE_PAYLOAD_JSON}
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
              >
                {({ copied }) => (copied ? '已复制' : '复制示例')}
              </CopyButton>
            </div>
            <pre className="p-3 rounded-lg bg-muted/40 border border-border/60 font-mono text-[11px] overflow-x-auto leading-relaxed">
              {SAMPLE_PAYLOAD_JSON}
            </pre>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-sm flex items-center gap-1.5">
                <Code2 className="h-3.5 w-3.5" />
                Node.js 验签与防重放示例
              </span>
              <CopyButton
                value={VERIFY_SAMPLE_CODE}
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
              >
                {({ copied }) => (copied ? '已复制' : '复制代码')}
              </CopyButton>
            </div>
            <pre className="p-3 rounded-lg bg-muted/40 border border-border/60 font-mono text-[11px] overflow-x-auto leading-relaxed">
              {VERIFY_SAMPLE_CODE}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
