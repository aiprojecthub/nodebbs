/**
 * 消息提供商敏感配置加密、解密、脱敏与安全合并工具
 *
 * 复用 apps/api/src/utils/secretCrypto.js（AES-256-GCM）：
 * - 入库：对 secretFields 中非空字符串加密为 enc:v1:...；提交空值时保留原密文（并自动升级历史明文）
 * - 运行时发送：透明解密 secretFields（兼容历史明文）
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
 * 运行时解密配置（仅供服务端发送逻辑使用，绝不下发前端）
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
 * - templates 对象执行一层合并，避免局部更新误清空其余模板映射
 *
 * @param {object} existingConfig - 数据库当前存储的配置对象
 * @param {object} incomingConfig - 管理端本次提交的配置对象
 * @param {string[]} secretFields - 该提供商的敏感字段名列表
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
      // 若提交空值且原库已加密或为空，则保持原值不动
      continue;
    }

    // 针对短信 templates 映射对象做合并，空字符串条目自动清理以便回退默认值
    if (key === 'templates' && value && typeof value === 'object' && !Array.isArray(value)) {
      const nextTemplates = {
        ...(existingConfig.templates && typeof existingConfig.templates === 'object'
          ? existingConfig.templates
          : {}),
      };
      for (const [tplKey, tplVal] of Object.entries(value)) {
        if (typeof tplVal === 'string') {
          const trimmed = tplVal.trim();
          if (trimmed) {
            nextTemplates[tplKey] = trimmed;
          } else {
            delete nextTemplates[tplKey];
          }
        }
      }
      merged.templates = nextTemplates;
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
 * 序列化管理端可见的提供商配置（绝不下发明文密钥）
 * @param {object} row - message_providers 表行记录
 * @param {object|null} metadata - 驱动元数据
 * @param {string[]} secretFields - 敏感字段列表
 * @returns {object}
 */
export function serializeAdminMessageProvider(row, metadata, secretFields = []) {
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

  return {
    id: row.id,
    channel: row.channel,
    provider: row.provider,
    isEnabled: row.isEnabled,
    config: safeConfig,
    secretStatus,
    displayName: row.displayName,
    displayOrder: row.displayOrder,
    metadata,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
