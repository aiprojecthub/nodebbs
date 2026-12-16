/**
 * NodeBBS 通用幂等数据库迁移引擎
 *
 * 架构特性：
 * - 单一追踪表 `_nodebbs_migrations`，记录已执行增量迁移与可选大版本升级包
 * - `src/db/migrations/` 存放常规增量迁移（支持 `.sql` / `.js` 与 `scope` 扩展过滤）
 * - `src/db/upgrades/<name>/index.js` 为可选、自包含的大版本升级插件目录（如 v2-to-v3）：
 *   日后剥离或二开新建项目直接删除 `src/db/upgrades/` 即可零残留生效，核心引擎零硬编码依赖
 * - 严守依赖反转：不反向 import `modules/` 或 `scripts/`，由调用方（组合根）注入 `enabledModules` 与 `onSetup`
 * - 使用 PostgreSQL Advisory Lock 防止多实例滚动升级并发冲突
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ENABLED_EXTENSIONS } from '../extensions/manifest.js';
import env from '../config/env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_ROOT = path.resolve(__dirname, '..', '..');
export const MIGRATIONS_DIR = path.join(__dirname, 'migrations');
export const UPGRADES_DIR = path.join(__dirname, 'upgrades');
export const MIGRATIONS_TABLE = '_nodebbs_migrations';

// 固定的 32 位 PostgreSQL Advisory Lock 键，专用于 NodeBBS 数据库迁移互斥
const MIGRATION_LOCK_ID = 739104218;

const CREATE_MIGRATIONS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS "${MIGRATIONS_TABLE}" (
  "id" varchar(120) PRIMARY KEY,
  "checksum" varchar(64) NOT NULL,
  "scope" varchar(64) NOT NULL DEFAULT 'core',
  "app_version" varchar(32),
  "mode" varchar(20) NOT NULL DEFAULT 'executed',
  "duration_ms" integer NOT NULL DEFAULT 0,
  "executed_at" timestamp with time zone NOT NULL DEFAULT now()
);
`;

function createLogger(logger) {
  const base = logger || console;
  return {
    info: (msg) => (typeof base.info === 'function' ? base.info(msg) : console.log(msg)),
    warn: (msg) => (typeof base.warn === 'function' ? base.warn(msg) : console.warn(msg)),
    error: (msg) => (typeof base.error === 'function' ? base.error(msg) : console.error(msg)),
  };
}

/**
 * 判断迁移的 scope 在当前部署中是否启用
 * @param {string} scope
 * @param {Iterable<string>|null} [enabledModules] - 已启用业务模块名集合（未传时放行所有 module:*）
 * @returns {boolean}
 */
export function isScopeEnabled(scope = 'core', enabledModules = null) {
  if (!scope || scope === 'core') return true;
  if (scope.startsWith('extension:')) {
    const extId = scope.slice('extension:'.length).trim();
    return ENABLED_EXTENSIONS.includes(extId);
  }
  if (scope.startsWith('module:')) {
    if (!enabledModules) return true;
    const modName = scope.slice('module:'.length).trim();
    const set = enabledModules instanceof Set ? enabledModules : new Set(enabledModules);
    return set.has(modName);
  }
  return true;
}

/**
 * 从 SQL 文件头部注释解析元信息（-- @version: / -- @scope: / -- @description: / -- @transactional:）
 */
function parseSqlMetadata(content) {
  const meta = {
    version: null,
    scope: 'core',
    description: '',
    transactional: true,
  };

  const lines = content.split(/\r?\n/).slice(0, 30);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('--')) continue;
    const match = trimmed.match(/^--\s*@(\w+)\s*:\s*(.+)$/);
    if (!match) continue;
    const [, key, rawVal] = match;
    const val = rawVal.trim();
    if (key === 'version') meta.version = val;
    else if (key === 'scope') meta.scope = val;
    else if (key === 'description') meta.description = val;
    else if (key === 'transactional') meta.transactional = val !== 'false';
  }
  return meta;
}

/**
 * 扫描指定迁移目录并按文件名升序加载脚本（自动忽略插件入口 index.js）
 */
