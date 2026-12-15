/**
 * OAuth 2.0 / OIDC 插件
 * 支持内置平台（GitHub、Google、Apple、微信）以及自定义 OIDC / OAuth 2.0 提供商；
 * 从数据库动态读取配置，自动透明解密静态加密的 clientSecret，并注入 fastify.cache 支撑 OIDC 元数据共享缓存。
 */
import fp from 'fastify-plugin';
import { eq } from 'drizzle-orm';
import db from '../../db/index.js';
import { oauthProviders } from '../../db/schema.js';
import {
  createOAuthProvider,
  CUSTOM_PROVIDER_TYPES,
  resolveDriverType,
  formatDriverMetadata,
} from './providers/index.js';
import {
  decryptSecret,
  isUsingFallbackEncryptionKey,
} from '../../utils/secretCrypto.js';
import { isProd } from '../../config/env.js';

async function oauthPlugin(fastify, opts) {
  fastify.log.info('[OAuth] 正在初始化插件');

  if (isProd && isUsingFallbackEncryptionKey()) {
    fastify.log.warn(
      '[OAuth] 未设置 ENCRYPTION_KEY 环境变量，当前使用 JWT_SECRET 派生加密密钥；建议在生产环境单独配置 ENCRYPTION_KEY'
    );
  }

  // 按驱动类型缓存已实例化的 provider（驱动实例无状态，外部缓存走 fastify.cache）
  const driverInstances = new Map();

  /**
   * 按驱动类型获取或创建 provider 实例（lazy + 缓存）
   * @param {string} typeOrName - 驱动类型（或内置 provider 名）
   */
  async function getProvider(typeOrName) {
    if (driverInstances.has(typeOrName)) {
      return driverInstances.get(typeOrName);
    }
    const instance = await createOAuthProvider(typeOrName);
    if (typeof instance.setCache === 'function') {
      instance.setCache(fastify.cache);
    }
    driverInstances.set(typeOrName, instance);
    return instance;
  }

  /**
   * 根据数据库中的提供商配置记录解析并返回对应驱动实例
   */
  async function getProviderForConfig(providerConfig) {
    const driverType = resolveDriverType(providerConfig);
    return getProvider(driverType);
  }

  /**
   * 获取指定驱动类型的自描述元数据
   */
  async function getDriverMetadata(typeOrConfig) {
    const driverType =
      typeof typeOrConfig === 'string'
        ? typeOrConfig
        : resolveDriverType(typeOrConfig);
    const instance = await getProvider(driverType);
    return formatDriverMetadata(instance);
  }

  /**
   * 获取所有允许管理员动态创建的自定义驱动元数据列表（OIDC / OAuth2）
   */
  async function getCustomDriverMetadataList() {
    const list = [];
    for (const type of CUSTOM_PROVIDER_TYPES) {
      const meta = await getDriverMetadata(type);
      list.push(meta);
    }
    return list;
  }

  /**
   * 获取提供商数据库配置（自动解密 clientSecret，仅供服务端内部使用）
   */
  async function getProviderConfig(providerName) {
    const [result] = await db
      .select()
      .from(oauthProviders)
      .where(eq(oauthProviders.provider, providerName))
      .limit(1);

    if (!result) {
      return null;
    }

    return {
      ...result,
      type: resolveDriverType(result),
      clientSecret: result.clientSecret
        ? decryptSecret(result.clientSecret)
        : result.clientSecret,
    };
  }

  /**
   * 清除驱动实例及关联的外部元数据缓存（如 OIDC Discovery / JWKS）
   */
  async function invalidateCache(typeOrName, { existingConfig, updatedConfig } = {}) {
    if (typeOrName) {
      try {
        const instance = driverInstances.get(typeOrName) || (await getProvider(typeOrName));
        if (typeof instance?.invalidateProviderCache === 'function') {
          if (existingConfig) await instance.invalidateProviderCache(existingConfig);
          if (updatedConfig) await instance.invalidateProviderCache(updatedConfig);
        }
      } catch {
        // 忽略清理异常
      }
      driverInstances.delete(typeOrName);
    } else {
      driverInstances.clear();
    }
  }

  const oauthService = {
    getProviderConfig,
    getProvider,
    getProviderForConfig,
    getDriverMetadata,
    getCustomDriverMetadataList,
    resolveDriverType,
    CUSTOM_PROVIDER_TYPES,
    invalidateCache,
  };

  fastify.decorate('oauth', oauthService);

  fastify.log.info('[OAuth] 插件初始化完成');
}

export default fp(oauthPlugin, {
  name: 'oauth',
  dependencies: ['redis'],
});
