/**
 * 官方内置一键主题模板库
 *
 * 每套模板完全由标准 site_theme_config 驱动（含色彩、布局形态、表面材质、背景纹理与自定义 CSS），
 * 站长点击即可一键切换出截然不同的站点气质，并可在此基础上继续二次微调或导出为 JSON 分享。
 */

import { DEFAULT_SITE_THEME_CONFIG, normalizeSiteThemeConfig } from '@/lib/theme/schema';

export const STARTER_THEME_TEMPLATES = [
  {
    id: 'modern',
    name: '现代社区',
    tagline: '默认三栏墨白卡片流，均衡现代的通用讨论体验',
    tags: ['三栏', '卡片流', '极简'],
    preview: {
      bg: '#fafafa',
      card: '#ffffff',
      accent: '#262626',
      nav: 'sidebar',
      list: 'card',
      dark: false,
    },
    patch: {
      preset: 'default',
      defaultColorMode: 'system',
      radius: 'md',
      containerWidth: 'standard',
      fontFamily: 'system',
      surfaceStyle: 'flat',
      backgroundPattern: 'none',
      layout: {
        navPosition: 'sidebar',
        topicListStyle: 'card',
        showRightSidebar: true,
        showTopicThumbnails: true,
        showHomeCategories: false,
        headerStyle: 'glass',
      },
      customCss: '',
    },
  },
  {
    id: 'geek-node',
    name: '极客节点',
    tagline: '类 V2EX / Hacker News 高信息密度，顶部导航 + 紧凑单行 + 锐利框线',
    tags: ['顶部导航', '高密度', '硬朗框线'],
    preview: {
      bg: '#f4f6f9',
      card: '#ffffff',
      accent: '#0f766e',
      nav: 'top',
      list: 'compact',
      dark: false,
    },
    patch: {
      preset: 'custom',
      defaultColorMode: 'system',
      customColors: {
        primary: '#0f766e',
        neutral: 'slate',
        overrides: { light: {}, dark: {} },
      },
      radius: 'sm',
      containerWidth: 'compact',
      fontFamily: 'inter',
      surfaceStyle: 'bordered',
      backgroundPattern: 'dots',
      layout: {
        navPosition: 'top',
        topicListStyle: 'compact',
        showRightSidebar: true,
        showTopicThumbnails: false,
        showHomeCategories: false,
        headerStyle: 'bordered',
      },
      customCss:
        '[data-nb="topic-card"][data-nb-pinned="true"] {\n  border-left: 3px solid var(--primary);\n}\n',
    },
  },
  {
    id: 'visual-gallery',
    name: '视觉画廊',
    tagline: '双列图文封面网格 + 柔和浮起投影 + 顶部光晕，适合设计/作品/生活社区',
    tags: ['图文网格', '浮起投影', '大画布'],
    preview: {
      bg: '#faf8ff',
      card: '#ffffff',
      accent: '#7c3aed',
      nav: 'top',
      list: 'grid',
      dark: false,
    },
    patch: {
      preset: 'custom',
      defaultColorMode: 'system',
      customColors: {
        primary: '#7c3aed',
        neutral: 'zinc',
        overrides: { light: {}, dark: {} },
      },
      radius: 'lg',
      containerWidth: 'wide',
      fontFamily: 'system',
      surfaceStyle: 'elevated',
      backgroundPattern: 'gradient',
      layout: {
        navPosition: 'top',
        topicListStyle: 'grid',
        showRightSidebar: false,
        showTopicThumbnails: true,
        showHomeCategories: false,
        headerStyle: 'glass',
      },
      customCss: '',
    },
  },
  {
    id: 'warm-editorial',
    name: '书卷长文',
    tagline: '暖纸底色 + 衬线排版 + 1024px 沉浸阅读宽 + 独立大留白卡片',
    tags: ['暖纸色板', '衬线字体', '深度阅读'],
    preview: {
      bg: '#f5f0e6',
      card: '#fcfaf5',
      accent: '#b45309',
      nav: 'top',
      list: 'comfortable',
      dark: false,
    },
    patch: {
      preset: 'paper',
      defaultColorMode: 'light',
      radius: 'md',
      containerWidth: 'compact',
      fontFamily: 'serif',
      surfaceStyle: 'elevated',
      backgroundPattern: 'none',
      layout: {
        navPosition: 'top',
        topicListStyle: 'comfortable',
        showRightSidebar: false,
        showTopicThumbnails: true,
        showHomeCategories: false,
        headerStyle: 'solid',
      },
      customCss: '',
    },
  },
  {
    id: 'classic-portal',
    name: '经典门户',
    tagline: '经典社区蓝 + 首页版块宫格速览 + 多列门户页脚，传统 BBS 归属感',
    tags: ['首页版块宫格', '社区蓝', '门户页脚'],
    preview: {
      bg: '#f4f7fb',
      card: '#ffffff',
      accent: '#2563eb',
      nav: 'top',
      list: 'card',
      dark: false,
    },
    patch: {
      preset: 'custom',
      defaultColorMode: 'system',
      customColors: {
        primary: '#2563eb',
        neutral: 'slate',
        overrides: { light: {}, dark: {} },
      },
      radius: 'md',
      containerWidth: 'standard',
      fontFamily: 'system',
      surfaceStyle: 'elevated',
      backgroundPattern: 'none',
      layout: {
        navPosition: 'top',
        topicListStyle: 'card',
        showRightSidebar: true,
        showTopicThumbnails: true,
        showHomeCategories: true,
        headerStyle: 'solid',
      },
      footer: {
        style: 'columns',
        tagline: '专注高质量交流与知识沉淀的开放社区',
        showPoweredBy: true,
        columns: [
          {
            title: '社区导航',
            links: [
              { label: '全部版块', href: '/categories', external: false },
              { label: '标签广场', href: '/tags', external: false },
              { label: '排行榜', href: '/rank', external: false },
            ],
          },
          {
            title: '站点资源',
            links: [
              { label: 'RSS 订阅', href: '/rss.xml', external: true },
              { label: 'API 文档', href: '/reference', external: false },
              { label: '关于我们', href: '/about', external: false },
            ],
          },
        ],
      },
      customCss: '',
    },
  },
  {
    id: 'midnight-aurora',
    name: '午夜极光',
    tagline: '默认暗黑 + 极光 Nord 色板 + 毛玻璃卡片 + 工程方格底纹，极客暗夜范',
    tags: ['默认暗色', '毛玻璃', '工程方格'],
    preview: {
      bg: '#2e3440',
      card: '#3b4252',
      accent: '#88c0d0',
      nav: 'sidebar',
      list: 'card',
      dark: true,
    },
    patch: {
      preset: 'nord',
      defaultColorMode: 'dark',
      radius: 'lg',
      containerWidth: 'standard',
      fontFamily: 'inter',
      surfaceStyle: 'glass',
      backgroundPattern: 'grid',
      layout: {
        navPosition: 'sidebar',
        topicListStyle: 'card',
        showRightSidebar: true,
        showTopicThumbnails: true,
        showHomeCategories: false,
        headerStyle: 'glass',
      },
      customCss:
        '[data-nb="topic-card"][data-nb-pinned="true"] {\n  border-left: 3px solid var(--primary);\n}\n',
    },
  },
];