export async function loadMigrationDefinitions(migrationsDir = MIGRATIONS_DIR) {
  if (!fs.existsSync(migrationsDir)) {
    return [];
  }

  const entries = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        /\.(sql|js)$/.test(entry.name) &&
        entry.name !== 'index.js'
    )
    .sort((a, b) => a.name.localeCompare(b.name));

  const definitions = [];
  for (const entry of entries) {
    const fullPath = path.join(migrationsDir, entry.name);
    const ext = path.extname(entry.name);
    const id = entry.name.slice(0, -ext.length);
    const rawContent = fs.readFileSync(fullPath, 'utf8');
    const checksum = crypto.createHash('sha256').update(rawContent).digest('hex');

    if (ext === '.sql') {
      const meta = parseSqlMetadata(rawContent);
      definitions.push({
        id,
        filename: entry.name,
        fullPath,
        kind: 'sql',
        checksum,
        sql: rawContent,
        ...meta,
      });
    } else {
      const mod = await import(pathToFileURL(fullPath).href);
      const meta = mod.meta || {};
      definitions.push({
        id,
        filename: entry.name,
        fullPath,
        kind: 'js',
        checksum,
        version: meta.version || null,
        scope: meta.scope || 'core',
        description: meta.description || '',
        transactional: meta.transactional !== false,
        up: mod.up,
      });
    }
  }

  return definitions;
}

/**
 * 自动发现可选的大版本升级插件（src/db/upgrades/<name>/index.js）
 * 若 upgrades/ 目录不存在或已被裁剪删除，静默返回空数组。
 */
export async function loadUpgradePlugins(upgradesDir = UPGRADES_DIR) {
  if (!fs.existsSync(upgradesDir)) {
    return [];
  }

  const dirs = fs
    .readdirSync(upgradesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name));

  const plugins = [];
  for (const dir of dirs) {
    const entryPath = path.join(upgradesDir, dir.name, 'index.js');
    if (!fs.existsSync(entryPath)) continue;

    const mod = await import(pathToFileURL(entryPath).href);
    if (typeof mod.detect !== 'function') continue;

    plugins.push({
      id: mod.id || dir.name,
      name: mod.name || dir.name,
      targetVersion: mod.targetVersion || null,
      scriptsDir: mod.scriptsDir || path.join(upgradesDir, dir.name),
      detect: mod.detect,
      preflight: typeof mod.preflight === 'function' ? mod.preflight : null,
    });
  }

  return plugins;
}

export async function tableExists(client, tableName) {
  const res = await client.query('SELECT to_regclass($1) AS reg', [`public.${tableName}`]);
  return Boolean(res.rows[0]?.reg);
}

/**
 * 探测当前库命中的所有可选升级插件及其待执行脚本。
 * 断点续跑保护：若升级包已执行过部分脚本但尚无完成标记 `upgrade:<id>`，
 * 即使 detect() 的早期探针已满足，也强制视为未完成并继续执行剩余脚本。
 */
async function detectTriggeredUpgrades(client, appliedMap, enabledModules = null) {
  const plugins = await loadUpgradePlugins();
  const triggered = [];

  for (const plugin of plugins) {
    if (appliedMap.has(`upgrade:${plugin.id}`)) {
      continue;
    }

    const allScripts = await loadMigrationDefinitions(plugin.scriptsDir);
    const activeScripts = allScripts.filter((def) => isScopeEnabled(def.scope, enabledModules));
    const hasPartiallyExecuted = activeScripts.some((def) => appliedMap.has(def.id));
    const pendingScripts = activeScripts.filter((def) => !appliedMap.has(def.id));

    const needed = hasPartiallyExecuted || (await plugin.detect(client, appliedMap));
    if (!needed) continue;

    triggered.push({
      plugin,
      id: plugin.id,
      name: plugin.name,
      targetVersion: plugin.targetVersion,
      partiallyExecuted: hasPartiallyExecuted,
      scripts: pendingScripts,
    });
  }

  return triggered;
}

/**
 * 使用已有数据库连接收集完整迁移状态（避免在持锁期间二次向连接池申请连接导致死锁）
 */
