'use client';

import { Suspense, useMemo } from 'react';
import Script from 'next/script';
import { usePathname, useSearchParams } from 'next/navigation';
import { AnalyticsProviderScripts } from '@/components/common/AnalyticsProviderScripts';
import { isTrackablePathname, normalizeAnalyticsConfig } from '@/lib/analytics/config';
import { parseCustomAnalyticsHtml } from '@/lib/analytics/parseCustomScripts';

function SiteAnalyticsInner({ config, customScripts = '' }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const normalized = useMemo(() => normalizeAnalyticsConfig(config), [config]);
  const parsedCustom = useMemo(
    () => (normalized.customScriptsEnabled ? parseCustomAnalyticsHtml(customScripts) : null),
    [normalized.customScriptsEnabled, customScripts]
  );

  const search = searchParams?.toString() || '';
  const fullPath = search ? `${pathname}?${search}` : pathname || '/';

  const trackable = normalized.enabled && isTrackablePathname(pathname);

  const customActive =
    trackable &&
    normalized.customScriptsEnabled &&
    Boolean(parsedCustom && (parsedCustom.scripts.length > 0 || parsedCustom.noscripts.length > 0));

  return (
    <>
      <AnalyticsProviderScripts
        ownerKey="site"
        scriptIdPrefix="site-analytics"
        providers={normalized.providers}
        trackable={trackable}
        pagePath={fullPath}
      />

      {/* 轨道 B：受控高级自定义脚本（仅注入安全解析后的 <script> 与 <noscript>） */}
      {customActive &&
        parsedCustom.scripts.map((item) =>
          item.src ? (
            <Script
              key={item.id}
              id={item.id}
              src={item.src}
              strategy="afterInteractive"
              {...item.attrs}
            />
          ) : (
            <Script
              key={item.id}
              id={item.id}
              strategy="afterInteractive"
              {...item.attrs}
            >
              {item.content}
            </Script>
          )
        )}

      {customActive &&
        parsedCustom.noscripts.map((html, idx) => (
          <noscript
            key={`site-analytics-noscript-${idx}`}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        ))}
    </>
  );
}

export function SiteAnalytics(props) {
  return (
    <Suspense fallback={null}>
      <SiteAnalyticsInner {...props} />
    </Suspense>
  );
}
