'use client';

import { Plus, Trash2, ExternalLink } from 'lucide-react';
import {
  ANNOUNCEMENT_STYLE_OPTIONS,
  FOOTER_STYLE_OPTIONS,
} from '@/lib/theme';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { cn } from '@/lib/utils';
import HeroPanel from '@/app/dashboard/appearance/components/HeroPanel';

export default function ContentPanel({ draft, onChange }) {
  const announcement = draft.announcement;
  const customLinks = draft.navigation?.customLinks || [];
  const footer = draft.footer;

  const updateAnnouncement = (patch) => {
    onChange({
      ...draft,
      announcement: { ...announcement, ...patch },
    });
  };

  const updateCustomLinks = (nextLinks) => {
    onChange({
      ...draft,
      navigation: {
        ...draft.navigation,
        customLinks: nextLinks,
      },
    });
  };

  const updateFooter = (patch) => {
    onChange({
      ...draft,
      footer: { ...footer, ...patch },
    });
  };

  const updateFooterColumn = (colIdx, patch) => {
    const nextCols = footer.columns.map((c, idx) =>
      idx === colIdx ? { ...c, ...patch } : c
    );
    updateFooter({ columns: nextCols });
  };

  return (
    <Accordion
      type="multiple"
      defaultValue={['announcement', 'hero']}
      className="w-full space-y-2"
    >
      {/* 1. 全局顶部公告条 */}
      <AccordionItem value="announcement" className="border border-border rounded-lg px-3.5">
        <AccordionTrigger className="py-3 text-sm font-semibold hover:no-underline">
          <div className="flex items-center gap-2">
            <span>顶部全局公告条</span>
            {announcement.enabled && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-primary/10 text-primary">
                已开启
              </span>
            )}
          </div>
        </AccordionTrigger>
        <AccordionContent className="pb-4 space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">
              显示在全站用户端顶栏最上方，适合活动通告或版本发布
            </span>
            <Switch
              checked={announcement.enabled}
              onCheckedChange={(checked) => updateAnnouncement({ enabled: checked })}
            />
          </div>

          <div className={cn('space-y-3', !announcement.enabled && 'opacity-55')}>
            <div className="space-y-1">
              <Label className="text-xs">公告内容</Label>
              <Input
                value={announcement.text}
                onChange={(e) => updateAnnouncement({ text: e.target.value })}
                placeholder="例如：NodeBBS v2.5 已发布，点击查看更新日志！"
                maxLength={200}
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs">点击跳转链接（可选）</Label>
              <Input
                value={announcement.href}
                onChange={(e) => updateAnnouncement({ href: e.target.value })}
                placeholder="/topic/1 或 https://..."
                maxLength={300}
                className="h-8 text-xs font-mono"
              />
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {ANNOUNCEMENT_STYLE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => updateAnnouncement({ style: opt.value })}
                  className={cn(
                    'px-2 py-1.5 rounded-md border text-[11px] font-medium transition-colors cursor-pointer',
                    announcement.style === opt.value
                      ? 'border-primary bg-primary/5 text-primary'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground'
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </AccordionContent>
      </AccordionItem>

      {/* 2. 首页欢迎横幅 */}
      <AccordionItem value="hero" className="border border-border rounded-lg px-3.5">
        <AccordionTrigger className="py-3 text-sm font-semibold hover:no-underline">
          <div className="flex items-center gap-2">
            <span>首页欢迎横幅（Hero）</span>
            {draft.hero?.enabled && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-primary/10 text-primary">
                已开启
              </span>
            )}
          </div>
        </AccordionTrigger>
        <AccordionContent className="pb-4">
          <HeroPanel draft={draft} onChange={onChange} />
        </AccordionContent>
      </AccordionItem>

      {/* 3. 自定义导航链接 */}
      <AccordionItem value="navigation" className="border border-border rounded-lg px-3.5">
        <AccordionTrigger className="py-3 text-sm font-semibold hover:no-underline">
          <div className="flex items-center gap-2">
            <span>自定义导航链接</span>
            {customLinks.length > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-muted text-muted-foreground tabular-nums">
                {customLinks.length}
              </span>
            )}
          </div>
        </AccordionTrigger>
        <AccordionContent className="pb-4 space-y-3">
          <p className="text-xs text-muted-foreground">
            自动显示在顶部水平导航、左侧导航栏和移动端抽屉中（最多 8 项），适合挂载官网、文档或 GitHub。
          </p>

          <div className="space-y-2">
            {customLinks.map((link, idx) => (
              <div
                key={idx}
                className="p-2.5 rounded-md border border-border bg-muted/20 space-y-2"
              >
                <div className="flex items-center gap-2">
                  <Input
                    value={link.label}
                    onChange={(e) => {
                      const next = [...customLinks];
                      next[idx] = { ...link, label: e.target.value };
                      updateCustomLinks(next);
                    }}
                    placeholder="名称（如 文档）"
                    maxLength={32}
                    className="h-8 text-xs flex-1"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="删除链接"
                    onClick={() => updateCustomLinks(customLinks.filter((_, i) => i !== idx))}
                    className="h-8 w-8 text-muted-foreground hover:text-destructive shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    value={link.href}
                    onChange={(e) => {
                      const next = [...customLinks];
                      next[idx] = { ...link, href: e.target.value };
                      updateCustomLinks(next);
                    }}
                    placeholder="/about 或 https://docs.example.com"
                    maxLength={300}
                    className="h-8 text-xs font-mono flex-1"
                  />
                  <button
                    type="button"
                    title="新窗口打开"
                    onClick={() => {
                      const next = [...customLinks];
                      next[idx] = { ...link, external: !link.external };
                      updateCustomLinks(next);
                    }}
                    className={cn(
                      'h-8 px-2 rounded-md border text-[11px] inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors',
                      link.external
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <ExternalLink className="w-3 h-3" />
                    外链
                  </button>
                </div>
              </div>
            ))}
          </div>

          {customLinks.length < 8 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                updateCustomLinks([
                  ...customLinks,
                  { label: '新链接', href: '/about', external: false },
                ])
              }
              className="w-full h-8 text-xs gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              添加自定义导航项
            </Button>
          )}
        </AccordionContent>
      </AccordionItem>

      {/* 4. 结构化多列页脚 */}
      <AccordionItem value="footer" className="border border-border rounded-lg px-3.5">
        <AccordionTrigger className="py-3 text-sm font-semibold hover:no-underline">
          <div className="flex items-center gap-2">
            <span>页脚布局与链接</span>
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-muted text-muted-foreground">
              {footer.style === 'columns' ? '多列门户' : '单行紧凑'}
            </span>
          </div>
        </AccordionTrigger>
        <AccordionContent className="pb-4 space-y-4">
          <Tabs
            value={footer.style}
            onValueChange={(val) => updateFooter({ style: val })}
          >
            <TabsList className="w-full">
              {FOOTER_STYLE_OPTIONS.map((opt) => (
                <TabsTrigger key={opt.value} value={opt.value} className="flex-1 text-xs">
                  {opt.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-medium">显示 NodeBBS 驱动标识</div>
              <div className="text-[11px] text-muted-foreground">
                页脚右下角 Built with NodeBBS 链接
              </div>
            </div>
            <Switch
              checked={footer.showPoweredBy}
              onCheckedChange={(checked) => updateFooter({ showPoweredBy: checked })}
            />
          </div>

          {footer.style === 'columns' && (
            <div className="space-y-3 pt-2 border-t border-border/60">
              <div className="space-y-1">
                <Label className="text-xs">页脚品牌简介（留空则沿用站点描述）</Label>
                <Input
                  value={footer.tagline}
                  onChange={(e) => updateFooter({ tagline: e.target.value })}
                  placeholder="专注高质量技术讨论与知识沉淀"
                  maxLength={200}
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-semibold">自定义页脚列（最多 3 列）</Label>
                  {footer.columns.length < 3 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        updateFooter({
                          columns: [
                            ...footer.columns,
                            {
                              title: `栏目 ${footer.columns.length + 1}`,
                              links: [{ label: '关于我们', href: '/about', external: false }],
                            },
                          ],
                        })
                      }
                      className="h-7 px-2 text-xs gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      添加列
                    </Button>
                  )}
                </div>

                {footer.columns.map((col, colIdx) => (
                  <div
                    key={colIdx}
                    className="p-2.5 rounded-md border border-border bg-muted/20 space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      <Input
                        value={col.title}
                        onChange={(e) => updateFooterColumn(colIdx, { title: e.target.value })}
                        placeholder="列标题"
                        maxLength={32}
                        className="h-7 text-xs font-medium flex-1"
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="删除列"
                        onClick={() =>
                          updateFooter({
                            columns: footer.columns.filter((_, i) => i !== colIdx),
                          })
                        }
                        className="h-7 w-7 text-muted-foreground hover:text-destructive shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>

                    <div className="space-y-1.5 pl-1">
                      {(col.links || []).map((link, linkIdx) => (
                        <div key={linkIdx} className="flex items-center gap-1.5">
                          <Input
                            value={link.label}
                            onChange={(e) => {
                              const nextLinks = [...col.links];
                              nextLinks[linkIdx] = { ...link, label: e.target.value };
                              updateFooterColumn(colIdx, { links: nextLinks });
                            }}
                            placeholder="文案"
                            maxLength={32}
                            className="h-7 text-xs w-24 shrink-0"
                          />
                          <Input
                            value={link.href}
                            onChange={(e) => {
                              const nextLinks = [...col.links];
                              nextLinks[linkIdx] = { ...link, href: e.target.value };
                              updateFooterColumn(colIdx, { links: nextLinks });
                            }}
                            placeholder="/path 或 https://..."
                            maxLength={300}
                            className="h-7 text-xs font-mono flex-1"
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label="删除链接"
                            onClick={() => {
                              const nextLinks = col.links.filter((_, i) => i !== linkIdx);
                              updateFooterColumn(colIdx, { links: nextLinks });
                            }}
                            className="h-7 w-7 text-muted-foreground hover:text-destructive shrink-0"
                          >
                            <Trash2 className="w-3 h-3" />
                          </Button>
                        </div>
                      ))}

                      {(col.links || []).length < 8 && (
                        <button
                          type="button"
                          onClick={() =>
                            updateFooterColumn(colIdx, {
                              links: [
                                ...(col.links || []),
                                { label: '链接', href: '/', external: false },
                              ],
                            })
                          }
                          className="text-[11px] text-primary hover:underline inline-flex items-center gap-1 cursor-pointer pt-0.5"
                        >
                          <Plus className="w-3 h-3" />
                          添加链接
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
