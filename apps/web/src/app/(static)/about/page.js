import AboutContent from './components/AboutContent';
import PublicPageRenderer from '@/app/page-render/[...slug]/PublicPageRenderer';
import { getPageBySlug } from '@/lib/server/pages';
import { getApiInfo, getCachedSettings } from '@/lib/server/layout';

// 运行时动态检查后台自定义 about 页面，避免构建期静态预渲染跳过覆盖逻辑
export const dynamic = 'force-dynamic';

const DEFAULT_SITE_NAME = 'NodeBBS';
const DEFAULT_SITE_LOGO = '/logo.svg';
const DEFAULT_DESCRIPTION =
  '现代化、高性能、支持一键部署的开源社区与论坛平台，基于 Next.js 与 Fastify 构建。';

async function getCustomAboutPage() {
  try {
    // 公开访问仅命中已发布页面，拥有 dashboard.pages 权限的管理员可带 Cookie 预览草稿
    const page = await getPageBySlug('about');
    if (page && ['html', 'markdown'].includes(page.type) && !page.standalone) {
      return page;
    }
    return null;
  } catch (error) {
    console.error('[about] 获取自定义关于页失败，回退内置默认页:', error);
    return null;
  }
}

async function getDefaultAboutContext() {
  const [settings, apiInfo] = await Promise.all([
    getCachedSettings().catch(() => null),
    getApiInfo().catch(() => null),
  ]);

  return {
    siteName: settings?.site_name?.value?.trim() || DEFAULT_SITE_NAME,
    siteLogo: settings?.site_logo?.value?.trim() || DEFAULT_SITE_LOGO,
    siteDescription: settings?.site_description?.value?.trim() || DEFAULT_DESCRIPTION,
    version: apiInfo?.version || '',
  };
}

export async function generateMetadata() {
  const customPage = await getCustomAboutPage();

  if (customPage) {
    return {
      title: customPage.title,
      alternates: {
        canonical: '/about',
      },
    };
  }

  const { siteDescription } = await getDefaultAboutContext();

  return {
    title: '关于',
    description: siteDescription,
    alternates: {
      canonical: '/about',
    },
  };
}

export default async function AboutPage() {
  const customPage = await getCustomAboutPage();

  if (customPage) {
    return (
      <div className="container mx-auto px-4 py-6">
        <PublicPageRenderer type={customPage.type} content={customPage.content} />
      </div>
    );
  }

  const context = await getDefaultAboutContext();

  return <AboutContent {...context} />;
}
