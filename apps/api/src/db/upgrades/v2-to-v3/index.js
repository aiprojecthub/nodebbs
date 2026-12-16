/**
 * v2.x → v3.0.0 独立原地升级插件（完全自包含，可随时整体删除本目录实现零残留剥离）
 *
 * 约定接口（供 src/db/migrator.js 自动发现）：
 * - id / name / targetVersion / scriptsDir
 * - detect(client, appliedMap): 基于真实表结构特征判断当前库是否属于待升级的 v2.x 老库
 * - preflight(client): 升级前只读体检（拦截 v1.x 跨代升级、accounts 重复绑定与 files 附件重复引用等阻断项）
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tableExists } from '../../migrator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const id = 'v2-to-v3';
export const name = 'v2.x → v3.0.0 原地升级包';
export const targetVersion = '3.0.0';
export const scriptsDir = __dirname;

async function indexExists(client, indexName) {
  const res = await client.query('SELECT to_regclass($1) AS reg', [`public.${indexName}`]);
  return Boolean(res.rows[0]?.reg);
}

async function columnExists(client, tableName, columnName) {
  const res = await client.query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2
     LIMIT 1`,
    [tableName, columnName]
  );
  return res.rowCount > 0;
}

/**
 * 基于真实 Schema 结构特征探测当前库是否为待升级的 v2.x（或更早）存量库：
 * - 已完成本升级包（appliedMap 含 upgrade:v2-to-v3）直接返回 false
 * - 任何已是 v3.0.0 表结构的库均返回 false，绝不误报
 * - 若曾执行部分脚本后中途失败，migrator.js 会基于部分执行记录强制续跑，不会漏跑剩余脚本
 *
 * @param {import('pg').PoolClient} client
 * @param {Map<string, any>} appliedMap
 * @returns {Promise<boolean>}
 */
export async function detect(client, appliedMap) {
  if (appliedMap.has(`upgrade:${id}`)) {
    return false;
  }

  // 1. 若连 v2.0 核心表都缺失（v1.x 老库），也触发本插件以便 preflight 给出清晰的分步升级指引
  const hasFiles = await tableExists(client, 'files');
  const hasMessageProviders = await tableExists(client, 'message_providers');
  const hasStorageProviders = await tableExists(client, 'storage_providers');
  if (!hasFiles || !hasMessageProviders || !hasStorageProviders) {
    return true;
  }

  // 2. v2.0~v2.2 旧表名 moderation_logs 尚未重命名为 oplogs
  if ((await tableExists(client, 'moderation_logs')) && !(await tableExists(client, 'oplogs'))) {
    return true;
  }

  // 3. 任意一项 v3.0.0 核心结构特征尚未就绪，即判定为 v2.x 待升级库
  if (!(await columnExists(client, 'files', 'storage_key'))) return true;
  if (!(await columnExists(client, 'oauth_providers', 'type'))) return true;
  if (!(await tableExists(client, 'message_logs'))) return true;

  if (await tableExists(client, 'topics')) {
    if (!(await columnExists(client, 'topics', 'highest_post_number'))) return true;
  }

  return false;
}

/**
 * v2.x → v3.0.0 升级前只读体检
 * @param {import('pg').PoolClient} client
 * @returns {Promise<{ warnings: string[], blockers: string[] }>}
 */
