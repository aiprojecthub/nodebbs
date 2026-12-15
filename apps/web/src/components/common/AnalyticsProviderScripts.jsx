'use client';

import { useCallback, useEffect, useRef } from 'react';
import Script from 'next/script';

/**
 * 共享的主流统计渠道渲染与 SPA 路由上报组件
 * - GA4：显式传入 `send_to: ga4.measurementId`，保证队列顺序与精准定向
 * - Umami / 百度统计：自动上报 SPA 客户端路由切换 PV，并用归属锁防冲突
 */
export function AnalyticsProviderScripts({
  ownerKey = 'site',
  scriptIdPrefix = 'site-analytics',
  providers,
  trackable,
  pagePath,
}) {
  const initStateRef = useRef({
    ga4Id: '',
    baiduKey: '',
  });
  const lastTrackedRef = useRef({
    ga4: '',
    umami: '',
    baidu: '',
  });

  const { ga4, umami, plausible, cloudflare, clarity, baidu } = providers;

  const ga4Active = trackable && ga4?.enabled && Boolean(ga4.measurementId);
  const umamiActive = trackable && umami?.enabled && Boolean(umami.scriptUrl && umami.websiteId);
  const baiduActive = trackable && baidu?.enabled && Boolean(baidu.siteId);
  const plausibleActive = trackable && plausible?.enabled && Boolean(plausible.domain && plausible.scriptUrl);
  const cloudflareActive = trackable && cloudflare?.enabled && Boolean(cloudflare.token);
  const clarityActive = trackable && clarity?.enabled && Boolean(clarity.projectId);

  const umamiOwnerToken = umamiActive ? `${ownerKey}:${umami.websiteId}` : '';
  const baiduOwnerToken = baiduActive ? `${ownerKey}:${baidu.siteId}` : '';

  const trackUmamiPageView = useCallback(
    (url) => {
      if (typeof window === 'undefined' || typeof window.umami?.track !== 'function') {
        return;
      }
      if (window.__nodebbsUmamiOwner && window.__nodebbsUmamiOwner !== umamiOwnerToken) {
        return;
      }
      if (lastTrackedRef.current.umami === url) {
        return;
      }
      lastTrackedRef.current.umami = url;
      try {
        window.umami.track((props) => ({ ...props, url }));
      } catch {
        // 忽略第三方脚本运行时异常
      }
    },
    [umamiOwnerToken]
  );

  // SPA 路由切换统一 PV 上报
  useEffect(() => {
    if (!trackable || typeof window === 'undefined') {
      return;
    }

    const pageLocation = `${window.location.origin}${pagePath}`;

    // 1. Google Analytics 4
    if (ga4Active) {
      try {
        window.dataLayer = window.dataLayer || [];
        if (typeof window.gtag !== 'function') {
          window.gtag = function gtag() {
            window.dataLayer.push(arguments);
          };
        }
        if (initStateRef.current.ga4Id !== ga4.measurementId) {
          initStateRef.current.ga4Id = ga4.measurementId;
          window.gtag('js', new Date());
          window.gtag('config', ga4.measurementId, { send_page_view: false });
        }
        if (lastTrackedRef.current.ga4 !== pagePath) {
          lastTrackedRef.current.ga4 = pagePath;
          window.gtag('event', 'page_view', {
            send_to: ga4.measurementId,
            page_path: pagePath,
            page_location: pageLocation,
            page_title: document.title,
          });
        }
      } catch {
        // 忽略异常
      }
    }

    // 2. Umami
    if (umamiActive) {
      if (!window.__nodebbsUmamiOwner) {
        window.__nodebbsUmamiOwner = umamiOwnerToken;
      }
      trackUmamiPageView(pagePath);
    }

    // 3. 百度统计
    if (baiduActive) {
      try {
        if (!window.__nodebbsBaiduOwner) {
          window.__nodebbsBaiduOwner = baiduOwnerToken;
        }
        if (window.__nodebbsBaiduOwner === baiduOwnerToken) {
          window._hmt = window._hmt || [];
          if (initStateRef.current.baiduKey !== baiduOwnerToken) {
            initStateRef.current.baiduKey = baiduOwnerToken;
            window._hmt.push(['_setAutoPageview', false]);
          }
          if (lastTrackedRef.current.baidu !== pagePath) {
            lastTrackedRef.current.baidu = pagePath;
            window._hmt.push(['_trackPageview', pagePath]);
          }
        }
      } catch {
        // 忽略异常
      }
    }
  }, [
    trackable,
    pagePath,
    ga4Active,
    ga4?.measurementId,
    umamiActive,
    umamiOwnerToken,
    baiduActive,
    baiduOwnerToken,
    trackUmamiPageView,
  ]);

  if (!trackable) {
    return null;
  }

  return (
    <>
      {ga4Active && (
        <Script
          id={`${scriptIdPrefix}-ga4`}
          src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ga4.measurementId)}`}
          strategy="afterInteractive"
        />
      )}

      {umamiActive && (
        <Script
          id={`${scriptIdPrefix}-umami`}
          src={umami.scriptUrl}
          data-website-id={umami.websiteId}
          data-auto-track="false"
          {...(umami.domains ? { 'data-domains': umami.domains } : {})}
          strategy="afterInteractive"
          onLoad={() => {
            if (typeof window !== 'undefined' && !window.__nodebbsUmamiOwner) {
              window.__nodebbsUmamiOwner = umamiOwnerToken;
            }
            trackUmamiPageView(pagePath);
          }}
        />
      )}

      {plausibleActive && (
        <Script
          id={`${scriptIdPrefix}-plausible`}
          src={plausible.scriptUrl}
          data-domain={plausible.domain}
          strategy="afterInteractive"
        />
      )}

      {cloudflareActive && (
        <Script
          id={`${scriptIdPrefix}-cloudflare`}
          src="https://static.cloudflareinsights.com/beacon.min.js"
          data-cf-beacon={JSON.stringify({ token: cloudflare.token })}
          strategy="afterInteractive"
        />
      )}

      {clarityActive && (
        <Script id={`${scriptIdPrefix}-clarity`} strategy="afterInteractive">
          {`(function(c,l,a,r,i,t,y){
c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;
y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);
})(window, document, "clarity", "script", ${JSON.stringify(clarity.projectId)});`}
        </Script>
      )}

      {baiduActive && (
        <Script
          id={`${scriptIdPrefix}-baidu`}
          src={`https://hm.baidu.com/hm.js?${encodeURIComponent(baidu.siteId)}`}
          strategy="afterInteractive"
        />
      )}
    </>
  );
}