async function collectMigrationStatusWithClient(client, options = {}) {
  const { enabledModules = null } = options;
  const incrementalDefs = await loadMigrationDefinitions(MIGRATIONS_DIR);

  const hasUsersTable = await tableExists(client, 'users');
  const hasMigrationsTable = await tableExists(client, MIGRATIONS_TABLE);
  const isEmptyDb = !hasUsersTable;

  const appliedMap = new Map();
  if (hasMigrationsTable) {
    const res = await client.query(
      `SELECT id, checksum, scope, app_version AS "appVersion", mode, duration_ms AS "durationMs", executed_at AS "executedAt"
       FROM "${MIGRATIONS_TABLE}"
       ORDER BY id ASC`
    );
    for (const row of res.rows) {
      appliedMap.set(row.id, row);
    }
  }

  const triggeredUpgrades = isEmptyDb
    ? []
    : await detectTriggeredUpgrades(client, appliedMap, enabledModules);

  const pendingUpgrades = triggeredUpgrades.map((u) => ({
    id: u.id,
    name: u.name,
    targetVersion: u.targetVersion,
    partiallyExecuted: u.partiallyExecuted,
    scripts: u.scripts.map((s) => ({
      id: s.id,
      filename: s.filename,
      kind: s.kind,
      scope: s.scope,
      version: s.version,
      description: s.description,
    })),
  }));

  const applied = [];
  const pending = [];
  const skippedByScope = [];
  const checksumMismatches = [];

  for (const def of incrementalDefs) {
    const enabled = isScopeEnabled(def.scope, enabledModules);
    const existing = appliedMap.get(def.id);

    if (existing) {
      applied.push({
        id: def.id,
        scope: def.scope,
        version: def.version,
        description: def.description,
        mode: existing.mode,
        durationMs: existing.durationMs,
        executedAt: existing.executedAt,
      });
      if (existing.checksum && existing.checksum !== def.checksum) {
        checksumMismatches.push({
          id: def.id,
          recorded: existing.checksum.slice(0, 12),
          current: def.checksum.slice(0, 12),
        });
      }
      continue;
    }

    if (!enabled) {
      skippedByScope.push({
        id: def.id,
        scope: def.scope,
        version: def.version,
        description: def.description,
      });
      continue;
    }

    pending.push({
      id: def.id,
      filename: def.filename,
      kind: def.kind,
      scope: def.scope,
      version: def.version,
      description: def.description,
    });
  }

  return {
    isEmptyDb,
    hasMigrationsTable,
    totalDefinitions: incrementalDefs.length,
    appliedMap,
    incrementalDefs,
    triggeredUpgrades,
    pendingUpgrades,
    applied,
    pending,
    skippedByScope,
    checksumMismatches,
  };
}

/**
 * 查询当前数据库迁移状态（只读，不修改任何表）
 * @param {import('pg').Pool} pgPool
 * @param {{ enabledModules?: Iterable<string>|null }} [options]
 */
export async function getMigrationStatus(pgPool, options = {}) {
  const client = await pgPool.connect();
  try {
    const full = await collectMigrationStatusWithClient(client, options);
    return {
      isEmptyDb: full.isEmptyDb,
      hasMigrationsTable: full.hasMigrationsTable,
      totalDefinitions: full.totalDefinitions,
      pendingUpgrades: full.pendingUpgrades,
      applied: full.applied,
      pending: full.pending,
      skippedByScope: full.skippedByScope,
      checksumMismatches: full.checksumMismatches,
    };
  } finally {
    client.release();
  }
}

/**
 * 通用体检 + 汇总命中的可选升级插件自带体检
 * @param {import('pg').PoolClient} client
 * @param {Array<{ plugin: object }>} triggeredUpgrades
 */
async function runPreflightChecks(client, triggeredUpgrades = []) {
  const warnings = [];
  const blockers = [];

  const verRes = await client.query('SHOW server_version_num');
  const versionNum = parseInt(verRes.rows[0]?.server_version_num || '0', 10);
  if (versionNum > 0 && versionNum < 140000) {
    warnings.push(`当前 PostgreSQL 版本偏低 (${versionNum})，建议使用 PostgreSQL 15+`);
  }

  for (const item of triggeredUpgrades) {
    if (typeof item.plugin?.preflight !== 'function') continue;
    const res = await item.plugin.preflight(client);
    if (Array.isArray(res?.warnings)) warnings.push(...res.warnings);
    if (Array.isArray(res?.blockers)) blockers.push(...res.blockers);
  }

  return { warnings, blockers };
}

/**
 * 全新空库异步执行 drizzle-kit push --force 建全量表（避免 spawnSync 阻塞事件循环）
 */
