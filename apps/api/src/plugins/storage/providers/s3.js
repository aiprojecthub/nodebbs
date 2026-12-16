/**
 * S3 兼容存储提供商
 * 支持 AWS S3、Cloudflare R2、阿里云 OSS、腾讯云 COS、MinIO 等
 * SDK: @aws-sdk/client-s3, @aws-sdk/lib-storage, @aws-sdk/s3-request-presigner（动态导入）
 */
import fs from 'fs';
import { BaseStorageProvider } from './base.js';
import { StorageError, StorageErrorCode } from '../errors.js';
import { isValidExternalHttpUrl } from '../../../utils/urlValidation.js';

const SAFE_KEY_PREFIX_RE = /^[a-zA-Z0-9/_-]+$/;

/**
 * 归一化对象路径前缀（去除首尾斜杠与重复斜杠）
 * @param {string} raw
 * @returns {string}
 */
function normalizeKeyPrefix(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '');
}

export class S3Provider extends BaseStorageProvider {
  static metadata = {
    type: 's3',
    defaultDisplayName: 'S3 兼容存储',
    description: '支持 AWS S3、Cloudflare R2、阿里云 OSS、腾讯云 COS、MinIO 等 S3 兼容对象存储',
    canCreateMultiple: true,
    canDelete: true,
    supportsTest: true,
    supportsPresign: true,
    supportsSignedDownload: true,
    summaryFields: [
      { key: 'bucket', label: 'Bucket' },
      { key: 'region', label: 'Region' },
      { key: 'endpoint', label: 'Endpoint' },
      { key: 'customDomain', label: 'CDN' },
      { key: 'keyPrefix', label: '前缀' },
    ],
    configFields: [
      {
        key: 'accessKeyId',
        label: 'Access Key ID',
        type: 'text',
        required: true,
        placeholder: 'Access Key ID',
      },
      {
        key: 'secretAccessKey',
        label: 'Secret Access Key',
        type: 'password',
        required: true,
        secret: true,
        placeholder: 'Secret Access Key',
      },
      {
        key: 'bucket',
        label: 'Bucket',
        type: 'text',
        required: true,
        halfWidth: true,
        placeholder: 'your-bucket',
      },
      {
        key: 'region',
        label: 'Region',
        type: 'text',
        required: false,
        halfWidth: true,
        defaultValue: 'us-east-1',
        placeholder: 'us-east-1 / auto',
      },
      {
        key: 'endpoint',
        label: 'Endpoint',
        type: 'text',
        required: false,
        placeholder: 'https://oss-cn-hangzhou.aliyuncs.com',
        description:
          'AWS S3 可留空；Cloudflare R2 填 https://<account_id>.r2.cloudflarestorage.com；阿里云 OSS 填 https://oss-cn-hangzhou.aliyuncs.com；腾讯云 COS 填 https://cos.ap-guangzhou.myqcloud.com',
      },
      {
        key: 'forcePathStyle',
        label: 'Path Style 访问',
        type: 'boolean',
        defaultValue: false,
        description: 'MinIO 等自托管对象存储通常需要开启',
      },
      {
        key: 'customDomain',
        label: '自定义域名（CDN）',
        type: 'text',
        required: false,
        placeholder: 'https://cdn.example.com',
        description: '配置后公开文件访问 URL 将使用此域名',
      },
      {
        key: 'keyPrefix',
        label: '对象路径前缀',
        type: 'text',
        required: false,
        placeholder: '如 nodebbs（可选）',
        description: '可选，上传对象时统一附加的桶内子目录前缀，便于多环境共用同一 Bucket',
      },
      {
        key: 'usePresignedUpload',
        label: '客户端直传（Presigned URL）',
        type: 'boolean',
        defaultValue: true,
        description: '开启后文件由客户端直传对象存储，不经过服务端中转，带宽和内存开销更低（需在存储桶配置 CORS）',
      },
    ],
    presets: [
      {
        id: 'cloudflare-r2',
        label: 'Cloudflare R2',
        suggestedSlug: 'cloudflare-r2',
        displayName: 'Cloudflare R2',
        defaults: { region: 'auto', forcePathStyle: false, usePresignedUpload: true },
      },
      {
        id: 'aliyun-oss',
        label: '阿里云 OSS',
        suggestedSlug: 'aliyun-oss',
        displayName: '阿里云 OSS',
        defaults: { region: 'oss-cn-hangzhou', forcePathStyle: false, usePresignedUpload: true },
      },
      {
        id: 'tencent-cos',
        label: '腾讯云 COS',
        suggestedSlug: 'tencent-cos',
        displayName: '腾讯云 COS',
        defaults: { region: 'ap-guangzhou', forcePathStyle: false, usePresignedUpload: true },
      },
      {
        id: 'minio',
        label: 'MinIO / 自托管 S3',
        suggestedSlug: 'minio',
        displayName: 'MinIO',
        defaults: { region: 'us-east-1', forcePathStyle: true, usePresignedUpload: true },
      },
      {
        id: 'aws-s3',
        label: 'AWS S3',
        suggestedSlug: 'aws-s3',
        displayName: 'AWS S3',
        defaults: { region: 'us-east-1', forcePathStyle: false, usePresignedUpload: true },
      },
    ],
  };

