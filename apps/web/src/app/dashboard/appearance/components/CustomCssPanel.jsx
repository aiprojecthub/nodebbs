'use client';

import { ShieldCheck, Sparkles, Code2 } from 'lucide-react';
import { UNSAFE_CUSTOM_CSS_REGEX } from '@/lib/theme';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';

const SEMANTIC_HOOKS = [
  { selector: '[data-nb="announcement"]', label: '公告条' },
  { selector: '[data-nb="header"]', label: '顶栏' },
  { selector: '[data-nb="nav-sidebar"]', label: '左导航' },
  { selector: '[data-nb="right-sidebar"]', label: '右侧栏' },
  { selector: '[data-nb="hero"]', label: '首页横幅' },
  { selector: '[data-nb="home-categories"]', label: '首页版块' },
  { selector: '[data-nb="topic-feed"]', label: '话题容器' },
  { selector: '[data-nb="topic-card"]', label: '话题卡片' },
  { selector: '[data-nb="topic-card"][data-nb-pinned="true"]', label: '置顶话题' },
  { selector: '[data-nb="category-card"]', label: '版块卡片' },
  { selector: '[data-nb="topic-detail"]', label: '话题详情' },
  { selector: '[data-nb="footer"]', label: '页脚' },
];

const CSS_SNIPPETS = [
  {
    name: '卡片柔光阴影',
    code: `[data-nb="topic-feed"] {\n  box-shadow: 0 4px 20px -4px color-mix(in oklch, var(--foreground) 8%, transparent);\n}\n`,
  },
  {
    name: '置顶区微阴影突出',
    code: `[data-nb="topic-feed"][data-nb-group="pinned"] {\n  box-shadow: 0 2px 12px -2px color-mix(in oklch, var(--foreground) 7%, transparent);\n}\n`,
  },
  {
    name: '极简隐藏页脚',
    code: `[data-nb="footer"] {\n  opacity: 0.75;\n}\n`,
  },
];

export default function CustomCssPanel({ draft, onChange }) {
  const customCss = draft.customCss || '';
  const charCount = customCss.length;
  const hasUnsafePattern = UNSAFE_CUSTOM_CSS_REGEX.test(customCss);

  const appendSnippet = (snippet) => {
    const prefix = customCss && !customCss.endsWith('\n') ? '\n\n' : '';
    onChange({
      ...draft,
      customCss: `${customCss}${prefix}${snippet}`,
    });
  };

  return (
    <div className="space-y-4">
      <div className="p-3 rounded-lg border border-emerald-500/25 bg-emerald-500/5 text-xs space-y-1">
        <div className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          作用域安全隔离已开启
        </div>
        <p className="text-muted-foreground leading-relaxed">
          所有自定义 CSS 会自动限定在 <code className="px-1 rounded bg-muted">html[data-surface=&quot;forum&quot;]</code> 下，绝对不会影响管理后台。如前台样式异常，可访问 <code className="px-1 rounded bg-muted">/?safe_theme=1</code> 临时关闭自定义 CSS。
        </p>
      </div>

      {/* 快速插入语义钩子 */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <Code2 className="w-3.5 h-3.5 text-muted-foreground" />
          <span>稳定语义选择器（点击插入）</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {SEMANTIC_HOOKS.map((hook) => (
            <button
              key={hook.selector}
              type="button"
              onClick={() => appendSnippet(`${hook.selector} {\n  \n}\n`)}
              className="px-2 py-1 rounded-md border border-border bg-card hover:border-primary/50 hover:text-primary text-[11px] font-mono transition-colors cursor-pointer"
              title={hook.selector}
            >
              {hook.label}
            </button>
          ))}
        </div>
      </div>

      {/* 常用代码片段 */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <Sparkles className="w-3.5 h-3.5 text-muted-foreground" />
          <span>快捷样式片段</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {CSS_SNIPPETS.map((s) => (
            <Button
              key={s.name}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => appendSnippet(s.code)}
              className="h-7 px-2.5 text-xs"
            >
              + {s.name}
            </Button>
          ))}
        </div>
      </div>

      {/* CSS 代码输入区 */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor="forum-custom-css" className="text-xs font-semibold">
            前台自定义 CSS
          </Label>
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {charCount.toLocaleString()} / 65,536
          </span>
        </div>
        <Textarea
          id="forum-custom-css"
          value={customCss}
          onChange={(e) => onChange({ ...draft, customCss: e.target.value })}
          placeholder={`/* 仅作用于用户端前台，支持 CSS 变量与 .dark */\n[data-nb="topic-card"]:hover {\n  background-color: color-mix(in oklch, var(--primary) 4%, var(--card));\n}`}
          spellCheck={false}
          className="min-h-64 font-mono text-xs leading-relaxed resize-y"
        />
        {hasUnsafePattern && (
          <p className="text-xs text-destructive">
            检测到不允许的语法（如 &lt;/style&gt;、@import 或 javascript:），保存时将被拦截，请先移除。
          </p>
        )}
      </div>
    </div>
  );
}
