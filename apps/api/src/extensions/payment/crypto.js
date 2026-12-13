import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const CIPHER_PREFIX = 'enc:v1:';
const ALGORITHM = 'aes-256-gcm';

/**
 * 获取用于加密支付渠道密钥的 32 字节主密钥。
 * 优先使用 PAYMENT_SECRET_KEY，未配置时通过 HKDF 从 JWT_SECRET 派生隔离密钥。
 */
function getEncryptionKey() {
  const seed = process.env.PAYMENT_SECRET_KEY || process.env.JWT_SECRET;
  if (!seed) {
    throw new Error('[payment] 缺少 PAYMENT_SECRET_KEY 或 JWT_SECRET，无法加解密支付密钥');
  }
  return Buffer.from(
    hkdfSync('sha256', Buffer.from(seed, 'utf8'), Buffer.from('nodebbs-payment-salt'), Buffer.from('payment-config-v1'), 32)
  );
}

/**
 * AES-256-GCM 加密字符串
 * @param {string} plaintext
 * @returns {string}
 */
export function encryptSecret(plaintext) {
  if (!plaintext) return '';
  const key = getEncryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${CIPHER_PREFIX}${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

/**
 * AES-256-GCM 解密字符串（兼容未加密的纯 JSON 文本以便极端排障）
 * @param {string|null} payload
 * @returns {string}
 */
export function decryptSecret(payload) {
  if (!payload) return '';
  if (!payload.startsWith(CIPHER_PREFIX)) {
    return payload;
  }
  const parts = payload.slice(CIPHER_PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('[payment] 加密配置格式无效');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const key = getEncryptionKey();
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

/**
 * 将单行 Base64 或 PEM 格式密钥规范化为标准 PEM 块
 * @param {string} rawKey
 * @param {'PRIVATE KEY'|'RSA PRIVATE KEY'|'PUBLIC KEY'} pemLabel
 * @returns {string}
 */
export function normalizePem(rawKey, pemLabel = 'PRIVATE KEY') {
  if (!rawKey) return '';
  const trimmed = String(rawKey).trim();
  if (trimmed.includes('-----BEGIN ')) {
    return trimmed.replace(/\\n/g, '\n');
  }
  const clean = trimmed.replace(/\s+/g, '');
  const lines = clean.match(/.{1,64}/g) || [clean];
  return `-----BEGIN ${pemLabel}-----\n${lines.join('\n')}\n-----END ${pemLabel}-----`;
}

/**
 * 对非私密标识做脱敏展示（如 appId / mchId）
 * @param {string} value
 * @returns {string}
 */
export function maskIdentifier(value) {
  if (!value) return '';
  const str = String(value);
  if (str.length <= 6) return '***';
  return `${str.slice(0, 4)}****${str.slice(-2)}`;
}
