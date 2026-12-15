import { Button } from '@/components/ui/button';
import { authApi } from '@/lib/api';
import { toast } from 'sonner';
import { OAuthProviderIcon } from '@/components/auth/OAuthProviderIcon';

/**
 * 提取登录成功后的回跳路径（仅限站内相对路径）
 * 优先取登录页的 ?redirect= 参数，否则取当前页面路径（跳过 /auth/* 认证页）
 */
function getCurrentReturnUrl() {
  if (typeof window === 'undefined') return undefined;
  const { pathname, search } = window.location;
  const searchParams = new URLSearchParams(search);
  const redirectParam = searchParams.get('redirect');
  if (
    redirectParam &&
    redirectParam.startsWith('/') &&
    !redirectParam.startsWith('//') &&
    !/^\/auth(\/|\?|$)/i.test(redirectParam)
  ) {
    return redirectParam;
  }
  if (/^\/auth(\/|\?|$)/i.test(pathname)) {
    return undefined;
  }
  return `${pathname}${search}`;
}

export function OAuthButton({ provider, isLogin, isLoading, setIsLoading, setError }) {
  const handleOAuthLogin = async () => {
    try {
      setIsLoading(true);
      const returnUrl = getCurrentReturnUrl();
      // 完全元数据驱动：统一走 /oauth/:provider/connect，支持全部内置与自定义 OIDC/OAuth2
      const { authorizationUri } = await authApi.getOAuthConnectUrl(
        provider.provider,
        returnUrl
      );
      window.location.href = authorizationUri;
    } catch (err) {
      setError(err.message || `${provider.displayName} 登录失败`);
      toast.error(err.message || `${provider.displayName} 登录失败`);
      setIsLoading(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      className="w-full"
      onClick={handleOAuthLogin}
      disabled={isLoading}
    >
      <OAuthProviderIcon provider={provider.provider} iconUrl={provider.iconUrl} />
      使用 {provider.displayName} {isLogin ? '登录' : '注册'}
    </Button>
  );
}
