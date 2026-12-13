'use client';

import { HERO_STYLE_OPTIONS } from '@/lib/theme';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

export default function HeroPanel({ draft, onChange }) {
  const hero = draft.hero;

  const updateHero = (patch) => {
    onChange({
      ...draft,
      hero: {
        ...hero,
        ...patch,
      },
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3 p-3.5 rounded-lg border border-border bg-muted/25">
        <div>
          <div className="text-sm font-semibold">启用首页欢迎横幅</div>
          <div className="text-xs text-muted-foreground mt-0.5">
            在论坛首页顶部展示社区 Slogan、公告或快捷引导按钮
          </div>
        </div>
        <Switch
          checked={hero.enabled}
          onCheckedChange={(checked) => updateHero({ enabled: checked })}
        />
      </div>

      <div className={cn('space-y-4 transition-opacity', !hero.enabled && 'opacity-55')}>
        <div className="space-y-1.5">
          <Label htmlFor="hero-title" className="text-xs font-semibold">
            主标题
          </Label>
          <Input
            id="hero-title"
            value={hero.title}
            onChange={(e) => updateHero({ title: e.target.value })}
            placeholder="欢迎来到开发者交流社区"
            maxLength={120}
            className="h-9 text-xs"
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="hero-subtitle" className="text-xs font-semibold">
            副标题 / 社区简介
          </Label>
          <Textarea
            id="hero-subtitle"
            value={hero.subtitle}
            onChange={(e) => updateHero({ subtitle: e.target.value })}
            placeholder="分享技术思考、开源项目与实用工具，与志同道合的伙伴一起成长。"
            maxLength={300}
            className="min-h-20 text-xs resize-y"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="hero-cta-text" className="text-xs font-semibold">
              行动按钮文案（可选）
            </Label>
            <Input
              id="hero-cta-text"
              value={hero.ctaText}
              onChange={(e) => updateHero({ ctaText: e.target.value })}
              placeholder="发起新讨论"
              maxLength={40}
              className="h-9 text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="hero-cta-href" className="text-xs font-semibold">
              按钮跳转链接
            </Label>
            <Input
              id="hero-cta-href"
              value={hero.ctaHref}
              onChange={(e) => updateHero({ ctaHref: e.target.value })}
              placeholder="/create"
              maxLength={300}
              className="h-9 text-xs font-mono"
            />
          </div>
        </div>

        <div className="space-y-2">
          <Label className="text-xs font-semibold">内容对齐方式</Label>
          <Tabs value={hero.align} onValueChange={(val) => updateHero({ align: val })}>
            <TabsList className="w-full">
              <TabsTrigger value="left" className="flex-1 text-xs">左对齐（横排按钮）</TabsTrigger>
              <TabsTrigger value="center" className="flex-1 text-xs">居中聚焦</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        <div className="space-y-2">
          <Label className="text-xs font-semibold">视觉风格</Label>
          <div className="grid grid-cols-3 gap-2">
            {HERO_STYLE_OPTIONS.map((opt) => {
              const active = hero.style === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => updateHero({ style: opt.value })}
                  className={cn(
                    'px-2.5 py-2 rounded-lg border text-xs font-medium transition-all cursor-pointer',
                    active
                      ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                      : 'border-border bg-card hover:border-foreground/30'
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
