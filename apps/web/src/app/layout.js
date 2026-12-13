import './globals.css';

import { AuthProvider } from '@/contexts/AuthContext';
import { SettingsProvider } from '@/contexts/SettingsContext';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { ExtensionProviders } from '@/extensions/ExtensionProviders';

// 决策 A：模块硬编码（无运行时开关），底座外壳由「当前业务模块」提供。
// 根布局直接引用 forum 模块的 AppLayout——这是有意的、与后端 modules/index.js 一致的组合根耦合；
// 换业务系统时在复制阶段改这一行（及 modules 注册），而非运行时切换。
import { AppLayout as AppLayoutComponent } from '@/modules/forum/ui';

import ProgressBar from '@/components/common/ProgressBar';
import { getLayoutData, generateThemeScript, getLayoutMetadata } from '@/lib/server/layout';
import { normalizeSiteThemeConfig, compileSiteThemeCss } from '@/lib/theme';
import { Toaster } from '@/components/common/Toaster';
import { ConfirmPopoverPortal } from '@/components/common/ConfirmPopover';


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

export default async function RootLayout({ children }) {
  // 获取所有 SSR 数据 (并行)
  const { settings, apiInfo, user, extensionData } = await getLayoutData();

  // 解析并编译站点前台主题配置（所有规则自动限定于 html[data-surface="forum"]，不影响管理后台）
  const siteThemeConfig = normalizeSiteThemeConfig(settings?.site_theme_config?.value);
  const { tokensCss, customCss } = compileSiteThemeCss(siteThemeConfig);

  // 生成初始化脚本（同步设置 data-surface、前台专属 WebFont 与防闪烁，确保后台零污染与零多余请求）
  const initScript = generateThemeScript(siteThemeConfig);

  // 准备统计脚本
  const analyticsScript = settings?.site_analytics_scripts?.value || '';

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
      </head>
      <body className={`antialiased`}>
        {/* 自定义统计脚本注入 */}
        {analyticsScript && (
          <div 
             style={{ display: 'none' }} 
             dangerouslySetInnerHTML={{ __html: analyticsScript }} 
          />
        )}

        <SettingsProvider initialSettings={settings}>
          <ThemeProvider initialSiteThemeConfig={siteThemeConfig}>
            <AuthProvider initialUser={user}>
              <ExtensionProviders initialData={extensionData}>
                <ProgressBar>
                  <AppLayout apiInfo={apiInfo}>{children}</AppLayout>
                  <Toaster />
                  <ConfirmPopoverPortal />
                </ProgressBar>
              </ExtensionProviders>
            </AuthProvider>
          </ThemeProvider>
        </SettingsProvider>
      </body>
    </html>
  );
}
