'use client';

import { Sparkles, Check } from 'lucide-react';
import { STARTER_THEME_TEMPLATES } from '@/lib/theme';
import { cn } from '@/lib/utils';

function TemplateMiniPreview({ preview }) {
  const { bg, card, accent, nav, list } = preview;

  return (
    <div
      className="h-24 rounded-md border border-border/70 p-2 flex flex-col gap-1.5 overflow-hidden"
      style={{ backgroundColor: bg }}
    >
      {/* 模拟顶栏 */}
      <div
        className="h-3 rounded-xs px-1.5 flex items-center justify-between border border-black/5"
        style={{ backgroundColor: card }}
      >
        <div className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: accent }} />
          {nav === 'top' && (
            <>
              <span className="w-3.5 h-1 rounded-full opacity-45" style={{ backgroundColor: accent }} />
              <span className="w-3 h-1 rounded-full bg-current opacity-20" />
              <span className="w-3 h-1 rounded-full bg-current opacity-20" />
            </>
          )}
        </div>
        <span className="w-3 h-1.5 rounded-xs" style={{ backgroundColor: accent }} />
      </div>

      {/* 模拟主内容区 */}
      <div className="flex-1 flex gap-1.5 min-h-0">
        {nav === 'sidebar' && (
          <div className="w-7 flex flex-col gap-1 pt-0.5">
            <span className="h-1.5 rounded-xs" style={{ backgroundColor: accent, opacity: 0.7 }} />
            <span className="h-1.5 rounded-xs bg-current opacity-15" />
            <span className="h-1.5 rounded-xs bg-current opacity-15" />
          </div>
        )}

        <div className="flex-1 min-w-0">
          {list === 'grid' ? (
            <div className="grid grid-cols-2 gap-1.5 h-full">
              {[0, 1].map((idx) => (
                <div
                  key={idx}
                  className="rounded-xs border border-black/5 overflow-hidden flex flex-col"
                  style={{ backgroundColor: card }}
                >
                  <div
                    className="h-6 opacity-25"
                    style={{ backgroundColor: accent }}
                  />
                  <div className="p-1 space-y-1">
                    <div className="h-1 w-4/5 rounded-full bg-current opacity-25" />
                    <div className="h-1 w-1/2 rounded-full bg-current opacity-15" />
                  </div>
                </div>
              ))}
            </div>
          ) : list === 'compact' ? (
            <div
              className="h-full rounded-xs border border-black/10 p-1 flex flex-col justify-between"
              style={{ backgroundColor: card }}
            >
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="flex items-center gap-1">
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: idx === 0 ? accent : 'currentColor', opacity: idx === 0 ? 0.9 : 0.2 }}
                  />
                  <span className="h-1 flex-1 rounded-full bg-current opacity-25" />
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-1 h-full">
              {[0, 1].map((idx) => (
                <div
                  key={idx}
                  className="flex-1 rounded-xs border border-black/5 px-1.5 py-1 flex items-center gap-1.5"
                  style={{ backgroundColor: card }}
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-current opacity-20 shrink-0" />
                  <div className="flex-1 space-y-1">
                    <div className="h-1 w-3/4 rounded-full bg-current opacity-25" />
                    <div className="h-1 w-1/2 rounded-full bg-current opacity-15" />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function TemplatesPanel({ activeTemplateId, onApplyTemplate }) {
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <div className="flex items-center gap-1.5 text-sm font-semibold">
          <Sparkles className="w-4 h-4 text-primary" />
          <span>一键风格模板</span>
        </div>
        <p className="text-xs text-muted-foreground leading-relaxed">
          点击任意模板即刻切换整套配色、导航布局、话题形态、卡片材质与背景纹理（不会覆盖你已填写的公告、横幅与自定义导航链接）。
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-2 gap-3">
        {STARTER_THEME_TEMPLATES.map((tpl) => {
          const isSelected = activeTemplateId === tpl.id;
          return (
            <button
              key={tpl.id}
              type="button"
              onClick={() => onApplyTemplate(tpl)}
              className={cn(
                'group text-left rounded-lg border p-2.5 transition-all cursor-pointer flex flex-col gap-2 bg-card',
                isSelected
                  ? 'border-primary ring-1 ring-primary/35 bg-primary/[0.03]'
                  : 'border-border hover:border-primary/45 hover:shadow-xs'
              )}
            >
              <TemplateMiniPreview preview={tpl.preview} />

              <div className="space-y-1 flex-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs font-semibold text-foreground group-hover:text-primary transition-colors">
                    {tpl.name}
                  </span>
                  {isSelected && (
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-primary">
                      <Check className="w-3 h-3" />
                      已套用
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground leading-snug line-clamp-2">
                  {tpl.tagline}
                </p>
              </div>

              <div className="flex flex-wrap gap-1 pt-0.5">
                {tpl.tags.map((tag) => (
                  <span
                    key={tag}
                    className="px-1.5 py-0.5 rounded bg-muted text-[10px] text-muted-foreground"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
