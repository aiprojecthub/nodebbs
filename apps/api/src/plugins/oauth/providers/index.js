/**
 * OAuth 提供商驱动工厂与元数据注册表
 * 按驱动类型（type）懒加载对应的 provider 实现，支持内置平台与自定义 OIDC / OAuth 2.0。
 */
import { OAuthError, OAuthErrorCode } from '../errors.js';
import { DEFAULT_PROVIDER_METADATA } from './base.js';

/**
 * 驱动工厂映射表
 * key: 驱动类型（对应 oauth_providers.type）
 */
const providerFactories = {
  github: async () => {
    const { GitHubProvider } = await import('./github.js');
    return new GitHubProvider();
  },
  google: async () => {
    const { GoogleProvider } = await import('./google.js');
    return new GoogleProvider();
  },
  apple: async () => {
    const { AppleProvider } = await import('./apple.js');
    return new AppleProvider();
  },
  wechat_open: async () => {
    const { WechatOpenProvider } = await import('./wechat.js');
    return new WechatOpenProvider();
  },
  wechat_mp: async () => {
    const { WechatMpProvider } = await import('./wechat.js');
    return new WechatMpProvider();
  },
  wechat_miniprogram: async () => {
    const { WechatMiniprogramProvider } = await import('./wechat.js');
    return new WechatMiniprogramProvider();
  },
  oidc: async () => {
    const { GenericOIDCProvider } = await import('./oidc.js');
    return new GenericOIDCProvider();
  },
  oauth2: async () => {
    const { GenericOAuth2Provider } = await import('./oauth2.js');
    return new GenericOAuth2Provider();
  },
};

/**
 * 允许管理员动态创建的自定义驱动类型
 */
export const CUSTOM_PROVIDER_TYPES = ['oidc', 'oauth2'];

/**
 * 从数据库配置解析对应的驱动类型
 * 兼容升级过渡期：若存量行尚未回填 type（仍为 'custom' 或空），则回退使用 provider slug。
 */
export function resolveDriverType(providerConfig) {
  if (!providerConfig) return null;
  if (
    providerConfig.type &&
    providerConfig.type !== 'custom' &&
    providerFactories[providerConfig.type]
  ) {
    return providerConfig.type;
  }
  if (providerConfig.provider && providerFactories[providerConfig.provider]) {
    return providerConfig.provider;
  }
  return providerConfig.type || providerConfig.provider || null;
}

/**
 * 根据驱动类型创建对应的 OAuth 提供商实例
 * @param {string} type - 驱动类型（如 'github' / 'oidc' / 'oauth2'）
 * @returns {Promise<BaseOAuthProvider>}
 */
export async function createOAuthProvider(type) {
  const factory = providerFactories[type];
  if (!factory) {
    throw new OAuthError(
      OAuthErrorCode.UNSUPPORTED_PROVIDER,
      `不支持的 OAuth 驱动类型: ${type}`,
      400
    );
  }
  return factory();
}

/**
 * 获取所有支持的驱动类型名称列表
 */
export function getSupportedProviders() {
  return Object.keys(providerFactories);
}

/**
 * 归一化返回驱动元数据
 */
export function formatDriverMetadata(providerInstance) {
  return {
    ...DEFAULT_PROVIDER_METADATA,
    ...(providerInstance?.metadata || {}),
  };
}