async function runDrizzlePushForEmptyDb(log) {
  log.info('[迁移] 检测到全新空数据库，正在使用 drizzle-kit push 初始化全量表结构...');
  const binPath = path.join(API_ROOT, 'node_modules', '.bin', 'drizzle-kit');
  const cmd = fs.existsSync(binPath) ? binPath : 'npx';
  const args = fs.existsSync(binPath) ? ['push', '--force'] : ['drizzle-kit', 'push', '--force'];

  await new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: API_ROOT,
      env: process.env,
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`drizzle-kit push 执行失败 (exit code ${code ?? 'unknown'})`));
      }
    });
  });
}

/**
 * 调用注入的 db:setup 回调并校验是否全部成功
 */
async function executeSetupHook(pgPool, onSetup, log) {
  if (typeof onSetup !== 'function') return;
  const res = await onSetup(pgPool, log);
  if (res && typeof res.failed === 'number' && res.failed > 0) {
    throw new Error(`数据库扩展与自定义索引初始化存在 ${res.failed} 项失败，请检查上述日志`);
  }
}

/**
 * 按序执行一批迁移定义（单条独立事务 + 写入 _nodebbs_migrations）
 */
async function executeMigrationBatch(client, definitions, log, labelPrefix = '迁移') {
  const executed = [];

  for (const def of definitions) {
    const startTime = Date.now();
    const label = def.description ? `${def.id} (${def.description})` : def.id;
    log.info(`[${labelPrefix}] → 执行 ${label}`);

    try {
      if (def.transactional) {
        await client.query('BEGIN');
      }

      if (def.kind === 'sql') {
        await client.query(def.sql);
      } else if (typeof def.up === 'function') {
        await def.up({ client, logger: log });
      } else {
        throw new Error(`JS 迁移 ${def.filename} 缺少导出的 up() 函数`);
      }

      const durationMs = Date.now() - startTime;
      await client.query(
        `INSERT INTO "${MIGRATIONS_TABLE}" (id, checksum, scope, app_version, mode, duration_ms)
         VALUES ($1, $2, $3, $4, 'executed', $5)
         ON CONFLICT (id) DO NOTHING`,
        [def.id, def.checksum, def.scope, def.version, durationMs]
      );

      if (def.transactional) {
        await client.query('COMMIT');
      }

      log.info(`[${labelPrefix}] ✓ 完成 ${def.id} (${durationMs}ms)`);
      executed.push({ id: def.id, durationMs });
    } catch (error) {
      if (def.transactional) {
        await client.query('ROLLBACK').catch(() => {});
      }
      const suffix = def.transactional ? '（已回滚当前事务）' : '（非事务迁移，请核查数据库状态）';
      throw new Error(`迁移 ${def.id} 执行失败${suffix}: ${error.message}`, {
        cause: error,
      });
    }
  }

  return executed;
}

/**
 * 执行数据库迁移（持 Advisory Lock 保证多实例安全互斥）
 * @param {import('pg').Pool} pgPool
 * @param {object} [options]
 * @param {boolean} [options.dryRun=false] - 仅预检与列出待迁移项，不写库
 * @param {boolean} [options.baseline=false] - 将当前所有增量迁移标记为 baseline（不执行 SQL）
 * @param {boolean} [options.runSetup=true] - 迁移完成后执行注入的 onSetup
 * @param {Function} [options.onSetup] - 可选的扩展与自定义索引初始化回调（由组合根注入）
 * @param {Iterable<string>|null} [options.enabledModules] - 已启用业务模块名集合
 * @param {object} [options.logger=console]
 */
