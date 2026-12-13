import db from '../../../db/index.js';
import { paymentProviders } from '../schema.js';
import { asc, eq } from 'drizzle-orm';
import { decryptSecret, encryptSecret, maskIdentifier } from '../crypto.js';
import { createPaymentProvider } from '../providers/index.js';
import { safeJsonParse } from '../utils.js';
import {
  PAYMENT_PROVIDERS,
  PROVIDER_DEFAULT_SCENES,
  VALID_PAYMENT_PROVIDERS,
} from '../constants.js';

const PUBLIC_PROVIDERS_CACHE_KEY = 'payment:public_providers';
const PUBLIC_PROVIDERS_CACHE_TTL = 300;
const SECRET_FIELDS = new Set(['privateKey', 'alipayPublicKey', 'apiV3Key', 'wechatPublicKey']);

/**
 * 支付渠道配置服务（带内存适配器缓存 + 敏感字段 AES-256-GCM 加密）
 */
export class PaymentProviderService {
  constructor(fastify) {
    this.fastify = fastify;
    this.adapterCache = new Map();
  }

  invalidateCache(provider) {
    if (provider) {
      this.adapterCache.delete(provider);
    } else {
      this.adapterCache.clear();
    }
  }

  async getProviderRecord(provider) {
    const [record] = await db
      .select()
      .from(paymentProviders)
      .where(eq(paymentProviders.provider, provider))
      .limit(1);
    return record || null;
  }

  decryptProviderConfig(record) {
    if (!record?.configEncrypted) return {};
    try {
      const json = decryptSecret(record.configEncrypted);
      return safeJsonParse(json, {});
    } catch (error) {
      this.fastify?.log?.error(error, `[支付] 解密渠道 ${record.provider} 配置失败`);
      return {};
    }
  }

  /**
   * 面向用户的已启用渠道列表（仅返回公开展示字段，且至少配置了 1 个可用支付场景）
   */
  async listPublicProviders() {
    const compute = async () => {
      const rows = await db
        .select()
        .from(paymentProviders)
        .where(eq(paymentProviders.isEnabled, true))
        .orderBy(asc(paymentProviders.displayOrder), asc(paymentProviders.id));

      return rows
        .map((row) => ({
          provider: row.provider,
          displayName: row.displayName,
          isSandbox: row.isSandbox,
          supportedScenes: safeJsonParse(
            row.supportedScenes,
            PROVIDER_DEFAULT_SCENES[row.provider] || [],
          ),
          displayOrder: row.displayOrder,
        }))
        .filter((item) => Array.isArray(item.supportedScenes) && item.supportedScenes.length > 0);
    };

    if (this.fastify?.cache?.remember) {
      return await this.fastify.cache.remember(
        PUBLIC_PROVIDERS_CACHE_KEY,
        PUBLIC_PROVIDERS_CACHE_TTL,
        compute,
      );
    }
    return await compute();
  }

  /**
   * 面向管理员的渠道列表（敏感私钥永不回传明文，仅返回配置状态与脱敏标识）
   */
  async listAdminProviders() {
    const rows = await db
      .select()
      .from(paymentProviders)
      .orderBy(asc(paymentProviders.displayOrder), asc(paymentProviders.id));

    return rows.map((row) => {
      const cfg = this.decryptProviderConfig(row);
      const pub = safeJsonParse(row.publicConfig, {});
      return {
        id: row.id,
        provider: row.provider,
        displayName: row.displayName,
        isEnabled: row.isEnabled,
        isSandbox: row.isSandbox,
        supportedScenes: safeJsonParse(row.supportedScenes, PROVIDER_DEFAULT_SCENES[row.provider] || []),
        displayOrder: row.displayOrder,
        publicConfig: pub,
        configSummary: {
          appId: cfg.appId || '',
          appIdMasked: maskIdentifier(cfg.appId),
          mchId: cfg.mchId || '',
          mchSerialNo: cfg.mchSerialNo || '',
          publicKeyId: cfg.publicKeyId || '',
          hasPrivateKey: !!cfg.privateKey,
          hasAlipayPublicKey: !!cfg.alipayPublicKey,
          hasApiV3Key: !!cfg.apiV3Key,
          hasWechatPublicKey: !!cfg.wechatPublicKey,
        },
        updatedAt: row.updatedAt,
      };
    });
  }

