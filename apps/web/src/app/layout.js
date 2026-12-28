import './globals.css';

import { headers } from 'next/headers';
import { AuthProvider } from '@/contexts/AuthContext';
import { NotificationProvider } from '@/contexts/NotificationContext';
import { SettingsProvider } from '@/contexts/SettingsContext';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { ExtensionProviders } from '@/extensions/ExtensionProviders';

// 决策 A：模块硬编码（无运行时开关），底座外壳由「当前业务模块」提供。
// 根布局直接引用 forum 模块的 AppLayout——这是有意的、与后端 modules/index.js 一致的组合根耦合；
// 换业务系统时在复制阶段改这一行（及 modules 注册），而非运行时切换。
import { AppLayout as AppLayoutComponent } from '@/modules/forum/ui';

import ProgressBar from '@/components/common/ProgressBar';
import { SiteAnalytics } from '@/components/common/SiteAnalytics';
import { getLayoutData, generateThemeScript, getLayoutMetadata } from '@/lib/server/layout';
import { normalizeSiteThemeConfig, compileSiteThemeCss } from '@/lib/theme';
import { isTrackablePathname, normalizeAnalyticsConfig } from '@/lib/analytics/config';
import { parseCustomAnalyticsHtml } from '@/lib/analytics/parseCustomScripts';
import { Toaster } from '@/components/common/Toaster';
import { ConfirmPopoverPortal } from '@/components/common/ConfirmPopover';
import { OnlinePresence } from '@/components/common/OnlinePresence';

// 强制动态渲染，因为需要读取 cookies
export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }) {
  return await getLayoutMetadata();
}

export const viewport = {
  width: 'device-width',
  initialScale: 1,
};

function AppLayout({ children, apiInfo }) {
  return <AppLayoutComponent apiInfo={apiInfo}>{children}</AppLayoutComponent>;
}

/**
 * 精简传给客户端 SettingsProvider 的初始配置：
 * 非管理员访客无需在 RSC Payload 中重复携带原始统计脚本配置，减小首屏传输体积
 */
function sanitizeClientSettings(settings, user) {
  if (!settings || typeof settings !== 'object') {
    return settings;
  }

  const canManageSettings = Boolean(
    user?.role === 'admin' ||
      (Array.isArray(user?.permissions) && user.permissions.includes('dashboard.settings'))
  );
  if (canManageSettings) {
    return settings;
  }

  const { site_analytics_scripts, site_analytics_config, ...rest } = settings;
  return rest;
}

export default async function RootLayout({ children }) {
  // 获取所有 SSR 数据 (并行)
  const [{ settings, apiInfo, user, extensionData }, reqHeaders] = await Promise.all([
    getLayoutData(),
    headers(),
  ]);

  // 解析并编译站点前台主题配置（所有规则自动限定于 html[data-surface="forum"]，不影响管理后台）
  const siteThemeConfig = normalizeSiteThemeConfig(settings?.site_theme_config?.value);
  const { tokensCss, customCss } = compileSiteThemeCss(siteThemeConfig);

  // 生成初始化脚本（同步设置 data-surface、前台专属 WebFont 与防闪烁，确保后台零污染与零多余请求）
  const initScript = generateThemeScript(siteThemeConfig);

  // 解析站点统计配置（fail-closed：缺失 x-request-pathname 或位于 /dashboard/* 时不序列化、不注入任何统计脚本）
  const requestPathname = reqHeaders.get('x-request-pathname') || '';
  const analyticsConfig = normalizeAnalyticsConfig(settings?.site_analytics_config?.value);
  const ssrTrackable = Boolean(analyticsConfig.enabled) && isTrackablePathname(requestPathname);

  const customAnalyticsScripts =
    ssrTrackable && analyticsConfig.customScriptsEnabled
      ? settings?.site_analytics_scripts?.value || ''
      : '';

  const parsedHeadTags = customAnalyticsScripts
    ? parseCustomAnalyticsHtml(customAnalyticsScripts)
    : { metas: [], links: [] };

  const clientSettings = sanitizeClientSettings(settings, user);

  return (
    <html lang="zh-CN" suppressHydrationWarning className="overflow-y-scroll">
      <head>
        <style
          id="nb-forum-theme-tokens"
          dangerouslySetInnerHTML={{ __html: tokensCss }}
        />
        <style
          id="nb-forum-theme-custom"
          dangerouslySetInnerHTML={{ __html: customCss }}
        />
        <script dangerouslySetInnerHTML={{ __html: initScript }} />
        {parsedHeadTags.metas.map((metaProps, idx) => (
          <meta key={`site-analytics-meta-${idx}`} {...metaProps} />
        ))}
        {parsedHeadTags.links.map((linkProps, idx) => (
          <link key={`site-analytics-link-${idx}`} {...linkProps} />
        ))}
      </head>
      <body className={`antialiased`}>
        <SettingsProvider initialSettings={clientSettings}>
          <ThemeProvider initialSiteThemeConfig={siteThemeConfig}>
            <AuthProvider initialUser={user}>
              <NotificationProvider>
                <ExtensionProviders initialData={extensionData}>
                  <ProgressBar>
                    <AppLayout apiInfo={apiInfo}>{children}</AppLayout>
                    <OnlinePresence />
                    <Toaster />
                    <ConfirmPopoverPortal />
                  </ProgressBar>
                </ExtensionProviders>
              </NotificationProvider>
            </AuthProvider>
          </ThemeProvider>
        </SettingsProvider>

        {ssrTrackable && (
          <SiteAnalytics
            config={analyticsConfig}
            customScripts={customAnalyticsScripts}
          />
        )}
      </body>
    </html>
  );
}
