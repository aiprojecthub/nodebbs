/**
 * 数据库扩展和索引初始化脚本
 *
 * 用于手动创建 Drizzle schema 无法管理的数据库扩展和自定义索引。
 * 所有 SQL 使用 IF NOT EXISTS，幂等安全，可重复执行。
 *
 * 底座仅维护核心表索引；扩展与业务模块的自定义索引通过各自的
 * `dbSetupStatements` 静态声明自动汇总，更换业务模块时无需修改本脚本。
 *
 * 使用方式：
 *   pnpm run db:setup
 *   # 或 Docker 环境
 *   docker exec nodebbs-api pnpm run db:setup
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool as defaultPool } from '../db/index.js';
import { extensions } from '../extensions/index.js';
import { modules } from '../modules/index.js';
import { collectDbSetupStatements } from '../extensions/loader.js';

const coreStatements = [
  {
    name: 'pg_trgm 扩展',
    sql: 'CREATE EXTENSION IF NOT EXISTS pg_trgm',
  },
  {
    name: 'users.username GIN 索引',
    sql: 'CREATE INDEX IF NOT EXISTS users_username_trgm_idx ON users USING gin (username gin_trgm_ops)',
  },
  {
    name: 'users.name GIN 索引',
    sql: 'CREATE INDEX IF NOT EXISTS users_name_trgm_idx ON users USING gin (name gin_trgm_ops)',
  },
];

/**
 * 执行数据库扩展与自定义索引初始化（可供迁移引擎复用）
 * @param {import('pg').Pool} [pgPool]
 * @param {{ info?: Function, error?: Function }} [logger]
 * @param {Array<{ name: string, sql: string }>} [extraStatements]
 * @returns {Promise<{ success: number, failed: number }>}
 */
export async function runDbSetup(pgPool = defaultPool, logger = console, extraStatements = null) {
  const statements = [
    ...coreStatements,
    ...(Array.isArray(extraStatements)
      ? extraStatements
      : collectDbSetupStatements([...extensions, ...modules])),
  ];

  const logInfo = typeof logger?.info === 'function' ? logger.info.bind(logger) : console.log;
  const logError = typeof logger?.error === 'function' ? logger.error.bind(logger) : console.error;

  logInfo('🔧 开始初始化数据库扩展和索引...');

  let success = 0;
  let failed = 0;

  for (const { name, sql } of statements) {
    try {
      await pgPool.query(sql);
      logInfo(`  ✅ ${name}`);
      success++;
    } catch (error) {
      logError(`  ❌ ${name}: ${error.message}`);
      failed++;
    }
  }

  logInfo(`数据库扩展和索引初始化完成: ${success} 成功, ${failed} 失败`);
  return { success, failed };
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  runDbSetup(defaultPool, console)
    .then(async ({ failed }) => {
      await defaultPool.end();
      process.exit(failed > 0 ? 1 : 0);
    })
    .catch(async (error) => {
      console.error('❌ 初始化失败:', error);
      await defaultPool.end().catch(() => {});
      process.exit(1);
    });
}