/**
 * 将模板补丁应用到当前草稿：保留站长已填写的公告/Hero/自定义导航等运营内容（除非模板显式提供），
 * 仅切换视觉与布局体系，避免误删运营文案。
 */
export function applyStarterTemplate(currentDraft, templateId) {
  const tpl = STARTER_THEME_TEMPLATES.find((t) => t.id === templateId);
  if (!tpl) return normalizeSiteThemeConfig(currentDraft);

  const current = normalizeSiteThemeConfig(currentDraft);
  const merged = {
    ...DEFAULT_SITE_THEME_CONFIG,
    ...tpl.patch,
    // 保留站长已有权限开关与文案内容
    allowUserThemeSwitch: current.allowUserThemeSwitch,
    allowUserColorModeSwitch: current.allowUserColorModeSwitch,
    allowUserFontSizeSwitch: current.allowUserFontSizeSwitch,
    announcement: current.announcement,
    hero: current.hero,
    navigation: current.navigation,
    footer: {
      // 透传 current.footer 以保留站长已配置的驱动标识/默认链接开关与单行链接
      ...current.footer,
      ...(tpl.patch.footer?.style ? { style: tpl.patch.footer.style } : {}),
      // 仅当站长尚未填写页脚文案或链接列时，才使用模板内置示例
      tagline: current.footer.tagline || tpl.patch.footer?.tagline || '',
      columns:
        current.footer.columns.length > 0
          ? current.footer.columns
          : tpl.patch.footer?.columns || [],
    },
    customColors: {
      ...DEFAULT_SITE_THEME_CONFIG.customColors,
      ...(tpl.patch.customColors || {}),
    },
    layout: {
      ...DEFAULT_SITE_THEME_CONFIG.layout,
      ...(tpl.patch.layout || {}),
    },
  };

  return normalizeSiteThemeConfig(merged);
}
