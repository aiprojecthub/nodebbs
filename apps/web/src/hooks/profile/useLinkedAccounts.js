'use client';

import { useState, useCallback, useEffect, useMemo } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { authApi } from '@/lib/api';
import {
  useOAuthProviders,
  useIsWechatBrowser,
  isProviderAvailableInBrowser,
} from '@/hooks/auth/useOAuthProviders';
import { getProviderName } from '@/components/auth/OAuthProviderIcon';
import { toast } from 'sonner';

/**
 * 三方账号关联 Hook
 *
 * 把「已启用的平台」（/oauth/providers）与「当前用户已关联的账号」（/oauth/accounts）
 * 合并成一份可直接渲染的行数据。平台被管理员停用后，已关联的记录仍会保留在列表里，
 * 否则用户将无从解绑。
 */
export function useLinkedAccounts() {
  const { user, refreshUser } = useAuth();
  const { oauthProviders: enabledProviders } = useOAuthProviders();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // ===== 解绑对话框状态 =====
  const [unlinkTarget, setUnlinkTarget] = useState(null);
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // ===== 关联中的平台（跳转前的 loading）=====
  const [linkingProvider, setLinkingProvider] = useState(null);

  const fetchAccounts = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const result = await authApi.getOAuthAccounts();
      setData(result);
    } catch (err) {
      // 不能只吞进 console：rows 会退化成空数组，整张卡片直接从页面消失，
      // 用户分不清是「没绑过」还是「请求失败」
      console.error('获取关联账号失败:', err);
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAccounts();
  }, [fetchAccounts]);

  const isWechatBrowser = useIsWechatBrowser();

  /**
   * 合并成渲染用的行：已启用平台 ∪ 已关联平台
   */
  const rows = useMemo(() => {
    const WECHAT_CHANNELS = ['wechat_open', 'wechat_mp', 'wechat_miniprogram'];
    const linked = data?.accounts ?? [];
    const linkable = data?.linkableProviders ?? [];
    const linkedMap = new Map(linked.map((item) => [item.provider, item]));
    const hasUnifiedWechat = linkedMap.has('wechat');

    const merged = new Map();

    for (const provider of enabledProviders) {
      // 已通过 UnionID 归并关联为统一微信身份 'wechat' 时，不再重复渲染未关联的微信各分端行
      if (
        hasUnifiedWechat &&
        WECHAT_CHANNELS.includes(provider.provider) &&
        !linkedMap.has(provider.provider)
      ) {
        continue;
      }

      merged.set(provider.provider, {
        provider: provider.provider,
        displayName: provider.displayName || getProviderName(provider.provider),
        iconUrl: provider.iconUrl || null,
        displayOrder: provider.displayOrder ?? 0,
        isEnabled: true,
        availableInCurrentBrowser: isProviderAvailableInBrowser(
          provider,
          isWechatBrowser
        ),
        account: linkedMap.get(provider.provider) || null,
      });
    }

    // 已关联但不在启用列表中的（含平台停用、或统一微信身份域 'wechat'），补进来以便展示与解绑
    for (const account of linked) {
      if (merged.has(account.provider)) continue;
      merged.set(account.provider, {
        provider: account.provider,
        displayName: account.displayName || getProviderName(account.provider),
        iconUrl: account.iconUrl || null,
        displayOrder: account.displayOrder ?? 999,
        isEnabled: account.isEnabled === true,
        availableInCurrentBrowser: false,
        account,
      });
    }

    return Array.from(merged.values())
      .map((row) => ({
        ...row,
        // 平台需同时「已启用」「适用于当前端」且「后端支持关联」才给关联入口
        canLink:
          row.isEnabled &&
          row.availableInCurrentBrowser &&
          linkable.includes(row.provider),
        canUnlink: !!row.account && !!data?.canUnlink,
      }))
      // 未关联且不可关联的平台没有任何可操作项，不必占位
      .filter((row) => row.account || row.canLink)
      .sort((a, b) => a.displayOrder - b.displayOrder);
  }, [data, enabledProviders, isWechatBrowser]);

  /**
   * 发起关联：拿授权链接后整页跳转，回调落在 /auth/[provider]/callback
   */
  const handleLink = useCallback(async (provider) => {
    try {
      setLinkingProvider(provider);
      const { authorizationUri } = await authApi.getOAuthLinkUrl(provider);
      window.location.href = authorizationUri;
    } catch (error) {
      console.error('发起账号关联失败:', error);
      toast.error(error.message || '发起关联失败');
      setLinkingProvider(null);
    }
  }, []);

  // ===== 解绑对话框 =====
  const openUnlinkDialog = useCallback((row) => {
    setUnlinkTarget(row);
    setPassword('');
  }, []);

  const closeUnlinkDialog = useCallback(() => {
    setUnlinkTarget(null);
    setPassword('');
  }, []);

  const requiresPassword = !!data?.unlinkRequiresPassword;

  const handleUnlink = useCallback(async () => {
    if (!unlinkTarget) return;

    if (requiresPassword && !password) {
      toast.error('请输入当前密码');
      return;
    }

    setSubmitting(true);
    try {
      await authApi.unlinkOAuthAccount(
        unlinkTarget.provider,
        requiresPassword ? password : undefined
      );
      toast.success(`已解除 ${unlinkTarget.displayName} 关联`);
      closeUnlinkDialog();
      await Promise.all([fetchAccounts(), refreshUser()]);
    } catch (error) {
      console.error('解除关联失败:', error);
      toast.error(error.message || '解除关联失败');
    } finally {
      setSubmitting(false);
    }
  }, [
    unlinkTarget,
    requiresPassword,
    password,
    closeUnlinkDialog,
    fetchAccounts,
    refreshUser,
  ]);

  return {
    user,
    rows,
    loading,
    error,
    loginMethods: data?.loginMethods,
    // 解绑会锁死账号时给出引导文案
    canUnlink: !!data?.canUnlink,
    requiresPassword,
    linkingProvider,
    handleLink,
    unlinkTarget,
    openUnlinkDialog,
    closeUnlinkDialog,
    password,
    setPassword,
    submitting,
    handleUnlink,
    refresh: fetchAccounts,
  };
}
