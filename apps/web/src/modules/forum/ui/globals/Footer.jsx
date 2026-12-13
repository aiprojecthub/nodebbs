'use client';

import { ExternalLink, Github } from 'lucide-react';
import Link from '@/components/common/Link';
import { useSettings } from '@/contexts/SettingsContext';
import { useForumTheme } from '@/contexts/ThemeContext';

/**
 * 全局页脚（由 AppLayout 渲染，全站及移动端可见）。
 * 支持两种模式：
 * - compact（默认）：极简单行版权 + 链接
 * - columns（门户多列）：品牌简介 + 自定义多列链接 + 底部版权栏
 */
export default function Footer({ version }) {
  const { settings } = useSettings();
  const { forumTheme } = useForumTheme();
  const currentYear = new Date().getFullYear();

  const siteName = settings?.site_name?.value || 'NodeBBS';
  const siteLogo = settings?.site_logo?.value || '/logo.svg';
  const siteDescription = settings?.site_description?.value || '';

  const footerCfg = forumTheme?.footer || {};
  const footerStyle = footerCfg.style || 'compact';
  const showPoweredBy = footerCfg.showPoweredBy !== false;
  const columns = Array.isArray(footerCfg.columns) ? footerCfg.columns : [];
  const tagline = footerCfg.tagline || siteDescription;

  const defaultLinks = [
    { label: 'RSS', href: '/rss.xml', external: true },
    { label: 'API 文档', href: '/reference' },
    { label: '关于', href: '/about' },
  ];

  const isMultiColumn = footerStyle === 'columns';

  return (
    <footer
      data-nb="footer"
      data-nb-footer-style={footerStyle}
      className="border-t border-border/60 mt-10 bg-card/35"
    >
      {isMultiColumn && (
        <div
          data-nb="footer-columns"
          className="forum-container px-4 sm:px-6 lg:px-8 pt-10 pb-8 border-b border-border/50"
        >
          <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
            {/* 品牌信息列 */}
            <div className="md:col-span-5 space-y-3">
              <Link href="/" className="inline-flex items-center gap-2.5">
                <img src={siteLogo} alt={siteName} className="h-7 w-auto max-w-28" />
                <span className="text-base font-bold text-foreground tracking-tight">
                  {siteName}
                </span>
              </Link>
              {tagline && (
                <p className="text-xs text-muted-foreground leading-relaxed max-w-sm">
                  {tagline}
                </p>
              )}
            </div>

            {/* 自定义多列链接（若未配置则展示默认 2 列） */}
            <div className="md:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-6">
              {(columns.length > 0
                ? columns
                : [
                    {
                      title: '社区',
                      links: [
                        { label: '全部版块', href: '/categories', external: false },
                        { label: '标签广场', href: '/tags', external: false },
                        { label: '排行榜', href: '/rank', external: false },
                      ],
                    },
                    {
                      title: '资源',
                      links: defaultLinks,
                    },
                  ]
              ).map((col, idx) => (
                <div key={`${col.title}-${idx}`} className="space-y-2.5">
                  <h4 className="text-xs font-semibold text-foreground tracking-wide">
                    {col.title}
                  </h4>
                  <ul className="space-y-2 text-xs text-muted-foreground">
                    {(col.links || []).map((link, linkIdx) => (
                      <li key={`${link.href}-${linkIdx}`}>
                        {link.external ? (
                          <a
                            href={link.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 hover:text-foreground transition-colors"
                          >
                            <span>{link.label}</span>
                            <ExternalLink className="w-3 h-3 opacity-60" />
                          </a>
                        ) : (
                          <Link
                            href={link.href}
                            className="hover:text-foreground transition-colors"
                          >
                            {link.label}
                          </Link>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="forum-container px-4 sm:px-6 lg:px-8 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-muted-foreground">
        {/* 版权 + 链接 */}
        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
          <span>
            © {currentYear} {siteName}
          </span>
          {settings?.site_footer_html?.value ? (
            <div
              className="flex flex-wrap items-center gap-x-2 gap-y-1 [&_a]:hover:text-foreground [&_a]:transition-colors"
              dangerouslySetInnerHTML={{ __html: settings.site_footer_html.value }}
            />
          ) : (
            !isMultiColumn &&
            defaultLinks.map((link) => (
              <span key={link.href} className="flex items-center gap-2">
                <span>·</span>
                {link.external ? (
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-foreground transition-colors"
                  >
                    {link.label}
                  </a>
                ) : (
                  <Link href={link.href} className="hover:text-foreground transition-colors">
                    {link.label}
                  </Link>
                )}
              </span>
            ))
          )}
        </div>

        {/* NodeBBS 标识 */}
        {showPoweredBy && (
          <a
            href="https://github.com/aiprojecthub/nodebbs"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-foreground transition-colors inline-flex items-center gap-1 shrink-0"
          >
            <Github className="w-3.5 h-3.5" />
            Built with NodeBBS {version && `v${version}`}
          </a>
        )}
      </div>
    </footer>
  );
}
