'use client';

import { Plus, Trash2, ExternalLink, Info } from 'lucide-react';
import Link from '@/components/common/Link';
import {
  ANNOUNCEMENT_STYLE_OPTIONS,
  FOOTER_STYLE_OPTIONS,
} from '@/lib/theme';
import { useSettings } from '@/contexts/SettingsContext';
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

const HTTP_URL_REGEX = /^https?:\/\//i;

function LinkListEditor({
  links,
  onChange,
  labelPlaceholder = '名称（如 文档）',
  hrefPlaceholder = '/path 或 https://...',
  compact = false,
}) {
  const controlHeight = compact ? 'h-7' : 'h-8';
  const iconButtonSize = compact ? 'h-7 w-7' : 'h-8 w-8';

  const handleHrefChange = (idx, link, rawHref) => {
    const prevIsHttp = HTTP_URL_REGEX.test((link.href || '').trim());
    const nextTrimmed = rawHref.trim();
    const nextIsHttp = HTTP_URL_REGEX.test(nextTrimmed);
    const nextIsRelative = nextTrimmed.startsWith('/');

    // 仅在 URL 形态切换时自动联动新窗口开关，不覆盖用户后续手动切换
    let nextExternal = link.external;
    if (!prevIsHttp && nextIsHttp) {
      nextExternal = true;
    } else if (prevIsHttp && nextIsRelative) {
      nextExternal = false;
    }

    const next = [...links];
    next[idx] = { ...link, href: rawHref, external: nextExternal };
    onChange(next);
  };

  return (
    <div className="space-y-2">
      {links.map((link, idx) => (
        <div
          key={idx}
          className="p-2.5 rounded-md border border-border bg-muted/20 space-y-2"
        >
          <div className="flex items-center gap-2">
            <Input
              value={link.label}
              onChange={(e) => {
                const next = [...links];
                next[idx] = { ...link, label: e.target.value };
                onChange(next);
              }}
              placeholder={labelPlaceholder}
              maxLength={32}
              className={cn(controlHeight, 'text-xs flex-1')}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="删除链接"
              onClick={() => onChange(links.filter((_, i) => i !== idx))}
              className={cn(
                iconButtonSize,
                'text-muted-foreground hover:text-destructive shrink-0',
              )}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <Input
              value={link.href}
              onChange={(e) => handleHrefChange(idx, link, e.target.value)}
              placeholder={hrefPlaceholder}
              maxLength={300}
              className={cn(controlHeight, 'text-xs font-mono flex-1')}
            />
            <button
              type="button"
              title="在新标签页中打开"
              aria-pressed={Boolean(link.external)}
              onClick={() => {
                const next = [...links];
                next[idx] = { ...link, external: !link.external };
                onChange(next);
              }}
              className={cn(
                controlHeight,
                'px-2 rounded-md border text-[11px] inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors',
                link.external
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border text-muted-foreground hover:text-foreground',
              )}
            >
              <ExternalLink className="w-3 h-3" />
              新窗口
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function ContentPanel({ draft, onChange }) {
  const { settings } = useSettings();
  const announcement = draft.announcement;
  const customLinks = draft.navigation?.customLinks || [];
  const footer = draft.footer;
  const footerLinks = Array.isArray(footer.links) ? footer.links : [];
  const hasFooterHtml = Boolean(settings?.site_footer_html?.value?.trim());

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

          <LinkListEditor
            links={customLinks}
            onChange={updateCustomLinks}
            labelPlaceholder="名称（如 文档）"
            hrefPlaceholder="/about 或 https://docs.example.com"
          />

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

          {footer.style === 'compact' && (
            <div className="space-y-3 pt-2 border-t border-border/60">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-medium">显示默认快捷链接</div>
                  <div className="text-[11px] text-muted-foreground">
                    RSS、API 文档与关于页链接；关闭后可仅展示下方自定义链接或纯版权
                  </div>
                </div>
                <Switch
                  checked={footer.showDefaultLinks !== false}
                  onCheckedChange={(checked) => updateFooter({ showDefaultLinks: checked })}
                />
              </div>

              <div className="space-y-2.5 pt-2 border-t border-border/60">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-semibold">
                    单行自定义链接（最多 8 个）
                  </Label>
                  {footerLinks.length < 8 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        updateFooter({
                          links: [
                            ...footerLinks,
                            { label: '新链接', href: '/about', external: false },
                          ],
                        })
                      }
                      className="h-7 px-2 text-xs gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      添加链接
                    </Button>
                  )}
                </div>

                {footerLinks.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">
                    暂无单行自定义链接，可添加官网、隐私政策、友链等；关闭上方开关即可完全替换默认链接。
                  </p>
                ) : (
                  <LinkListEditor
                    links={footerLinks}
                    onChange={(next) => updateFooter({ links: next })}
                    labelPlaceholder="文案（如 隐私政策）"
                    hrefPlaceholder="/path 或 https://..."
                    compact
                  />
                )}
              </div>
            </div>
          )}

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

          {/* 附加 HTML / 备案信息联动提示 */}
          <div className="flex items-start gap-2 rounded-md border border-border/70 bg-muted/30 px-2.5 py-2 text-[11px] text-muted-foreground leading-relaxed">
            <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              {hasFooterHtml ? (
                <>
                  当前已配置「页脚附加 HTML」（如备案信息等），将附加显示在页脚底部，不受主题切换影响。
                </>
              ) : (
                <>
                  如需添加 ICP 备案号、公安备案或其他 HTML 片段，可在站点设置中单独配置（切换主题不会清空）。
                </>
              )}{' '}
              <Link
                href="/dashboard/settings"
                className="text-primary font-medium hover:underline"
              >
                前往常规设置
              </Link>
            </div>
          </div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
