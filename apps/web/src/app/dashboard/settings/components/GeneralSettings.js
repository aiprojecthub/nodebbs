'use client';

import { useRef } from 'react';
import { Plus } from 'lucide-react';
import Link from '@/components/common/Link';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { IconUpload } from '@/components/common/IconUpload';
import { Switch } from '@/components/ui/switch';
import { SettingSection, SettingItem } from '@/components/common/SettingLayout';

const FOOTER_HTML_SNIPPETS = [
  {
    key: 'icp',
    label: 'ICP 备案',
    html: '<a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">京ICP备00000000号</a>',
  },
  {
    key: 'mps',
    label: '公安网备（含图标）',
    html: '<a href="https://beian.mps.gov.cn/" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1"><img src="/beian.png" alt="公安备案" class="h-3.5 w-3.5" />京公网安备00000000000000号</a>',
  },
  {
    key: 'badge',
    label: '赞助商徽章',
    html: '<a href="https://example.com/" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1"><img src="/badge.svg" alt="赞助商" class="h-4 w-auto" /><span>由某某提供云服务</span></a>',
  },
];

export function GeneralSettings({
  settings,
  handleChange,
  handleInputBlur,
  saving,
}) {
  const footerHtmlRef = useRef(null);

  const handleInsertFooterSnippet = (snippet) => {
    const el = footerHtmlRef.current;
    if (!el) return;
    const current = el.value.trim();
    const nextValue = current ? `${current}\n${snippet}` : snippet;
    el.value = nextValue;
    el.focus();
    el.setSelectionRange(nextValue.length, nextValue.length);
  };
  return (
    <div className='space-y-6'>
      <SettingSection title="基础设置" description="配置站点的基础信息与元数据">
        {settings.site_name && (
          <SettingItem
            title="站点名称"
            description={settings.site_name.description}
            layout="vertical"
          >
            <div className="flex flex-col gap-3 w-full">
              <Input
                id='site_name'
                defaultValue={settings.site_name.value}
                onBlur={(e) => handleInputBlur('site_name', e)}
                disabled={saving}
                className='w-full max-w-xl'
              />
              {settings.show_logo_text && (
                <div className='flex items-center space-x-2'>
                  <Label
                    htmlFor='show_logo_text'
                    className='text-xs font-normal cursor-pointer text-muted-foreground'
                  >
                    {settings.show_logo_text.description}
                  </Label>
                  <Switch
                    id='show_logo_text'
                    checked={settings.show_logo_text.value === true}
                    onCheckedChange={(checked) =>
                      handleChange('show_logo_text', checked)
                    }
                    disabled={saving}
                    className="scale-90"
                  />
                </div>
              )}
            </div>
          </SettingItem>
        )}

        {settings.site_description && (
          <SettingItem
            title="站点描述"
            description={settings.site_description.description}
            layout="vertical"
          >
            <Textarea
              id='site_description'
              defaultValue={settings.site_description.value}
              onBlur={(e) => handleInputBlur('site_description', e)}
              disabled={saving}
              className='w-full max-w-xl min-h-20 resize-y'
            />
          </SettingItem>
        )}

        {settings.site_url && (
          <SettingItem
            title="站点 URL"
            description={settings.site_url.description}
            layout="vertical"
          >
            <Input
              id='site_url'
              defaultValue={settings.site_url.value}
              onBlur={(e) => handleInputBlur('site_url', e)}
              disabled={saving}
              className='w-full max-w-xl'
              placeholder='https://example.com'
            />
          </SettingItem>
        )}

        {settings.site_keywords && (
          <SettingItem
            title="SEO 关键词"
            description={settings.site_keywords.description}
            layout="vertical"
          >
            <Textarea
              id='site_keywords'
              defaultValue={settings.site_keywords.value}
              onBlur={(e) => handleInputBlur('site_keywords', e)}
              disabled={saving}
              className='w-full max-w-xl min-h-20 resize-y'
              placeholder='论坛,社区,讨论'
            />
          </SettingItem>
        )}
      </SettingSection>

      <SettingSection title="站点图标" description="自定义站点 Logo、Favicon 和 Apple Touch Icon，留空则使用默认图标">
        <div className='p-4 sm:p-5 grid grid-cols-1 md:grid-cols-3 gap-6'>
          <div className='space-y-3'>
            <Label className='text-sm font-medium'>Logo</Label>
            <IconUpload
              value={settings.site_logo?.value || ''}
              onChange={(url) => handleChange('site_logo', url)}
              placeholder='/logo.svg'
              accept='image/svg+xml,image/png,image/jpeg,image/webp'
              hint='SVG/PNG, 建议 128x128'
            />
          </div>

          <div className='space-y-3'>
            <Label className='text-sm font-medium'>Favicon</Label>
            <IconUpload
              value={settings.site_favicon?.value || ''}
              onChange={(url) => handleChange('site_favicon', url)}
              placeholder='/favicon.ico'
              accept='image/x-icon,image/png,image/vnd.microsoft.icon'
              hint='ICO/PNG, 建议 48x48+'
            />
          </div>

          <div className='space-y-3'>
            <Label className='text-sm font-medium'>Apple Touch Icon</Label>
            <IconUpload
              value={settings.site_apple_touch_icon?.value || ''}
              onChange={(url) => handleChange('site_apple_touch_icon', url)}
              placeholder='/apple-touch-icon.png'
              accept='image/png'
              hint='PNG, 建议 180x180'
            />
          </div>
        </div>
      </SettingSection>

      <SettingSection title="高级代码注入" description="在页面头部和底部注入自定义代码和统计脚本">
        {settings.site_analytics_scripts && (
          <SettingItem
            title="站点统计脚本"
            description={settings.site_analytics_scripts.description || '支持 Google Analytics、百度统计等脚本，包含 <script> 标签的纯代码请自行包裹'}
            layout="vertical"
          >
            <Textarea
              id='site_analytics_scripts'
              defaultValue={settings.site_analytics_scripts.value}
              onBlur={(e) => handleInputBlur('site_analytics_scripts', e)}
              disabled={saving}
              className='w-full min-h-35 font-mono text-xs resize-y'
              placeholder='<script>...</script>'
            />
          </SettingItem>
        )}

        {settings.site_footer_html && (
          <SettingItem
            title="页脚附加 HTML（备案信息等）"
            description={
              <>
                支持 HTML 标签（如 ICP 备案号、公安备案等），附加显示在页脚底部，切换主题模板不会清空。页脚布局、多列与单行链接请前往{' '}
                <Link
                  href="/dashboard/appearance"
                  className="text-primary font-medium hover:underline"
                >
                  外观主题
                </Link>{' '}
                配置。
              </>
            }
            layout="vertical"
          >
            <div className="space-y-2 w-full">
              <Textarea
                ref={footerHtmlRef}
                id="site_footer_html"
                defaultValue={settings.site_footer_html.value}
                onBlur={(e) => handleInputBlur('site_footer_html', e)}
                disabled={saving}
                className="w-full min-h-35 font-mono text-xs resize-y"
                placeholder="输入自定义 HTML 片段，或点击下方快捷插入常用示例"
              />
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted-foreground">插入示例：</span>
                {FOOTER_HTML_SNIPPETS.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    disabled={saving}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleInsertFooterSnippet(item.html)}
                    className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-50"
                  >
                    <Plus className="h-3 w-3" />
                    {item.label}
                  </button>
                ))}
                <span className="text-xs text-muted-foreground/80 sm:ml-auto">
                  插入后替换为真实信息，失焦自动保存
                </span>
              </div>
            </div>
          </SettingItem>
        )}
      </SettingSection>
    </div>
  );
}
