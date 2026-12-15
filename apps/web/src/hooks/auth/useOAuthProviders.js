'use client';

import { useState, useEffect } from 'react';
import { oauthConfigApi } from '@/lib/api';

/**
 * 判断当前是否处于微信内置浏览器（SSR 安全，客户端挂载后检测）
 */
export function useIsWechatBrowser() {
  const [isWechatBrowser, setIsWechatBrowser] = useState(false);

  useEffect(() => {
    if (typeof navigator !== 'undefined') {
      setIsWechatBrowser(/MicroMessenger/i.test(navigator.userAgent));
    }
  }, []);

  return isWechatBrowser;
}

/**
 * 判断某 OAuth 提供商是否适用于当前浏览器环境
 * - 微信小程序（仅 miniprogram / direct_code）：不在 Web 端展示
 * - 微信公众号（仅 wechat_h5）：仅在微信内置浏览器展示
 */
export function isProviderAvailableInBrowser(provider, isWechatBrowser) {
  if (!provider?.isEnabled) return false;
  if (provider.callbackMode === 'direct_code') return false;
  const clients = Array.isArray(provider.supportedClients)
    ? provider.supportedClients
    : ['web'];
  if (clients.includes('web')) return true;
  if (isWechatBrowser && clients.includes('wechat_h5')) return true;
  return false;
}

export function useOAuthProviders({ enabled = true } = {}) {
  const [oauthProviders, setOauthProviders] = useState([]);
  const [loadingConfig, setLoadingConfig] = useState(true);

  useEffect(() => {
    if (!enabled) return;

    const fetchOauthConfig = async () => {
      try {
        setLoadingConfig(true);
        const oauthData = await oauthConfigApi.getProviders();
        if (oauthData?.items) {
          setOauthProviders(oauthData.items);
        }
      } catch (error) {
        console.error('Failed to fetch oauth config:', error);
      } finally {
        setLoadingConfig(false);
      }
    };

    fetchOauthConfig();
  }, [enabled]);

  return { oauthProviders, loadingConfig };
}