export async function runMigrations(pgPool, options = {}) {
  const {
    dryRun = false,
    baseline = false,
    runSetup = true,
    onSetup = null,
    enabledModules = null,
    logger = console,
  } = options;
  const log = createLogger(logger);

  const lockClient = await pgPool.connect();
  let lockAcquired = false;

  try {
    await lockClient.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    lockAcquired = true;

    const status = await collectMigrationStatusWithClient(lockClient, { enabledModules });
    const { isEmptyDb, appliedMap, incrementalDefs, triggeredUpgrades } = status;

    // 1. 干跑/预检模式（全程复用 lockClient，绝不修改数据库）
    if (dryRun) {
      const preflight = isEmptyDb
        ? { warnings: [], blockers: [] }
        : await runPreflightChecks(lockClient, triggeredUpgrades);

      return {
        dryRun: true,
        isEmptyDb,
        appliedCount: status.applied.length,
        pendingUpgrades: status.pendingUpgrades,
        pending: status.pending,
        skippedByScope: status.skippedByScope,
        checksumMismatches: status.checksumMismatches,
        warnings: preflight.warnings,
        blockers: preflight.blockers,
        executed: [],
      };
    }

    // 2. 全新空库：直接全量建表 + 登记已有增量迁移为 baseline
    if (isEmptyDb && !baseline) {
      await runDrizzlePushForEmptyDb(log);
      await lockClient.query(CREATE_MIGRATIONS_TABLE_SQL);

      const baselined = [];
      for (const def of incrementalDefs) {
        if (!isScopeEnabled(def.scope, enabledModules)) continue;
        await lockClient.query(
          `INSERT INTO "${MIGRATIONS_TABLE}" (id, checksum, scope, app_version, mode, duration_ms)
           VALUES ($1, $2, $3, $4, 'baseline', 0)
           ON CONFLICT (id) DO NOTHING`,
          [def.id, def.checksum, def.scope, def.version]
        );
        baselined.push(def.id);
      }

      log.info(
        baselined.length > 0
          ? `[迁移] 全新空库初始化完成，已基线登记 ${baselined.length} 条增量迁移`
          : '[迁移] 全新空库初始化完成'
      );

      if (runSetup) {
        await executeSetupHook(pgPool, onSetup, log);
      }

      return {
        dryRun: false,
        isEmptyDb: true,
        baselined,
        executed: [],
        warnings: [],
        blockers: [],
      };
    }

    // 3. 确保追踪表存在
    await lockClient.query(CREATE_MIGRATIONS_TABLE_SQL);

    // 4. 仅打基线模式（如本地开发 db:push 后同步迁移记录）
    if (baseline) {
      const baselined = [];
      for (const def of incrementalDefs) {
        if (!isScopeEnabled(def.scope, enabledModules) || appliedMap.has(def.id)) continue;
        await lockClient.query(
          `INSERT INTO "${MIGRATIONS_TABLE}" (id, checksum, scope, app_version, mode, duration_ms)
           VALUES ($1, $2, $3, $4, 'baseline', 0)
           ON CONFLICT (id) DO NOTHING`,
          [def.id, def.checksum, def.scope, def.version]
        );
        baselined.push(def.id);
      }
      log.info(
        baselined.length > 0
          ? `[迁移] 基线同步完成，新登记 ${baselined.length} 条迁移记录`
          : '[迁移] 当前无待登记的增量迁移基线'
      );
      return {
        dryRun: false,
        isEmptyDb,
        baselined,
        executed: [],
        warnings: [],
        blockers: [],
      };
    }

    // 5. 执行体检
    const preflight = await runPreflightChecks(lockClient, triggeredUpgrades);
    for (const w of preflight.warnings) {
      log.warn(`[迁移预检] ⚠️  ${w}`);
    }
    if (preflight.blockers.length > 0) {
      const detail = preflight.blockers.map((b, i) => `${i + 1}. ${b}`).join('\n');
      throw new Error(`迁移预检未通过，已中止执行（数据库未改动）：\n${detail}`);
    }

    const executed = [];

    // 6. 执行命中的可选大版本升级插件
    for (const item of triggeredUpgrades) {
      if (item.scripts.length > 0) {
        log.info(`[${item.name}] 检测到待执行的升级包（共 ${item.scripts.length} 条脚本）...`);
        const ran = await executeMigrationBatch(lockClient, item.scripts, log, item.id);
        executed.push(...ran);
      }

      // 所有脚本成功后再登记升级包完成标记，后续不再重复触发
      await lockClient.query(
        `INSERT INTO "${MIGRATIONS_TABLE}" (id, checksum, scope, app_version, mode, duration_ms)
         VALUES ($1, $2, 'core', $3, 'executed', 0)
         ON CONFLICT (id) DO NOTHING`,
        [`upgrade:${item.id}`, `upgrade:${item.id}`, item.targetVersion]
      );
      log.info(`[${item.name}] 升级包执行完成`);
    }

    // 7. 执行常规增量迁移（src/db/migrations/）
    const toRun = incrementalDefs.filter(
      (def) => isScopeEnabled(def.scope, enabledModules) && !appliedMap.has(def.id)
    );

    if (toRun.length > 0) {
      log.info(`[迁移] 发现 ${toRun.length} 条增量迁移，开始按序执行...`);
      const ranInc = await executeMigrationBatch(lockClient, toRun, log, '迁移');
      executed.push(...ranInc);
    } else if (executed.length === 0) {
      log.info('[迁移] 数据库已是最新版本，无需执行迁移');
    }

    if (runSetup) {
      await executeSetupHook(pgPool, onSetup, log);
    }

    if (executed.length > 0) {
      log.info(`[迁移] 全部 ${executed.length} 条迁移执行完成`);
    }

    return {
      dryRun: false,
      isEmptyDb: false,
      executed,
      warnings: preflight.warnings,
      blockers: [],
    };
  } finally {
    if (lockAcquired) {
      await lockClient.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]).catch(() => {});
    }
    lockClient.release();
  }
}