export async function preflight(client) {
  const warnings = [];
  const blockers = [];

  // 1. 拦截早于 v2.0.0 的极老数据库
  const requiredV2Tables = ['files', 'message_providers', 'storage_providers'];
  const missingTables = [];
  for (const tbl of requiredV2Tables) {
    if (!(await tableExists(client, tbl))) {
      missingTables.push(tbl);
    }
  }
  if (missingTables.length > 0) {
    blockers.push(
      `检测到当前数据库早于 v2.0.0（缺少核心表: ${missingTables.join(', ')}），不支持直接跨版本升级到 v3.0.0。\n` +
      '  请先升级至 v2.4.1 并完成数据库同步后，再升级到 v3.0.0。'
    );
    return { warnings, blockers };
  }

  // 2. accounts(user_id, provider) 重复检测：不静默删除用户的三方账号绑定，存在重复时阻断并给出手工清理 SQL
  if (
    (await tableExists(client, 'accounts')) &&
    !(await indexExists(client, 'accounts_user_provider_unique'))
  ) {
    const dupRes = await client.query(`
      SELECT count(*)::int AS cnt FROM (
        SELECT user_id, provider FROM accounts GROUP BY user_id, provider HAVING count(*) > 1
      ) t
    `);
    const cnt = dupRes.rows[0]?.cnt || 0;
    if (cnt > 0) {
      blockers.push(
        `accounts 表存在 ${cnt} 组重复的 (user_id, provider) 三方绑定记录，无法自动安全删除。\n` +
        '  请先备份后检查并清理重复项：\n' +
        '    SELECT user_id, provider, count(*), array_agg(id ORDER BY created_at) FROM accounts GROUP BY user_id, provider HAVING count(*) > 1;\n' +
        '    DELETE FROM accounts a USING accounts b WHERE a.user_id = b.user_id AND a.provider = b.provider AND (a.created_at, a.id) < (b.created_at, b.id);'
      );
    }
  }

  // 3. files 重复 (provider, category/filename) 检测：若同一组重复记录中有多条被附件引用，阻断人工处理
  if (
    (await tableExists(client, 'files')) &&
    (await tableExists(client, 'topic_attachment_files')) &&
    !(await indexExists(client, 'files_provider_storage_key_uidx'))
  ) {
    const dupAttRes = await client.query(`
      SELECT count(*)::int AS cnt FROM (
        SELECT COALESCE(NULLIF(f.provider, ''), 'local') AS p,
               (f.category || '/' || f.filename) AS k
        FROM files f
        JOIN topic_attachment_files taf ON taf.file_id = f.id
        GROUP BY 1, 2
        HAVING count(*) > 1
      ) t
    `);
    const cnt = dupAttRes.rows[0]?.cnt || 0;
    if (cnt > 0) {
      blockers.push(
        `files 表存在 ${cnt} 组重复文件同时被 topic_attachment_files 附件引用，无法自动安全去重，请先人工核对合并。`
      );
    }
  }

  // 4. posts(topic_id, post_number) 重复检测
  if (
    (await tableExists(client, 'posts')) &&
    !(await indexExists(client, 'posts_topic_post_number_uidx'))
  ) {
    const dupRes = await client.query(`
      SELECT count(*)::int AS cnt FROM (
        SELECT topic_id, post_number FROM posts GROUP BY topic_id, post_number HAVING count(*) > 1
      ) t
    `);
    const cnt = dupRes.rows[0]?.cnt || 0;
    if (cnt > 0) {
      warnings.push(`检测到 posts 表存在 ${cnt} 组重复楼层号，升级时将自动重排冲突楼层以建立唯一索引`);
    }
  }

  // 5. user_badges(user_id, badge_id) 重复检测
  if (
    (await tableExists(client, 'user_badges')) &&
    !(await indexExists(client, 'user_badges_user_badge_uniq'))
  ) {
    const dupRes = await client.query(`
      SELECT count(*)::int AS cnt FROM (
        SELECT user_id, badge_id FROM user_badges GROUP BY user_id, badge_id HAVING count(*) > 1
      ) t
    `);
    const cnt = dupRes.rows[0]?.cnt || 0;
    if (cnt > 0) {
      warnings.push(`检测到 user_badges 表存在 ${cnt} 组重复勋章记录，升级时将自动保留最早一条并去重`);
    }
  }

  // 6. message_providers 同渠道多启用冲突检测
  if (
    (await tableExists(client, 'message_providers')) &&
    !(await indexExists(client, 'message_providers_channel_enabled_uidx'))
  ) {
    const dupRes = await client.query(`
      SELECT count(*)::int AS cnt FROM (
        SELECT channel FROM message_providers WHERE is_enabled = true GROUP BY channel HAVING count(*) > 1
      ) t
    `);
    const cnt = dupRes.rows[0]?.cnt || 0;
    if (cnt > 0) {
      warnings.push(`检测到 message_providers 有 ${cnt} 个渠道存在多条同时启用记录，升级时将仅保留排序最靠前的一条`);
    }
  }

  return { warnings, blockers };
}
