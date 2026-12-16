/**
 * 存储服务商敏感配置加密、解密、脱敏与安全合并工具
 *
 * 对齐 plugins/message/utils/secretConfig.js，复用 utils/secretCrypto.js（AES-256-GCM）：
 * - 入库：对 secretFields 中非空字符串加密为 enc:v1:...；提交空值时保留原密文（并自动升级历史明文）
 * - 运行时：透明解密 secretFields（兼容历史明文）
 * - 管理端读取：剔除敏感字段明文，返回 secretStatus: { [field]: { configured, mask } }
 */
import {
  encryptSecret,
  decryptSecret,
  isEncryptedSecret,
  maskSecret,
} from '../../../utils/secretCrypto.js';

/**
 * 安全解析数据库中的 JSON 配置文本
 * @param {string|object|null|undefined} rawConfig
 * @returns {object}
 */
export function parseRawConfig(rawConfig) {
  if (!rawConfig) return {};
  if (typeof rawConfig === 'object') return { ...rawConfig };
  try {
    const parsed = JSON.parse(rawConfig);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * 运行时解密配置（仅供服务端实例化驱动使用，绝不下发前端）
 * @param {object} storedConfig
 * @param {string[]} secretFields
 * @returns {object}
 */
export function decryptProviderConfig(storedConfig, secretFields = []) {
  const result = { ...(storedConfig || {}) };
  for (const field of secretFields) {
    if (typeof result[field] === 'string' && result[field] !== '') {
      result[field] = decryptSecret(result[field]);
    }
  }
  return result;
}

/**
 * 安全合并并加密待写入数据库的配置
 * - 密钥字段留空时保留原库密文（若原库为历史明文则透明升级为密文）
 *
 * @param {object} existingConfig - 数据库当前存储的配置对象
 * @param {object} incomingConfig - 管理端本次提交的配置对象
 * @param {string[]} secretFields - 该驱动的敏感字段名列表
 * @returns {object} 可直接 JSON.stringify 落库的配置对象
 */
export function mergeAndEncryptProviderConfig(
  existingConfig = {},
  incomingConfig = {},
  secretFields = []
) {
  const secretSet = new Set(secretFields);
  const merged = { ...existingConfig };

  for (const [key, value] of Object.entries(incomingConfig || {})) {
    if (secretSet.has(key)) {
      if (typeof value === 'string' && value.trim() !== '') {
        merged[key] = encryptSecret(value.trim());
      } else if (
        typeof existingConfig[key] === 'string' &&
        existingConfig[key] !== '' &&
        !isEncryptedSecret(existingConfig[key])
      ) {
        // 顺手将历史明文升级为密文
        merged[key] = encryptSecret(existingConfig[key]);
      }
      continue;
    }

    merged[key] = value;
  }

  // 即便本次未提交某个 secret 字段，若存量仍为明文，也顺手升级为密文
  for (const field of secretFields) {
    if (
      typeof merged[field] === 'string' &&
      merged[field] !== '' &&
      !isEncryptedSecret(merged[field])
    ) {
      merged[field] = encryptSecret(merged[field]);
    }
  }

  return merged;
}

/**
 * 序列化管理端可见的存储服务商配置（绝不下发明文密钥）
 * @param {object} row - storage_providers 表行记录
 * @param {object|null} metadata - 驱动元数据
 * @param {string[]} secretFields - 敏感字段列表
 * @param {object} [extra] - 附加字段（如 fileCount）
 * @returns {object}
 */
export function serializeAdminStorageProvider(
  row,
  metadata,
  secretFields = [],
  extra = {}
) {
  const storedConfig = parseRawConfig(row.config);
  const safeConfig = { ...storedConfig };
  const secretStatus = {};

  for (const field of secretFields) {
    const rawVal = storedConfig[field];
    const configured = typeof rawVal === 'string' && rawVal.trim() !== '';
    secretStatus[field] = {
      configured,
      mask: configured ? maskSecret(rawVal) : null,
    };
    safeConfig[field] = '';
  }

  // 兜底脱敏：即便自定义存储驱动已停用/未注册导致 secretFields 为空，也绝不暴露任何 enc:v1:... 密文
  for (const [key, val] of Object.entries(safeConfig)) {
    if (typeof val === 'string' && isEncryptedSecret(val)) {
      if (!secretStatus[key]) {
        secretStatus[key] = { configured: true, mask: maskSecret(val) };
      }
      safeConfig[key] = '';
    }
  }

  return {
    id: row.id,
    slug: row.slug,
    type: row.type,
    isEnabled: row.isEnabled,
    config: safeConfig,
    secretStatus,
    displayName: row.displayName,
    displayOrder: row.displayOrder,
    metadata,
    fileCount: extra.fileCount ?? 0,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