  constructor(config = {}) {
    const normalized = { ...(config || {}) };
    for (const key of ['accessKeyId', 'secretAccessKey', 'bucket', 'region', 'endpoint', 'customDomain', 'keyPrefix']) {
      if (typeof normalized[key] === 'string') {
        normalized[key] = normalized[key].trim();
      }
    }
    super(normalized);
    this.client = null;
    this._clientPromise = null;
  }

  buildObjectKey(relativeKey) {
    const cleanRel = String(relativeKey || '').replace(/^\/+/, '');
    const prefix = normalizeKeyPrefix(this.config.keyPrefix);
    if (!prefix) return cleanRel;
    return `${prefix}/${cleanRel}`;
  }

  validateDraftConfig(config = {}) {
    if (config.bucket && String(config.bucket).trim() !== '') {
      const bucket = String(config.bucket).trim();
      if (/[\s/?#\\]/.test(bucket)) {
        throw new StorageError(
          StorageErrorCode.INVALID_CONFIG,
          'Bucket 名称不能包含空白字符或斜杠等非法字符'
        );
      }
    }

    if (config.endpoint && String(config.endpoint).trim() !== '') {
      if (!isValidExternalHttpUrl(String(config.endpoint))) {
        throw new StorageError(
          StorageErrorCode.INVALID_CONFIG,
          'Endpoint 必须为有效的外部 HTTP(S) 地址（生产环境禁止指向本机或内网地址）'
        );
      }
    }

    if (config.customDomain && String(config.customDomain).trim() !== '') {
      if (!isValidExternalHttpUrl(String(config.customDomain))) {
        throw new StorageError(
          StorageErrorCode.INVALID_CONFIG,
          '自定义域名必须为有效的外部 HTTP(S) 地址'
        );
      }
    }

    if (config.keyPrefix && String(config.keyPrefix).trim() !== '') {
      const normalized = normalizeKeyPrefix(String(config.keyPrefix));
      if (
        !normalized ||
        normalized.includes('..') ||
        !SAFE_KEY_PREFIX_RE.test(normalized)
      ) {
        throw new StorageError(
          StorageErrorCode.INVALID_CONFIG,
          '对象路径前缀仅允许字母、数字、斜杠、下划线和连字符，且不能包含 ..'
        );
      }
    }
  }

  async _getClient() {
    if (this.client) return this.client;
    if (this._clientPromise) return this._clientPromise;

    this._clientPromise = (async () => {
      let S3Client;
      try {
        ({ S3Client } = await import('@aws-sdk/client-s3'));
      } catch {
        throw new StorageError(
          StorageErrorCode.PROVIDER_NOT_CONFIGURED,
          '请先安装 @aws-sdk/client-s3: pnpm --filter api add @aws-sdk/client-s3 @aws-sdk/lib-storage'
        );
      }

      const clientConfig = {
        region: this.config.region || 'us-east-1',
        credentials: {
          accessKeyId: this.config.accessKeyId,
          secretAccessKey: this.config.secretAccessKey,
        },
        // 兼容 Cloudflare R2 / 阿里云 OSS / MinIO 等 S3 兼容存储：
        // 避免 AWS SDK v3 默认在预签名 PUT URL 中注入空体 CRC32 校验参数导致浏览器直传失败
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
      };

      if (this.config.endpoint) {
        clientConfig.endpoint = this.config.endpoint;
      }

      if (this.config.forcePathStyle) {
        clientConfig.forcePathStyle = true;
      }

      const client = new S3Client(clientConfig);
      this.client = client;
      return client;
    })();

    try {
      return await this._clientPromise;
    } finally {
      this._clientPromise = null;
    }
  }

  async upload(fileData, key, options = {}) {
    const client = await this._getClient();

    try {
      const { Upload } = await import('@aws-sdk/lib-storage');

      const upload = new Upload({
        client,
        params: {
          Bucket: this.config.bucket,
          Key: key,
          Body: fileData,
          ContentType: options.mimetype,
        },
      });

      await upload.done();

      return {
        url: this.getUrl(key),
        key,
      };
    } catch (error) {
      throw new StorageError(
        StorageErrorCode.UPLOAD_FAILED,
        `S3 上传失败: ${error.message}`
      );
    }
  }

  /**
   * 流式分片上传本地临时文件，避免大文件整份读入内存导致 OOM
   */
  async uploadFromFile(tmpPath, key, options = {}) {
    // 先确保客户端、SDK 模块就绪且文件可读，避免 createReadStream 在 await 期间抛未捕获 error 导致进程崩溃
    await this._getClient();
    await import('@aws-sdk/lib-storage');
    await fs.promises.access(tmpPath, fs.constants.R_OK);
    const readStream = fs.createReadStream(tmpPath);
    try {
      return await this.upload(readStream, key, options);
    } finally {
      readStream.destroy();
    }
  }

  async delete(key) {
    const client = await this._getClient();

    try {
      const { DeleteObjectCommand } = await import('@aws-sdk/client-s3');
      await client.send(new DeleteObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
      }));
    } catch (error) {
      throw new StorageError(
        StorageErrorCode.DELETE_FAILED,
        `S3 删除失败: ${error.message}`
      );
    }
  }

  async headObject(key) {
    const client = await this._getClient();

    try {
      const { HeadObjectCommand } = await import('@aws-sdk/client-s3');
      const res = await client.send(new HeadObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
      }));
      return {
        exists: true,
        size: typeof res.ContentLength === 'number' ? res.ContentLength : null,
        mimetype: res.ContentType || null,
        etag: res.ETag || null,
      };
    } catch (error) {
      if (error.name === 'NotFound' || error.$metadata?.httpStatusCode === 404) {
        return { exists: false };
      }
      throw error;
    }
  }

  getUrl(key) {
    const cleanKey = String(key || '').replace(/^\/+/, '');
    if (this.config.customDomain) {
      return `${this.config.customDomain.replace(/\/+$/, '')}/${cleanKey}`;
    }
    const { bucket, region, endpoint, forcePathStyle } = this.config;
    if (endpoint) {
      if (forcePathStyle) {
        return `${endpoint.replace(/\/+$/, '')}/${bucket}/${cleanKey}`;
      }
      const url = new URL(endpoint);
      return `${url.protocol}//${bucket}.${url.host}/${cleanKey}`;
    }
    return `https://${bucket}.s3.${region || 'us-east-1'}.amazonaws.com/${cleanKey}`;
  }

  async getPresignedUrl(key, options = {}) {
    const client = await this._getClient();
    try {
      const { PutObjectCommand } = await import('@aws-sdk/client-s3');
      const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');
      const expires = options.expires || 600;
      const contentType = options.mimetype || 'application/octet-stream';

      const commandParams = {
        Bucket: this.config.bucket,
        Key: key,
        ContentType: contentType,
      };

      // 绑定精确字节长度与 Content-Type 参与 SigV4 签名，防止客户端篡改文件体积或 MIME 绕过校验
      if (Number.isSafeInteger(options.size) && options.size > 0) {
        commandParams.ContentLength = options.size;
      }

      const command = new PutObjectCommand(commandParams);
      const url = await getSignedUrl(client, command, {
        expiresIn: expires,
        signableHeaders: new Set(['content-type']),
      });
      return {
        supported: true,
        url,
        // 浏览器 fetch 禁止手动设置 Content-Length，会自动按 body 实际字节数发送并匹配签名
        headers: { 'Content-Type': contentType },
      };
    } catch (error) {
      throw new StorageError(
        StorageErrorCode.UPLOAD_FAILED,
        `S3 生成预签名 URL 失败: ${error.message}`
      );
    }
  }

  /**
   * 预签名下载 URL：让受保护文件的流量绕过 API 直连对象存储。
   * 签名走 S3 endpoint（不走 customDomain/CDN——CDN 域名上的签名无法通过校验）。
   */
  async getSignedDownloadUrl(key, options = {}) {
    const client = await this._getClient();
    try {
      const { GetObjectCommand } = await import('@aws-sdk/client-s3');
      const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');

      const params = {
        Bucket: this.config.bucket,
        Key: key,
        ResponseContentType: options.mimetype || 'application/octet-stream',
      };
      if (options.filename) {
        params.ResponseContentDisposition =
          `attachment; filename*=UTF-8''${encodeURIComponent(options.filename)}`;
      }

      const url = await getSignedUrl(client, new GetObjectCommand(params), {
        expiresIn: options.expiresIn || 300,
      });
      return { supported: true, url };
    } catch {
      // 签名失败不是致命错误：调用方会回退到 getDownloadStream 由 API 转发
      return { supported: false };
    }
  }

  /**
   * 读流兜底：预签名不可用（如 SDK 缺失/权限不足）时由 API 转发内容
   */
  async getDownloadStream(key) {
    const client = await this._getClient();
    try {
      const { GetObjectCommand } = await import('@aws-sdk/client-s3');
      const res = await client.send(new GetObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
      }));
      return {
        stream: res.Body,
        size: res.ContentLength,
        mimetype: res.ContentType,
      };
    } catch (error) {
      if (error.name === 'NoSuchKey' || error.$metadata?.httpStatusCode === 404) {
        throw new StorageError(StorageErrorCode.FILE_NOT_FOUND, '文件不存在');
      }
      throw error;
    }
  }

  async destroy() {
    this._clientPromise = null;
    if (this.client && typeof this.client.destroy === 'function') {
      try {
        this.client.destroy();
      } catch {
        // Ignore destroy errors
      }
    }
    this.client = null;
  }
}
