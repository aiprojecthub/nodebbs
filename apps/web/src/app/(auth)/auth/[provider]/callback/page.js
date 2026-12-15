'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams, useParams } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { authApi } from '@/lib/api';
import { toast } from 'sonner';
import { Loading } from '@/components/common/Loading';
import { getProviderName } from '@/components/auth/OAuthProviderIcon';

/**
 * 通用 OAuth / OIDC 回调页面（动态路由 /auth/[provider]/callback）
 *
 * 元数据驱动：不再维护硬编码白名单与 switch 分支，天然支持所有内置与自定义 OIDC/OAuth2 提供商。
 * 同时承载「登录」与「关联账号」两种流程：
 * - 普通前端回调：靠 state 前缀（'lk'）区分关联与登录；
 * - 服务端 form_post 回调（如 Apple ticket 模式）：靠 URL 中的 flow=link 以及 /oauth/exchange 返回的 action 区分。
 */
export default function OAuthCallback() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const params = useParams();
  const { setAuthData, refreshUser } = useAuth();
  const [status, setStatus] = useState('processing'); // processing, success, error
  const [errorMessage, setErrorMessage] = useState('');
  const [isLink, setIsLink] = useState(false);
  // 防重入锁：React StrictMode 下 useEffect 会挂载执行两次，避免一次性 code / ticket 被重复消费
  const handledRef = useRef(false);

  const provider = params.provider; // 从 URL 路径获取 provider

  useEffect(() => {
    if (!provider || handledRef.current) {
      return;
    }
    handledRef.current = true;

    const handleCallback = async () => {
      const code = searchParams.get('code');
      const state = searchParams.get('state');
      const error = searchParams.get('error');
      const ticket = searchParams.get('ticket'); // 服务端回调下发的一次性交换票据
      const flow = searchParams.get('flow');

      // 关联流程：失败也要回设置页，而不是把用户丢回首页
      const isLinkFlow = flow === 'link' || isLinkState(state);
      const backPath = isLinkFlow ? '/profile/settings' : '/';
      setIsLink(isLinkFlow);

      // 基础 slug 合法性防御
      if (!/^[a-z0-9_-]{1,50}$/i.test(provider)) {
        setStatus('error');
        setErrorMessage(`不支持的登录方式: ${provider}`);
        toast.error(`不支持的登录方式: ${provider}`);
        setTimeout(() => router.push(backPath), 2000);
        return;
      }

      // 处理错误
      if (error) {
        console.error(`${provider} OAuth error:`, error);
        setStatus('error');
        const errorMsg = getErrorMessage(error, provider, isLinkFlow);
        setErrorMessage(errorMsg);
        toast.error(errorMsg);
        setTimeout(() => router.push(backPath), 2000);
        return;
      }

      // 1. 一次性票据换取（Apple form_post 等服务端回调模式：同时支持登录与账号关联）
      if (ticket) {
        try {
          setStatus('processing');
          const exchangeRes = await authApi.exchangeOAuthTicket(ticket);
          const isTicketLink = exchangeRes?.action === 'link';
          setIsLink(isTicketLink);

          if (isTicketLink) {
            await refreshUser();
            setStatus('success');
            toast.success(exchangeRes.message || '关联成功');
            const target = sanitizeClientReturnUrl(
              exchangeRes.returnUrl,
              '/profile/settings'
            );
            setTimeout(() => router.push(target), 500);
            return;
          }

          // 登录：拉取完整 /auth/me（含 RBAC、封禁状态、needsUsernameSetup）并刷新站点设置
          const currentUser = await setAuthData();
          if (!currentUser) {
            throw new Error('无法获取用户信息');
          }
          setStatus('success');
          toast.success(`欢迎回来，${currentUser.name || currentUser.username}！`);
          const target = sanitizeClientReturnUrl(exchangeRes?.returnUrl, '/');
          setTimeout(() => router.push(target), 500);
          return;
        } catch (err) {
          console.error(`${provider} ticket exchange failed:`, err);
          const errorMsg =
            err.message ||
            `${getProviderName(provider)} ${isLinkFlow ? '关联' : '登录'}验证失败，请重试`;
          setStatus('error');
          setErrorMessage(errorMsg);
          toast.error(errorMsg);
          setTimeout(() => router.push(backPath), 3000);
          return;
        }
      }

      // 2. 关联账号流程（前端 code 回调模式）：绑定到当前登录用户，不签发新 token、不切换身份
      if (isLinkFlow) {
        if (!code) {
          setStatus('error');
          setErrorMessage('关联失败，缺少授权凭证');
          setTimeout(() => router.push(backPath), 2000);
          return;
        }

        try {
          setStatus('processing');
          const result = await authApi.linkOAuthCallback(provider, code, state);
          setStatus('success');
          toast.success(result.message || '关联成功');
          await refreshUser();
          setTimeout(() => router.push(backPath), 500);
        } catch (err) {
          console.error(`${provider} link error:`, err);
          setStatus('error');
          const errorMsg =
            err.message || `${getProviderName(provider)} 关联失败`;
          setErrorMessage(errorMsg);
          toast.error(errorMsg);
          setTimeout(() => router.push(backPath), 3000);
        }
        return;
      }

      // 没有 code 且没有 ticket，重定向到首页
      if (!code) {
        console.error('Missing code or ticket');
        setStatus('error');
        setErrorMessage('授权失败，缺少凭证');
        setTimeout(() => router.push('/'), 1000);
        return;
      }

      // 3. 标准前端 code 登录回调（统一调用 /oauth/:provider/callback）
      try {
        setStatus('processing');
        const result = await authApi.oauthCallback(provider, code, state);

        if (result?.user) {
          // 统一调用 setAuthData() 拉取完整 /auth/me（补齐 RBAC、封禁状态、needsUsernameSetup）并刷新设置
          const currentUser = await setAuthData();
          const displayUser = currentUser || result.user;
          setStatus('success');
          toast.success(
            `欢迎回来，${displayUser.name || displayUser.username}！`
          );

          const target = sanitizeClientReturnUrl(result.returnUrl, '/');
          setTimeout(() => router.push(target), 500);
        } else {
          throw new Error('登录响应格式错误');
        }
      } catch (err) {
        console.error(`${provider} callback error:`, err);
        setStatus('error');

        let errorMsg = err.message || `${getProviderName(provider)} 登录失败`;

        if (errorMsg.includes('已关闭用户注册')) {
          errorMsg =
            '系统当前已关闭新用户注册，如果您已有账号，请使用邮箱密码登录';
        } else if (errorMsg.includes('账号已被封禁')) {
          errorMsg = '您的账号已被封禁，如有疑问请联系管理员';
        }

        setErrorMessage(errorMsg);
        toast.error(errorMsg);
        setTimeout(() => router.push('/'), 3000);
      }
    };

    handleCallback();
  }, []); // 只在组件挂载时执行一次

  return (
    <div className='text-center space-y-4 max-w-md px-4'>
      {status === 'processing' && (
        <Loading
          text={`正在${isLink ? '关联' : '通过'} ${getProviderName(provider)}${isLink ? '' : ' 登录'}...`}
        />
      )}

      {status === 'success' && (
        <>
          <div className='rounded-full h-12 w-12 bg-green-100 dark:bg-green-900 flex items-center justify-center mx-auto'>
            <svg
              className='h-6 w-6 text-green-600 dark:text-green-400'
              fill='none'
              viewBox='0 0 24 24'
              stroke='currentColor'
            >
              <path
                strokeLinecap='round'
                strokeLinejoin='round'
                strokeWidth={2}
                d='M5 13l4 4L19 7'
              />
            </svg>
          </div>
          <p className='text-muted-foreground'>{isLink ? '关联成功！' : '登录成功！'}</p>
        </>
      )}

      {status === 'error' && (
        <>
          <div className='rounded-full h-12 w-12 bg-red-100 dark:bg-red-900 flex items-center justify-center mx-auto'>
            <svg
              className='h-6 w-6 text-red-600 dark:text-red-400'
              fill='none'
              viewBox='0 0 24 24'
              stroke='currentColor'
            >
              <path
                strokeLinecap='round'
                strokeLinejoin='round'
                strokeWidth={2}
                d='M6 18L18 6M6 6l12 12'
              />
            </svg>
          </div>
          <p className='text-muted-foreground font-medium'>{isLink ? '关联失败' : '登录失败'}</p>
          {errorMessage && (
            <p className='text-sm text-muted-foreground'>{errorMessage}</p>
          )}
          <p className='text-xs text-muted-foreground'>
            {isLink ? '正在返回设置页...' : '正在返回首页...'}
          </p>
        </>
      )}
    </div>
  );
}

const LINK_STATE_PREFIX = 'lk';

function isLinkState(state) {
  return typeof state === 'string' && state.startsWith(LINK_STATE_PREFIX);
}

/**
 * 客户端二次兜底校验回跳路径（仅允许单斜杠开头的站内相对路径）
 */
function sanitizeClientReturnUrl(rawUrl, fallback = '/') {
  if (typeof rawUrl !== 'string') return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return fallback;
  }
  return trimmed;
}

/**
 * 获取友好的错误信息
 */
function getErrorMessage(error, provider, isLink = false) {
  const providerName = getProviderName(provider);
  const action = isLink ? '关联' : '登录';

  const errorMessages = {
    access_denied: `您拒绝了 ${providerName} 授权`,
    invalid_request: '授权请求无效',
    unauthorized_client: '应用未授权',
    unsupported_response_type: '不支持的响应类型',
    invalid_scope: '无效的授权范围',
    server_error: `${providerName} 服务器错误`,
    temporarily_unavailable: `${providerName} 服务暂时不可用`,
  };

  return errorMessages[error] || `${providerName} ${action}失败: ${error}`;
}