/**
 * API 启动前迁移完整性护栏
 * - 默认行为：仅在检测到空库、命中可选升级插件或存在待执行增量迁移时阻断启动并给出指引
 * - 二开项目若无待执行增量迁移（且未命中任何旧版升级插件），直接放行，零打扰
 * - AUTO_MIGRATE=true：自动在 Advisory Lock 保护下完成迁移
 * - SKIP_MIGRATION_CHECK=true：仅记录告警后放行（紧急排障用）
 *
 * @param {import('pg').Pool} pgPool
 * @param {object} [logger]
 * @param {{ enabledModules?: Iterable<string>|null, onSetup?: Function|null }} [options]
 */
export async function checkPendingMigrationsOnStartup(pgPool, logger = console, options = {}) {
  const log = createLogger(logger);

  if (env.db.skipMigrationCheck) {
    log.warn('[数据库] 已设置 SKIP_MIGRATION_CHECK=true，跳过启动前迁移状态检查');
    return;
  }

  const status = await getMigrationStatus(pgPool, options);

  if (status.checksumMismatches.length > 0) {
    const names = status.checksumMismatches.map((m) => m.id).join(', ');
    log.warn(`[数据库] 检测到已执行迁移文件校验和变化（不影响运行，请注意版本核对）: ${names}`);
  }

  const hasPendingUpgrades = status.pendingUpgrades.length > 0;
  const hasPendingIncremental = status.pending.length > 0;

  if (!status.isEmptyDb && !hasPendingUpgrades && !hasPendingIncremental) {
    return;
  }

  if (env.db.autoMigrate) {
    log.info(
      status.isEmptyDb
        ? '[数据库] AUTO_MIGRATE=true，正在自动初始化空数据库...'
        : '[数据库] AUTO_MIGRATE=true，正在自动执行待处理的数据库迁移...'
    );
    await runMigrations(pgPool, {
      logger: log,
      enabledModules: options.enabledModules,
      onSetup: options.onSetup,
    });
    return;
  }

  if (status.isEmptyDb) {
    const msg =
      '数据库尚未初始化（未检测到核心表）。请先执行迁移后再启动服务：\n' +
      '  • CLI / Docker 部署：nodebbs db migrate\n' +
      '  • 源码部署：pnpm --filter nodebbs-api db:migrate\n' +
      '  • 若需容器启动自动迁移，可设置环境变量 AUTO_MIGRATE=true';
    log.error(`❌ ${msg}`);
    throw new Error(msg);
  }

  const lines = [];
  for (const u of status.pendingUpgrades) {
    const tag = u.partiallyExecuted ? '升级包·续跑' : '升级包';
    lines.push(`  - [${tag}] ${u.name}（剩余 ${u.scripts.length} 条脚本）`);
  }
  for (const m of status.pending) {
    lines.push(`  - [增量] ${m.id}`);
  }

  const msg =
    `检测到待执行的数据库迁移，已阻止服务带病启动：\n` +
    `${lines.join('\n')}\n` +
    '请先备份数据库并执行迁移后再启动服务：\n' +
    '  • CLI / Docker 部署：nodebbs upgrade（自动备份并迁移）或 nodebbs db migrate\n' +
    '  • 源码部署：pnpm --filter nodebbs-api db:migrate\n' +
    '  • 若需容器启动自动迁移，可设置环境变量 AUTO_MIGRATE=true';
  log.error(`❌ ${msg}`);
  throw new Error(msg);
}
