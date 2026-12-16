/**
 * 透明升级历史明文敏感凭证为 AES-256-GCM 密文（enc:v1:...）
 * 覆盖：oauth_providers.client_secret、message_providers.config、storage_providers.config
 * 幂等安全：已加密（enc:v1:...）或空值自动跳过，绝不 trim 修改密码原值。
 */
import { encryptSecret, isEncryptedSecret } from '../../../utils/secretCrypto.js';
import { tableExists } from '../../migrator.js';

export const meta = {
  version: '3.0.0',
  scope: 'core',
  description: '将历史明文 OAuth / 消息 / 存储服务商密钥升级为 AES-256-GCM 密文',
  transactional: true,
};

const MESSAGE_SECRET_FIELDS = ['smtpPassword', 'apiKey', 'accessKeySecret', 'secretKey'];
const STORAGE_SECRET_FIELDS = ['secretAccessKey'];

function encryptJsonConfigSecrets(rawConfig, secretFields) {
  if (!rawConfig || typeof rawConfig !== 'string') return { changed: false, next: rawConfig };
  let parsed;
  try {
    parsed = JSON.parse(rawConfig);
  } catch {
    return { changed: false, next: rawConfig };
  }
  if (!parsed || typeof parsed !== 'object') return { changed: false, next: rawConfig };

  let changed = false;
  for (const field of secretFields) {
    const val = parsed[field];
    if (typeof val === 'string' && val.length > 0 && !isEncryptedSecret(val)) {
      parsed[field] = encryptSecret(val);
      changed = true;
    }
  }
  return { changed, next: changed ? JSON.stringify(parsed) : rawConfig };
}

export async function up({ client, logger }) {
  let upgradedCount = 0;

  // 1. oauth_providers.client_secret
  if (await tableExists(client, 'oauth_providers')) {
    const res = await client.query(
      "SELECT id, client_secret FROM oauth_providers WHERE client_secret IS NOT NULL AND client_secret <> ''"
    );
    for (const row of res.rows) {
      if (typeof row.client_secret === 'string' && row.client_secret.length > 0 && !isEncryptedSecret(row.client_secret)) {
        await client.query(
          'UPDATE oauth_providers SET client_secret = $1 WHERE id = $2',
          [encryptSecret(row.client_secret), row.id]
        );
        upgradedCount++;
      }
    }
  }

  // 2. message_providers.config
  if (await tableExists(client, 'message_providers')) {
    const res = await client.query(
      "SELECT id, config FROM message_providers WHERE config IS NOT NULL AND config <> ''"
    );
    for (const row of res.rows) {
      const { changed, next } = encryptJsonConfigSecrets(row.config, MESSAGE_SECRET_FIELDS);
      if (changed) {
        await client.query('UPDATE message_providers SET config = $1 WHERE id = $2', [next, row.id]);
        upgradedCount++;
      }
    }
  }

  // 3. storage_providers.config
  if (await tableExists(client, 'storage_providers')) {
    const res = await client.query(
      "SELECT id, config FROM storage_providers WHERE config IS NOT NULL AND config <> ''"
    );
    for (const row of res.rows) {
      const { changed, next } = encryptJsonConfigSecrets(row.config, STORAGE_SECRET_FIELDS);
      if (changed) {
        await client.query('UPDATE storage_providers SET config = $1 WHERE id = $2', [next, row.id]);
        upgradedCount++;
      }
    }
  }

  if (upgradedCount > 0) {
    logger.info(`[迁移] 已将 ${upgradedCount} 条历史明文凭证升级为 AES-256-GCM 密文`);
  }
}
