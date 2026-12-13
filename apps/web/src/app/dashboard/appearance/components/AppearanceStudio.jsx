'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Sparkles,
  Palette,
  Layout,
  Layers,
  Code2,
  Upload,
  Download,
  RotateCcw,
  Save,
  Undo2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useSettings } from '@/contexts/SettingsContext';
import {
  DEFAULT_SITE_THEME_CONFIG,
  normalizeSiteThemeConfig,
  applyStarterTemplate,
} from '@/lib/theme';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Loading } from '@/components/common/Loading';
import TemplatesPanel from '@/app/dashboard/appearance/components/TemplatesPanel';
import ColorsPanel from '@/app/dashboard/appearance/components/ColorsPanel';
import LayoutPanel from '@/app/dashboard/appearance/components/LayoutPanel';
import ContentPanel from '@/app/dashboard/appearance/components/ContentPanel';
import CustomCssPanel from '@/app/dashboard/appearance/components/CustomCssPanel';
import PreviewPane from '@/app/dashboard/appearance/components/PreviewPane';

export default function AppearanceStudio() {
  const { settings, loading, updateSetting } = useSettings();
  const fileInputRef = useRef(null);

  const savedConfig = useMemo(
    () => normalizeSiteThemeConfig(settings?.site_theme_config?.value),
    [settings?.site_theme_config?.value]
  );

  const [draft, setDraft] = useState(savedConfig);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState('templates');
  const [activeTemplateId, setActiveTemplateId] = useState(null);
  const [previewColorMode, setPreviewColorMode] = useState(
    savedConfig.defaultColorMode === 'dark' ? 'dark' : 'light'
  );
  const initializedRef = useRef(false);

  useEffect(() => {
    if (!loading && !initializedRef.current) {
      setDraft(savedConfig);
      setPreviewColorMode(savedConfig.defaultColorMode === 'dark' ? 'dark' : 'light');
      initializedRef.current = true;
    }
  }, [loading, savedConfig]);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(savedConfig),
    [draft, savedConfig]
  );

  const handleDraftChange = (nextDraft) => {
    setDraft(nextDraft);
    setActiveTemplateId(null);
  };

  const handleApplyTemplate = (tpl) => {
    const next = applyStarterTemplate(draft, tpl.id);
    setDraft(next);
    setActiveTemplateId(tpl.id);
    setPreviewColorMode(tpl.preview?.dark ? 'dark' : 'light');
    toast.success(`已载入「${tpl.name}」模板到预览区，满意后点击「发布主题」生效`);
  };

  const handlePublish = async () => {
    setSaving(true);
    try {
      const result = await updateSetting('site_theme_config', draft);
      if (result.success) {
        const normalizedSaved = normalizeSiteThemeConfig(result.value ?? draft);
        setDraft(normalizedSaved);
        toast.success('前台主题已发布并全站生效');
      } else {
        toast.error(result.error || '发布主题失败');
      }
    } catch (error) {
      console.error('Failed to publish theme config:', error);
      toast.error(error?.message || '发布主题失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = () => {
    setDraft(savedConfig);
    setActiveTemplateId(null);
    toast.info('已放弃未发布的草稿更改');
  };

  const handleResetDefault = () => {
    setDraft(structuredClone(DEFAULT_SITE_THEME_CONFIG));
    setActiveTemplateId('modern');
    setPreviewColorMode('light');
    toast.info('已载入默认主题草稿，点击「发布主题」后生效');
  };

  const handleExportJson = () => {
    try {
      const siteName = settings?.site_name?.value || 'NodeBBS';
      const payload = {
        $schema: 'nodebbs-theme/v2',
        meta: {
          name: `${siteName} 主题包`,
          exportedAt: new Date().toISOString(),
          version: 2,
        },
        config: draft,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStr = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `nodebbs-theme-${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('主题包已导出为标准 JSON 文件');
    } catch (error) {
      console.error('Failed to export theme JSON:', error);
      toast.error('导出失败');
    }
  };

  const handleImportJson = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const rawConfig =
        parsed?.config && typeof parsed.config === 'object' ? parsed.config : parsed;
      if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
        toast.error('主题 JSON 文件格式无效');
        return;
      }
      const normalized = normalizeSiteThemeConfig(rawConfig);
      setDraft(normalized);
      setActiveTemplateId(null);
      if (normalized.defaultColorMode === 'dark') {
        setPreviewColorMode('dark');
      } else if (normalized.defaultColorMode === 'light') {
        setPreviewColorMode('light');
      }
      const themeName = parsed?.meta?.name ? `「${parsed.meta.name}」` : '';
      toast.success(`主题${themeName}已导入草稿，可在右侧预览后点击「发布主题」`);
    } catch (error) {
      console.error('Failed to import theme JSON:', error);
      toast.error('解析 JSON 文件失败，请检查文件格式');
    }
  };

  if (loading) {
    return <Loading text="加载外观配置..." className="min-h-100" />;
  }

  return (
    <div className="space-y-4">
      {/* 顶部工具条 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-border/70">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight">前台外观与主题</h1>
            {isDirty && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/15 text-amber-700 dark:text-amber-400">
                有未发布草稿
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            仅定制用户端社区界面，管理后台始终保持独立中立风格；修改后先在右侧实时预览，确认后再发布。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportJson}
            className="hidden"
          />

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            disabled={saving}
            className="h-8 text-xs gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" />
            导入主题包
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleExportJson}
            disabled={saving}
            className="h-8 text-xs gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            导出主题包
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleResetDefault}
            disabled={saving}
            className="h-8 text-xs gap-1.5 text-muted-foreground hover:text-foreground"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            恢复默认
          </Button>

          {isDirty && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleDiscard}
              disabled={saving}
              className="h-8 text-xs gap-1.5"
            >
              <Undo2 className="w-3.5 h-3.5" />
              放弃更改
            </Button>
          )}

          <Button
            type="button"
            size="sm"
            onClick={handlePublish}
            disabled={saving || !isDirty}
            className="h-8 text-xs gap-1.5"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? '发布中...' : '发布主题'}
          </Button>
        </div>
      </div>

      {/* 主工作区：左配置面板 + 右实时预览 */}
      <div className="grid grid-cols-1 xl:grid-cols-[456px_minmax(0,1fr)] gap-5 items-start">
        {/* 左侧配置面板 */}
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
            <div className="px-2.5 pt-2.5 pb-2 border-b border-border bg-muted/20">
              <TabsList className="w-full grid grid-cols-5 h-9">
                <TabsTrigger value="templates" className="text-xs gap-1 px-1.5">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  模板
                </TabsTrigger>
                <TabsTrigger value="colors" className="text-xs gap-1 px-1.5">
                  <Palette className="w-3.5 h-3.5 shrink-0" />
                  配色
                </TabsTrigger>
                <TabsTrigger value="layout" className="text-xs gap-1 px-1.5">
                  <Layout className="w-3.5 h-3.5 shrink-0" />
                  布局
                </TabsTrigger>
                <TabsTrigger value="content" className="text-xs gap-1 px-1.5">
                  <Layers className="w-3.5 h-3.5 shrink-0" />
                  内容
                </TabsTrigger>
                <TabsTrigger value="css" className="text-xs gap-1 px-1.5">
                  <Code2 className="w-3.5 h-3.5 shrink-0" />
                  CSS
                </TabsTrigger>
              </TabsList>
            </div>

            <div className="p-4 xl:max-h-[calc(100vh-15.5rem)] xl:overflow-y-auto">
              <TabsContent value="templates" className="mt-0">
                <TemplatesPanel
                  activeTemplateId={activeTemplateId}
                  onApplyTemplate={handleApplyTemplate}
                />
              </TabsContent>

              <TabsContent value="colors" className="mt-0">
                <ColorsPanel draft={draft} onChange={handleDraftChange} />
              </TabsContent>

              <TabsContent value="layout" className="mt-0">
                <LayoutPanel draft={draft} onChange={handleDraftChange} />
              </TabsContent>

              <TabsContent value="content" className="mt-0">
                <ContentPanel draft={draft} onChange={handleDraftChange} />
              </TabsContent>

              <TabsContent value="css" className="mt-0">
                <CustomCssPanel draft={draft} onChange={handleDraftChange} />
              </TabsContent>
            </div>
          </Tabs>
        </div>

        {/* 右侧实时预览 */}
        <div className="xl:sticky xl:top-(--header-offset)">
          <PreviewPane
            draft={draft}
            colorMode={previewColorMode}
            onColorModeChange={setPreviewColorMode}
          />
        </div>
      </div>
    </div>
  );
}
