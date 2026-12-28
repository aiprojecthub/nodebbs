'use client';

import React, { useEffect, useMemo, useState } from 'react';
import SyntaxHighlighter from 'react-syntax-highlighter/dist/esm/prism-light';
import tomorrow from 'react-syntax-highlighter/dist/esm/styles/prism/tomorrow';
import { Check, ChevronDown, ChevronUp, Copy } from 'lucide-react';
import CopyButton from '@/components/common/CopyButton';
import { cn } from '@/lib/utils';

// 常用语言静态注册（命中多数代码块，零加载延迟）
import bash from 'react-syntax-highlighter/dist/esm/languages/prism/bash';
import javascript from 'react-syntax-highlighter/dist/esm/languages/prism/javascript';
import typescript from 'react-syntax-highlighter/dist/esm/languages/prism/typescript';
import jsx from 'react-syntax-highlighter/dist/esm/languages/prism/jsx';
import tsx from 'react-syntax-highlighter/dist/esm/languages/prism/tsx';
import json from 'react-syntax-highlighter/dist/esm/languages/prism/json';
import markdown from 'react-syntax-highlighter/dist/esm/languages/prism/markdown';

const STATIC_LANGUAGES = {
  bash, sh: bash, shell: bash, 'shell-session': bash, console: bash,
  javascript, js: javascript,
  typescript, ts: typescript,
  jsx,
  tsx,
  json,
  markdown, md: markdown,
};

for (const [name, def] of Object.entries(STATIC_LANGUAGES)) {
  SyntaxHighlighter.registerLanguage(name, def);
}

// 冷门语言首次使用时异步加载，各自独立 chunk，显著减少编译时每路由参与的模块数
const LAZY_LOADERS = {
  css: () => import('react-syntax-highlighter/dist/esm/languages/prism/css'),
  diff: () => import('react-syntax-highlighter/dist/esm/languages/prism/diff'),
  docker: () => import('react-syntax-highlighter/dist/esm/languages/prism/docker'),
  dockerfile: () => import('react-syntax-highlighter/dist/esm/languages/prism/docker'),
  go: () => import('react-syntax-highlighter/dist/esm/languages/prism/go'),
  golang: () => import('react-syntax-highlighter/dist/esm/languages/prism/go'),
  java: () => import('react-syntax-highlighter/dist/esm/languages/prism/java'),
  markup: () => import('react-syntax-highlighter/dist/esm/languages/prism/markup'),
  html: () => import('react-syntax-highlighter/dist/esm/languages/prism/markup'),
  xml: () => import('react-syntax-highlighter/dist/esm/languages/prism/markup'),
  php: () => import('react-syntax-highlighter/dist/esm/languages/prism/php'),
  python: () => import('react-syntax-highlighter/dist/esm/languages/prism/python'),
  py: () => import('react-syntax-highlighter/dist/esm/languages/prism/python'),
  ruby: () => import('react-syntax-highlighter/dist/esm/languages/prism/ruby'),
  rb: () => import('react-syntax-highlighter/dist/esm/languages/prism/ruby'),
  rust: () => import('react-syntax-highlighter/dist/esm/languages/prism/rust'),
  rs: () => import('react-syntax-highlighter/dist/esm/languages/prism/rust'),
  sql: () => import('react-syntax-highlighter/dist/esm/languages/prism/sql'),
  toml: () => import('react-syntax-highlighter/dist/esm/languages/prism/toml'),
  yaml: () => import('react-syntax-highlighter/dist/esm/languages/prism/yaml'),
  yml: () => import('react-syntax-highlighter/dist/esm/languages/prism/yaml'),
};

const loaded = new Set(Object.keys(STATIC_LANGUAGES));

const COLLAPSE_LINE_THRESHOLD = 24;

export default function CodeBlock({ language, code, ...rest }) {
  const [, force] = useState(0);
  const [expanded, setExpanded] = useState(false);

  const lineCount = useMemo(() => {
    if (!code) return 0;
    return code.replace(/\n$/, '').split('\n').length;
  }, [code]);

  const isCollapsible = lineCount > COLLAPSE_LINE_THRESHOLD;
  const isCollapsed = isCollapsible && !expanded;

  useEffect(() => {
    if (!language || loaded.has(language)) return;
    const loader = LAZY_LOADERS[language];
    if (!loader) return;
    loader()
      .then((mod) => {
        SyntaxHighlighter.registerLanguage(language, mod.default);
        loaded.add(language);
        force((n) => n + 1);
      })
      .catch((err) => {
        console.warn(`[CodeBlock] failed to load language "${language}"`, err);
      });
  }, [language]);

  return (
    <div className="not-prose relative group my-4 rounded-lg border border-border/80 dark:border-white/10 overflow-hidden w-full max-w-full bg-[#232428]">
      <div className="flex items-center justify-between px-3.5 py-1.5 bg-zinc-900/90 border-b border-white/10 text-xs text-zinc-400">
        <span className="font-mono uppercase tracking-wider text-[11px] select-none">
          {language || 'text'}
        </span>
        <div className="flex items-center gap-1.5">
          {isCollapsible && (
            <span className="text-[11px] text-zinc-500 tabular-nums select-none hidden sm:inline">
              {lineCount} 行
            </span>
          )}
          <CopyButton
            value={code}
            variant="ghost"
            size="sm"
            aria-label="复制代码"
            className="h-6 px-2 text-zinc-300 hover:text-white hover:bg-white/10 transition-colors"
          >
            {({ copied }) => (
              <span className="inline-flex items-center gap-1 text-xs">
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copied ? '已复制' : '复制'}</span>
              </span>
            )}
          </CopyButton>
        </div>
      </div>
      <div className={cn('relative', isCollapsed && 'max-h-[26rem] overflow-hidden')}>
        <SyntaxHighlighter
          {...rest}
          language={language}
          style={tomorrow}
          customStyle={{
            margin: 0,
            padding: '0.875rem 1rem',
            borderRadius: 0,
            overflowX: 'auto',
            maxWidth: '100%',
            background: 'transparent',
            fontSize: '0.84rem',
            lineHeight: 1.65,
            fontFamily: 'var(--font-mono)',
          }}
          codeTagProps={{
            style: {
              fontFamily: 'var(--font-mono)',
              fontSize: 'inherit',
              lineHeight: 'inherit',
            },
          }}
          PreTag="div"
          className="overflow-x-auto max-w-full min-w-0"
        >
          {code}
        </SyntaxHighlighter>
        {isCollapsed && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-linear-to-t from-[#232428] via-[#232428]/85 to-transparent" />
        )}
      </div>
      {isCollapsible && (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="w-full flex items-center justify-center gap-1.5 py-1.5 text-xs text-zinc-300 hover:text-white bg-zinc-900/75 hover:bg-zinc-900 border-t border-white/10 transition-colors cursor-pointer"
        >
          {expanded ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              <span>收起代码</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              <span>展开全部（共 {lineCount} 行）</span>
            </>
          )}
        </button>
      )}
    </div>
  );
}
