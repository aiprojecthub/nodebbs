/**
 * 存储服务插件（通用底座基础设施）
 *
 * 职责：
 * - 提供统一的文件存储门面：fastify.storage（上传、流式上传、预签名直传、元信息查询、删除、鉴权下载流/预签名下载）
 * - 驱动与上传分类注册表（支持扩展与业务模块按需扩展，实现依赖反转）
 * - 敏感凭证透明解密（复用 utils/secretCrypto.js）、多实例缓存一致与连接池优雅释放（onClose）
 * - 注册用户硬删除前物理文件清理钩子（userLifecycle）及临时上传目录定时清理任务（cleanup）
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import fp from 'fastify-plugin';
import { eq } from 'drizzle-orm';
import { files } from '../../db/schema.js';
import { storageProviders } from './schema.js';
import {
  registerStorageProvider,
  createStorageProvider,
  getStorageProviderMetadata,
  getStorageProviderSecretFields,
  getSupportedProviders,
  listStorageProviderTypes,
} from './providers/index.js';
import { resolveLocalUploadsDir } from './providers/local.js';
import {
  parseRawConfig,
  decryptProviderConfig,
} from './utils/secretConfig.js';
import { StorageError, StorageErrorCode } from './errors.js';
import { isEncryptedSecret, isUsingFallbackEncryptionKey } from '../../utils/secretCrypto.js';
import {
  DEFAULT_IMAGE_EXTENSIONS,
  registerCategoryDefaultExtensions,
} from '../../constants/upload.js';
import { isProd } from '../../config/env.js';

const PROVIDER_CACHE_TTL_SECONDS = 30;
const ACTIVE_CACHE_KEY = 'storage:provider:active';
const TMP_FILE_MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 小时
const INSTANCE_DESTROY_GRACE_MS = 30 * 1000; // 旧连接宽限释放窗口，避免掐断在途流
const USER_DELETE_CONCURRENCY = 8;

const CORE_UPLOAD_CATEGORIES = [
  {
    name: 'assets',
    label: '资源',
    visibility: 'public',
    ipxEnabled: true,
    defaultExtensions: DEFAULT_IMAGE_EXTENSIONS,
    badgeColor: 'gray',
  },
  {
    name: 'avatars',
    label: '头像',
    visibility: 'public',
    ipxEnabled: true,
    defaultExtensions: DEFAULT_IMAGE_EXTENSIONS,
    badgeColor: 'blue',
  },
];

function providerRecordCacheKey(slug) {
  return `storage:provider:slug:${slug}`;
}

function buildConfigFingerprint(record) {
  return crypto
    .createHash('sha256')
    .update(`${record.type}|${record.config || ''}`)
    .digest('hex')
    .slice(0, 16);
}

async function storagePlugin(fastify, options) {
  fastify.log.info('[存储] 正在初始化存储服务插件');

  if (isProd && isUsingFallbackEncryptionKey()) {
    fastify.log.warn(
      '[存储] 未设置 ENCRYPTION_KEY 环境变量，当前使用 JWT_SECRET 派生密钥加密存储服务凭证；建议在生产环境单独配置 ENCRYPTION_KEY'
    );
  }

  /** @type {Map<string, { instance: import('./providers/base.js').BaseStorageProvider, fingerprint: string }>} */
  const providerInstances = new Map();

  /** @type {Map<string, Promise<import('./providers/base.js').BaseStorageProvider>>} */
  const providerInFlight = new Map();

  /** @type {Set<{ timer: NodeJS.Timeout, instance: import('./providers/base.js').BaseStorageProvider }>} */
  const pendingDestroys = new Set();

  /**
   * 宽限延迟销毁被替换的 provider 客户端，避免立即关闭连接池掐断在途大文件上传/下载流
   */
  function scheduleInstanceDestroy(instance) {
    if (!instance || typeof instance.destroy !== 'function') return;
    const entry = { timer: null, instance };
    entry.timer = setTimeout(() => {
      pendingDestroys.delete(entry);
      instance.destroy().catch(() => {});
    }, INSTANCE_DESTROY_GRACE_MS);
    entry.timer.unref?.();
    pendingDestroys.add(entry);
  }

  /** @type {Map<string, { name: string, label: string, visibility: 'public' | 'private', ipxEnabled: boolean, defaultExtensions: string[], badgeColor?: string }>} */
  const categoryRegistry = new Map();

  /**
   * 注册上传分类（供 core、扩展与业务模块调用）
   * @param {string} name
   * @param {object} [descriptor]
   */
  function registerCategory(name, descriptor = {}) {
    if (!name || typeof name !== 'string') return;
    const visibility = descriptor.visibility === 'private' ? 'private' : 'public';
    const defaultExtensions = Array.isArray(descriptor.defaultExtensions) && descriptor.defaultExtensions.length > 0
      ? descriptor.defaultExtensions
      : DEFAULT_IMAGE_EXTENSIONS;

    const entry = {
      name,
      label: descriptor.label || name,
      visibility,
      ipxEnabled: visibility === 'public' && descriptor.ipxEnabled !== false,
      defaultExtensions,
      badgeColor: descriptor.badgeColor || 'gray',
    };

    categoryRegistry.set(name, entry);
    registerCategoryDefaultExtensions(name, defaultExtensions);
  }

  // 注册底座内置分类 + 启动时由 server.js 汇总传入的扩展/模块分类
  for (const cat of CORE_UPLOAD_CATEGORIES) {
    registerCategory(cat.name, cat);
  }
  if (Array.isArray(options?.uploadCategories)) {
    for (const cat of options.uploadCategories) {
      registerCategory(cat.name, cat);
    }
  }

  /**
   * 获取已启用的存储提供商记录（走短 TTL 缓存以兼顾性能与多实例一致性）
   */
  async function getEnabledProviderRecord() {
    const loader = async () => {
      const [record] = await fastify.db
        .select()
        .from(storageProviders)
        .where(eq(storageProviders.isEnabled, true))
        .limit(1);
      return record || null;
    };

    if (fastify.cache) {
      return fastify.cache.remember(ACTIVE_CACHE_KEY, PROVIDER_CACHE_TTL_SECONDS, loader);
    }
    return loader();
  }

  /**
   * 获取指定 provider 的数据库记录
   */
  async function getProviderRecord(slug) {
    const loader = async () => {
      const [record] = await fastify.db
        .select()
        .from(storageProviders)
        .where(eq(storageProviders.slug, slug))
        .limit(1);
      return record || null;
    };

    if (fastify.cache) {
      return fastify.cache.remember(
        providerRecordCacheKey(slug),
        PROVIDER_CACHE_TTL_SECONDS,
        loader
      );
    }
    return loader();
  }

  /**
   * 解密并解析 provider 配置
   */
  function getDecryptedConfig(record) {
    if (!record) return {};
    const stored = parseRawConfig(record.config);
    const secretFields = getStorageProviderSecretFields(record.type);
    return decryptProviderConfig(stored, secretFields);
  }

  /**
   * 基于已加载的数据库记录获取或构建 provider 实例（按配置指纹命中缓存，合并并发初始化，旧实例宽限延迟释放）
   */
  async function getProviderFromRecord(record) {
    const slug = record.slug;
    const fingerprint = buildConfigFingerprint(record);
    const cached = providerInstances.get(slug);
    if (cached && cached.fingerprint === fingerprint) {
      return cached.instance;
    }

    const inFlightKey = `${slug}:${fingerprint}`;
    const existingPromise = providerInFlight.get(inFlightKey);
    if (existingPromise) {
      return existingPromise;
    }

    const buildPromise = (async () => {
      const config = getDecryptedConfig(record);
      const instance = await createStorageProvider(record.type, config);

      const prev = providerInstances.get(slug);
      if (prev && prev.fingerprint === fingerprint) {
        // 极端竞态下已有同指纹实例，释放新建的冗余实例
        instance.destroy?.().catch(() => {});
        return prev.instance;
      }

      if (prev?.instance) {
        scheduleInstanceDestroy(prev.instance);
      }

      providerInstances.set(slug, { instance, fingerprint });
      return instance;
    })();

    providerInFlight.set(inFlightKey, buildPromise);
    try {
      return await buildPromise;
    } finally {
      if (providerInFlight.get(inFlightKey) === buildPromise) {
        providerInFlight.delete(inFlightKey);
      }
    }
  }

  /**
   * 获取或创建 provider 实例（按配置指纹命中缓存，配置变化自动重建并宽限释放旧连接）
   */
  async function getProvider(slug) {
    const record = await getProviderRecord(slug);
    if (!record) {
      throw new StorageError(
        StorageErrorCode.PROVIDER_NOT_CONFIGURED,
        `存储服务商 ${slug} 未配置`
      );
    }
    return getProviderFromRecord(record);
  }

  /**
   * 获取当前活跃的 provider（已启用的，或回退到 local；复用同一份记录避免双键分裂与重复解密）
   */
  async function getActiveProvider() {
    const record = await getEnabledProviderRecord();
    if (record) {
      const provider = await getProviderFromRecord(record);
      return { provider, name: record.slug, config: provider.config || {} };
    }
    const provider = await getProvider('local');
    return { provider, name: 'local', config: provider.config || {} };
  }

  /**
   * 仅销毁本进程缓存的 provider 客户端连接（用于进程优雅退出 onClose，不触碰共享 Redis 缓存）
   */
  async function destroyLocalInstances() {
    for (const entry of pendingDestroys) {
      clearTimeout(entry.timer);
      await entry.instance.destroy?.().catch(() => {});
    }
    pendingDestroys.clear();

    for (const cached of providerInstances.values()) {
      await cached?.instance?.destroy?.().catch(() => {});
    }
    providerInstances.clear();
  }

  /**
   * 清除 provider 缓存并宽限释放底层客户端连接（支持传入单个或多个 slug，确保多实例 Redis 键精准失效）
   * @param {string|string[]} [slugs]
   * @param {{ clearAllLocal?: boolean }} [opts]
   */
  async function invalidateCache(slugs, opts = {}) {
    const redisKeys = new Set([ACTIVE_CACHE_KEY]);
    const targetList = Array.isArray(slugs)
      ? slugs.filter(Boolean)
      : slugs
        ? [slugs]
        : [];

    for (const slug of targetList) {
      redisKeys.add(providerRecordCacheKey(slug));
      const cached = providerInstances.get(slug);
      providerInstances.delete(slug);
      if (cached?.instance) {
        scheduleInstanceDestroy(cached.instance);
      }
    }

    if (targetList.length === 0 || opts.clearAllLocal) {
      for (const [key, cached] of providerInstances.entries()) {
        redisKeys.add(providerRecordCacheKey(key));
        if (cached?.instance) {
          scheduleInstanceDestroy(cached.instance);
        }
      }
      providerInstances.clear();
    }

    if (fastify.cache) {
      await fastify.cache.invalidate(Array.from(redisKeys));
    }
  }

  const storageService = {
    /**
     * 上传文件到当前活跃的存储服务商
     * @param {Buffer|import('stream').Readable} fileData
     * @param {string} relativeKey - 逻辑存储路径（如 'topics/uuid.jpg'）
     * @param {object} [options] - { mimetype, size, providerSlug? }
     * @returns {Promise<{ url: string, key: string, provider: string }>}
     */
    async upload(fileData, relativeKey, options = {}) {
      let provider;
      let name;
      if (options.providerSlug) {
        provider = await getProvider(options.providerSlug);
        name = options.providerSlug;
      } else {
        ({ provider, name } = await getActiveProvider());
      }
      const objectKey = provider.buildObjectKey(relativeKey);
      const result = await provider.upload(fileData, objectKey, options);
      return { ...result, key: objectKey, provider: name };
    },

    /**
     * 从本地临时文件上传（本地存储直接 rename，S3 流式分片上传）
     * @param {string} tmpPath - 临时文件路径
     * @param {string} relativeKey - 逻辑存储路径（如 'topics/uuid.jpg'）
     * @param {object} [options] - { mimetype, size, providerSlug? }
     * @returns {Promise<{ url: string, key: string, provider: string }>}
     */
    async uploadFromFile(tmpPath, relativeKey, options = {}) {
      let provider;
      let name;
      if (options.providerSlug) {
        provider = await getProvider(options.providerSlug);
        name = options.providerSlug;
      } else {
        ({ provider, name } = await getActiveProvider());
      }
      const objectKey = provider.buildObjectKey(relativeKey);
      const result = await provider.uploadFromFile(tmpPath, objectKey, options);
      return { ...result, key: objectKey, provider: name };
    },

    /**
     * 删除文件
     * @param {string} key - 完整 storageKey
     * @param {string} [slug] - 指定 provider（用于删除历史文件）
     */
    async delete(key, slug) {
      if (slug) {
        const provider = await getProvider(slug);
        return provider.delete(key);
      }
      const { provider } = await getActiveProvider();
      return provider.delete(key);
    },

    /**
     * 异步获取文件 URL
     * @param {string} key - 完整 storageKey
     * @param {string} [slug]
     */
    async getUrlAsync(key, slug) {
      if (slug) {
        const provider = await getProvider(slug);
        return provider.getUrl(key);
      }
      const { provider } = await getActiveProvider();
      return provider.getUrl(key);
    },

    /**
     * 读取对象元信息（不下载文件内容）
     * @param {string} key - 完整 storageKey
     * @param {string} [slug]
     * @returns {Promise<{ exists: boolean, size?: number | null, mimetype?: string | null, etag?: string | null }>}
     */
    async headObject(key, slug) {
      if (slug) {
        const provider = await getProvider(slug);
        return provider.headObject(key);
      }
      const { provider } = await getActiveProvider();
      return provider.headObject(key);
    },

    /**
     * 检查文件是否存在
     * @param {string} key - 完整 storageKey
     * @param {string} [slug]
     */
    async exists(key, slug) {
      const head = await this.headObject(key, slug);
      return head.exists === true;
    },

    /**
     * 获取 provider 实例
     */
    getProvider,

    /**
     * 测试指定 provider 的连接（使用最新数据库配置创建临时实例，测完即销毁）
     */
    async testConnection(slug) {
      const [record] = await fastify.db
        .select()
        .from(storageProviders)
        .where(eq(storageProviders.slug, slug))
        .limit(1);

      if (!record) {
        return { success: false, message: `存储服务商 ${slug} 未配置` };
      }

      let config;
      try {
        config = getDecryptedConfig(record);
      } catch (err) {
        fastify.log.warn(err, `[存储] ${slug} 密钥解密失败`);
        return {
          success: false,
          message: '已有密钥解密失败（可能因 ENCRYPTION_KEY 已变更），请重新填写敏感密钥并保存后再测试',
        };
      }

      const instance = await createStorageProvider(record.type, config);
      try {
        instance.validateConfig(config);
        return await instance.testConnection();
      } catch (error) {
        return { success: false, message: error.message || '连接测试失败' };
      } finally {
        await instance.destroy?.().catch(() => {});
      }
    },

    /**
     * 获取预签名上传 URL（客户端直传）
     * 内部检查 usePresignedUpload 配置，关闭时返回 { supported: false }
     * @param {string} relativeKey - 逻辑存储路径（如 'topics/uuid.jpg'）
     * @param {object} [options] - { mimetype, size, expires }
     */
    async presign(relativeKey, options = {}) {
      const { provider, name, config } = await getActiveProvider();
      if (config.usePresignedUpload === false) {
        return { supported: false };
      }
      const objectKey = provider.buildObjectKey(relativeKey);
      const result = await provider.getPresignedUrl(objectKey, options);
      return result.supported
        ? { ...result, key: objectKey, provider: name }
        : { supported: false };
    },

    /**
     * 获取当前活跃 provider 的名称和非敏感配置（自动剔除敏感字段）
     * @returns {Promise<{ name: string, config: object }>}
     */
    async getActiveProviderInfo() {
      const record = await getEnabledProviderRecord();
      const name = record ? record.slug : 'local';
      const rawConfig = record ? parseRawConfig(record.config) : {};
      const secretFields = new Set(
        record ? getStorageProviderSecretFields(record.type) : []
      );
      const safeConfig = {};
      for (const [key, val] of Object.entries(rawConfig)) {
        if (secretFields.has(key)) continue;
        if (typeof val === 'string' && isEncryptedSecret(val)) continue;
        safeConfig[key] = val;
      }
      return { name, config: safeConfig };
    },

    /**
     * 获取文件可读流（服务端鉴权后转发，如受保护的私有文件）
     * @param {string} key - 完整 storageKey
     * @param {string} [slug]
     */
    async getDownloadStream(key, slug) {
      if (slug) {
        const provider = await getProvider(slug);
        return provider.getDownloadStream(key);
      }
      const { provider } = await getActiveProvider();
      return provider.getDownloadStream(key);
    },

    /**
     * 获取预签名下载 URL；不支持时返回 { supported: false }
     * @param {string} key - 完整 storageKey
     * @param {string} [slug]
     * @param {object} [options] - { expiresIn, filename, mimetype }
     */
    async getSignedDownloadUrl(key, slug, options = {}) {
      if (slug) {
        const provider = await getProvider(slug);
        return provider.getSignedDownloadUrl(key, options);
      }
      const { provider } = await getActiveProvider();
      return provider.getSignedDownloadUrl(key, options);
    },

    /**
     * 注册自定义存储驱动（供扩展或业务模块调用）
     */
    registerProvider(type, ProviderClass) {
      registerStorageProvider(type, ProviderClass);
      fastify.log.debug(`[存储] 已注册存储驱动: ${type}`);
    },

    getProviderMetadata: getStorageProviderMetadata,
    getProviderSecretFields: getStorageProviderSecretFields,
    getSupportedProviders,
    listProviderTypes: listStorageProviderTypes,

    // ============ 上传分类注册表 ============
    registerCategory,
    hasCategory(name) {
      return categoryRegistry.has(name);
    },
    getCategory(name) {
      if (!name || typeof name !== 'string') return null;
      return categoryRegistry.get(name) || categoryRegistry.get(name.toLowerCase()) || null;
    },
    listCategories() {
      return Array.from(categoryRegistry.values());
    },
    isPrivateCategory(name) {
      if (!name || typeof name !== 'string') return false;
      const cat = categoryRegistry.get(name) || categoryRegistry.get(name.toLowerCase());
      return cat ? cat.visibility === 'private' : false;
    },

    invalidateCache,
  };

  fastify.decorate('storage', storageService);

  // 优雅退出：仅释放本进程缓存的存储客户端连接池，绝不误删其他健康实例共享的 Redis 缓存
  fastify.addHook('onClose', async () => {
    await destroyLocalInstances();
  });

  // 用户硬删除两阶段清理：
  // 1. beforeDelete 仅采集待删文件快照（此时删库尚未提交，若后续钩子或删库失败不会误删物理对象）
  // 2. afterDelete 在数据库用户删除成功后以有界并发清理物理存储对象，防止留下孤儿文件或串行超时
  if (fastify.userLifecycle) {
    fastify.userLifecycle.registerBeforeDelete('storage-files', async (userId, context = {}) => {
      const userFiles = await fastify.db
        .select({
          id: files.id,
          storageKey: files.storageKey,
          category: files.category,
          filename: files.filename,
          provider: files.provider,
        })
        .from(files)
        .where(eq(files.userId, userId));

      context.storageFiles = userFiles;
    });

    if (typeof fastify.userLifecycle.registerAfterDelete === 'function') {
      fastify.userLifecycle.registerAfterDelete('storage-files', async (userId, context = {}) => {
        const userFiles = Array.isArray(context?.storageFiles) ? context.storageFiles : [];
        if (userFiles.length === 0) return;

        let cursor = 0;
        const workerCount = Math.min(USER_DELETE_CONCURRENCY, userFiles.length);
        const workers = Array.from({ length: workerCount }, async () => {
          while (cursor < userFiles.length) {
            const file = userFiles[cursor++];
            const key = file.storageKey || `${file.category}/${file.filename}`;
            const providerSlug = file.provider || 'local';
            try {
              await storageService.delete(key, providerSlug);
            } catch (err) {
              fastify.log.warn(
                { err, fileId: file.id, provider: providerSlug },
                `[存储] 用户 ${userId} 删除后清理物理文件失败，继续处理其余文件`
              );
            }
          }
        });
        await Promise.all(workers);
      });
    }
  }

  // 定时清理 uploads/.tmp 下残留的过期临时上传文件（异常断连或进程重启残留）
  if (fastify.cleanup) {
    fastify.cleanup.registerTask('expired-upload-tmp', async () => {
      const tmpDir = path.join(resolveLocalUploadsDir(), '.tmp');
      let entries;
      try {
        entries = await fs.promises.readdir(tmpDir, { withFileTypes: true });
      } catch (error) {
        if (error.code === 'ENOENT') return 0;
        throw error;
      }

      const now = Date.now();
      let cleaned = 0;
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const fullPath = path.join(tmpDir, entry.name);
        try {
          const stat = await fs.promises.stat(fullPath);
          if (now - stat.mtimeMs > TMP_FILE_MAX_AGE_MS) {
            await fs.promises.unlink(fullPath);
            cleaned++;
          }
        } catch {
          // 忽略并发已被移除的文件
        }
      }
      return cleaned;
    });
  }
}

export default fp(storagePlugin, {
  name: 'storage',
  dependencies: ['db', 'redis', 'registries', 'cleanup'],
});
