/**
 * 本地文件系统存储提供商
 */
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import { BaseStorageProvider } from './base.js';
import { StorageError, StorageErrorCode } from '../errors.js';
import { isValidExternalHttpUrl } from '../../../utils/urlValidation.js';

// providers/ → storage/ → plugins/ → src/ → apps/api/
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultUploadsDir = path.join(__dirname, '..', '..', '..', '..', 'uploads');

/**
 * 解析本地存储根目录（优先读取环境变量 STORAGE_LOCAL_DIR，否则回退 apps/api/uploads）
 */
export function resolveLocalUploadsDir() {
  const envDir = process.env.STORAGE_LOCAL_DIR?.trim();
  return envDir ? path.resolve(envDir) : defaultUploadsDir;
}

export class LocalStorageProvider extends BaseStorageProvider {
  static metadata = {
    type: 'local',
    defaultDisplayName: '本地存储',
    description: '将文件保存在服务器本地磁盘目录，适合单机部署或自建反代',
    canCreateMultiple: false,
    canDelete: false,
    supportsTest: false,
    supportsPresign: false,
    supportsSignedDownload: false,
    summaryFields: [
      { key: 'baseUrl', label: '访问前缀' },
    ],
    configFields: [
      {
        key: 'baseUrl',
        label: '访问路径前缀 / 自定义静态域名',
        type: 'text',
        required: false,
        defaultValue: '/uploads',
        placeholder: '/uploads 或 https://static.example.com/uploads',
        description: '默认 /uploads；如已通过 Nginx/CDN 代理本地目录可填写完整公开前缀',
      },
    ],
    presets: [],
  };

  constructor(config = {}) {
    super(config);
    this.basePath = resolveLocalUploadsDir();
    const rawBaseUrl = typeof config.baseUrl === 'string' ? config.baseUrl.trim() : '';
    this.baseUrl = (rawBaseUrl || '/uploads').replace(/\/+$/, '');
  }

  /**
   * 校验 key 解析后的路径不会逃逸出 basePath（防路径遍历）
   */
  _safePath(key) {
    const cleanKey = String(key || '').replace(/^\/+/, '');
    if (!cleanKey || cleanKey.includes('\0')) {
      throw new StorageError(StorageErrorCode.UPLOAD_FAILED, '非法的存储路径');
    }
    const filepath = path.resolve(this.basePath, cleanKey);
    if (!filepath.startsWith(this.basePath + path.sep)) {
      throw new StorageError(
        StorageErrorCode.UPLOAD_FAILED,
        '非法的存储路径'
      );
    }
    return filepath;
  }

  validateDraftConfig(config = {}) {
    const rawBaseUrl = typeof config.baseUrl === 'string' ? config.baseUrl.trim() : '';
    if (!rawBaseUrl) return;

    if (/^https?:\/\//i.test(rawBaseUrl)) {
      if (!isValidExternalHttpUrl(rawBaseUrl)) {
        throw new StorageError(
          StorageErrorCode.INVALID_CONFIG,
          '访问前缀域名不合法或指向了禁止访问的内网地址'
        );
      }
      return;
    }

    if (
      !rawBaseUrl.startsWith('/') ||
      rawBaseUrl.startsWith('//') ||
      rawBaseUrl.includes('..') ||
      rawBaseUrl.includes('\\')
    ) {
      throw new StorageError(
        StorageErrorCode.INVALID_CONFIG,
        '相对访问前缀必须以单个 / 开头，且不能包含协议相对路径（//）或路径穿越字符'
      );
    }
  }

  async upload(fileData, key, options = {}) {
    const filepath = this._safePath(key);
    const dir = path.dirname(filepath);

    await fs.promises.mkdir(dir, { recursive: true });

    if (Buffer.isBuffer(fileData)) {
      await fs.promises.writeFile(filepath, fileData);
    } else if (fileData instanceof Readable || typeof fileData.pipe === 'function') {
      const writeStream = fs.createWriteStream(filepath);
      try {
        await pipeline(fileData, writeStream);
      } catch (error) {
        await fs.promises.unlink(filepath).catch(() => {});
        throw error;
      }
    } else {
      throw new StorageError(
        StorageErrorCode.UPLOAD_FAILED,
        '不支持的文件数据类型，需要 Buffer 或 Stream'
      );
    }

    return {
      url: this.getUrl(key),
      key,
    };
  }

  async uploadFromFile(tmpPath, key) {
    const filepath = this._safePath(key);
    const dir = path.dirname(filepath);
    await fs.promises.mkdir(dir, { recursive: true });
    try {
      await fs.promises.rename(tmpPath, filepath);
    } catch (error) {
      if (error.code !== 'EXDEV') throw error;
      // 临时目录与 uploads 目录跨挂载卷/分区时（常见于 Docker /tmp），回退为复制并清理源文件
      await fs.promises.copyFile(tmpPath, filepath);
      await fs.promises.unlink(tmpPath).catch(() => {});
    }
    return {
      url: this.getUrl(key),
      key,
    };
  }

  async delete(key) {
    const filepath = this._safePath(key);
    try {
      await fs.promises.unlink(filepath);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw new StorageError(
          StorageErrorCode.DELETE_FAILED,
          `删除文件失败: ${error.message}`
        );
      }
    }
  }

  async headObject(key) {
    const filepath = this._safePath(key);
    try {
      const stat = await fs.promises.stat(filepath);
      if (!stat.isFile()) {
        return { exists: false };
      }
      return {
        exists: true,
        size: stat.size,
        mimetype: null,
        etag: null,
      };
    } catch {
      return { exists: false };
    }
  }

  getUrl(key) {
    const normalizedKey = String(key || '').replace(/^\/+/, '');
    return `${this.baseUrl}/${normalizedKey}`;
  }

  /**
   * 本地文件读流。_safePath 复用同一套防路径遍历校验。
   * 本地存储没有私有读预签名，受保护文件一律由 API 鉴权后用此流转发。
   */
  async getDownloadStream(key) {
    const filepath = this._safePath(key);
    let stat;
    try {
      stat = await fs.promises.stat(filepath);
    } catch {
      throw new StorageError(
        StorageErrorCode.FILE_NOT_FOUND,
        '文件不存在'
      );
    }
    if (!stat.isFile()) {
      throw new StorageError(
        StorageErrorCode.FILE_NOT_FOUND,
        '文件不存在'
      );
    }
    return {
      stream: fs.createReadStream(filepath),
      size: stat.size,
    };
  }
}
