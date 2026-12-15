/**
 * 敏感配置静态加密工具（AES-256-GCM）
 *
 * 用于加密存储 oauth_providers.clientSecret 等数据库中的第三方密钥。
 *
 * 密文格式：enc:v1:<iv_base64>:<authTag_base64>:<cipher_base64>
 * 平滑迁移：decryptSecret 遇到非 enc:v1: 前缀时按历史明文原样返回，
 * 管理端再次保存配置即自动升级为密文存储。
 */
import crypto from 'crypto';
import env from '../config/env.js';

const ENCRYPTION_PREFIX = 'enc:v1:';
const HKDF_SALT = 'nodebbs-secret-crypto-salt-v1';
const HKDF_INFO = 'aes-256-gcm-secret-key';

let cachedKey = null;

/**
 * 是否正在使用由 JWT_SECRET 派生的回退加密密钥
 */
export function isUsingFallbackEncryptionKey() {
  return !env.security.encryptionKey;
}

/**
 * 获取 32 字节 AES-256 密钥（通过 HKDF 派生，惰性缓存）
 */
function getAesKey() {
  if (cachedKey) {
    return cachedKey;
  }
  const ikm = env.security.encryptionKey || env.security.jwtSecret;
  cachedKey = Buffer.from(
    crypto.hkdfSync('sha256', ikm, HKDF_SALT, HKDF_INFO, 32)
  );
  return cachedKey;
}

/**
 * 判断字符串是否已是本模块生成的密文
 */
export function isEncryptedSecret(value) {
  return typeof value === 'string' && value.startsWith(ENCRYPTION_PREFIX);
}

/**
 * 加密敏感字符串（幂等：已加密或空值原样返回）
 * @param {string|null|undefined} plaintext
 * @returns {string|null|undefined}
 */
export function encryptSecret(plaintext) {
  if (plaintext === null || plaintext === undefined || plaintext === '') {
    return plaintext;
  }
  if (typeof plaintext !== 'string') {
    return plaintext;
  }
  if (isEncryptedSecret(plaintext)) {
    return plaintext;
  }

  const key = getAesKey();
  const iv = crypto.randomBytes(12); // GCM 标准 96-bit IV
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return `${ENCRYPTION_PREFIX}${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

/**
 * 解密敏感字符串（兼容历史明文：非 enc:v1: 前缀按原样返回）
 * @param {string|null|undefined} value
 * @returns {string|null|undefined}
 */
export function decryptSecret(value) {
  if (value === null || value === undefined || value === '') {
    return value;
  }
  if (typeof value !== 'string' || !isEncryptedSecret(value)) {
    return value;
  }

  const body = value.slice(ENCRYPTION_PREFIX.length);
  const parts = body.split(':');
  if (parts.length !== 3) {
    throw new Error('密文格式无效');
  }

  const [ivB64, tagB64, cipherB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(cipherB64, 'base64');

  const key = getAesKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

/**
 * 生成用于管理后台展示的脱敏掩码（绝不暴露明文）
 * @param {string|null|undefined} storedValue - 数据库中的值（明文或密文均可）
 * @param {{ isPrivateKey?: boolean }} [options]
 * @returns {string|null}
 */
export function maskSecret(storedValue, { isPrivateKey = false } = {}) {
  if (!storedValue || typeof storedValue !== 'string') {
    return null;
  }

  let plaintext;
  try {
    plaintext = decryptSecret(storedValue);
  } catch {
    return '已配置（密钥解密异常，请重新保存）';
  }

  if (!plaintext) {
    return null;
  }

  if (isPrivateKey || plaintext.includes('BEGIN PRIVATE KEY')) {
    return '已配置私钥 (.p8)';
  }

  if (plaintext.length <= 8) {
    return '••••••••';
  }

  return `••••••••${plaintext.slice(-4)}`;
}