  /**
   * 更新支付渠道配置（敏感字段留空时保留已有密钥，不覆盖清空）
   */
  async updateProvider(provider, data) {
    if (!VALID_PAYMENT_PROVIDERS.includes(provider)) {
      throw Object.assign(new Error(`不支持的支付渠道: ${provider}`), { statusCode: 400 });
    }

    const existing = await this.getProviderRecord(provider);
    const prevConfig = existing ? this.decryptProviderConfig(existing) : {};
    const prevPub = existing ? safeJsonParse(existing.publicConfig, {}) : {};

    const incomingConfig = data.config && typeof data.config === 'object' ? data.config : {};
    const mergedConfig = { ...prevConfig };

    for (const [key, val] of Object.entries(incomingConfig)) {
      if (SECRET_FIELDS.has(key)) {
        // 敏感字段仅在明确传入非空字符串时更新
        if (typeof val === 'string' && val.trim() !== '') {
          mergedConfig[key] = val.trim();
        }
      } else if (val !== undefined) {
        mergedConfig[key] = typeof val === 'string' ? val.trim() : val;
      }
    }

    const mergedPub = {
      ...prevPub,
      ...(data.publicConfig && typeof data.publicConfig === 'object' ? data.publicConfig : {}),
    };

    const supportedScenes = Array.isArray(data.supportedScenes)
      ? data.supportedScenes
      : safeJsonParse(existing?.supportedScenes, PROVIDER_DEFAULT_SCENES[provider] || []);

    const displayName =
      data.displayName ||
      existing?.displayName ||
      (provider === PAYMENT_PROVIDERS.ALIPAY ? '支付宝' : '微信支付');

    const encrypted = Object.keys(mergedConfig).length > 0
      ? encryptSecret(JSON.stringify(mergedConfig))
      : existing?.configEncrypted || null;

    if (existing) {
      await db
        .update(paymentProviders)
        .set({
          displayName,
          isEnabled: data.isEnabled !== undefined ? Boolean(data.isEnabled) : existing.isEnabled,
          isSandbox: data.isSandbox !== undefined ? Boolean(data.isSandbox) : existing.isSandbox,
          supportedScenes: JSON.stringify(supportedScenes),
          configEncrypted: encrypted,
          publicConfig: JSON.stringify(mergedPub),
          displayOrder: data.displayOrder !== undefined ? Number(data.displayOrder) : existing.displayOrder,
        })
        .where(eq(paymentProviders.id, existing.id));
    } else {
      await db.insert(paymentProviders).values({
        provider,
        displayName,
        isEnabled: Boolean(data.isEnabled),
        isSandbox: Boolean(data.isSandbox),
        supportedScenes: JSON.stringify(supportedScenes),
        configEncrypted: encrypted,
        publicConfig: JSON.stringify(mergedPub),
        displayOrder: data.displayOrder !== undefined ? Number(data.displayOrder) : 0,
      });
    }

    this.invalidateCache(provider);
    if (this.fastify?.cache?.invalidate) {
      await this.fastify.cache.invalidate(PUBLIC_PROVIDERS_CACHE_KEY);
    }
    const updatedList = await this.listAdminProviders();
    return updatedList.find((p) => p.provider === provider) || null;
  }

  /**
   * 获取指定渠道的已实例化适配器
   */
  async getAdapter(provider, { requireEnabled = true } = {}) {
    const record = await this.getProviderRecord(provider);
    if (!record) {
      throw Object.assign(new Error(`支付渠道 '${provider}' 不存在`), { statusCode: 404 });
    }
    if (requireEnabled && !record.isEnabled) {
      throw Object.assign(new Error(`支付渠道 '${record.displayName}' 未启用`), { statusCode: 403 });
    }

    const cacheKey = `${provider}:${record.updatedAt?.getTime?.() || 0}`;
    if (this.adapterCache.has(cacheKey)) {
      return { adapter: this.adapterCache.get(cacheKey), record };
    }

    const config = this.decryptProviderConfig(record);
    const adapter = createPaymentProvider(provider, config, { isSandbox: record.isSandbox });
    this.adapterCache.set(cacheKey, adapter);
    return { adapter, record };
  }

  /**
   * 计算渠道异步通知 Webhook URL
   */
  resolveNotifyUrl(provider, record, request = null) {
    const pub = safeJsonParse(record?.publicConfig, {});
    const configuredBase = pub.notifyBaseUrl || process.env.PAYMENT_NOTIFY_BASE_URL || process.env.API_URL || '';
    if (configuredBase) {
      return `${configuredBase.replace(/\/+$/, '')}/api/payment/webhooks/${provider}`;
    }
    if (request) {
      const proto = request.headers['x-forwarded-proto'] || request.protocol || 'https';
      const host = request.headers['x-forwarded-host'] || request.headers.host;
      if (host) {
        return `${proto}://${host}/api/payment/webhooks/${provider}`;
      }
    }
    return `https://localhost/api/payment/webhooks/${provider}`;
  }
}
