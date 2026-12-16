/**
 * NodeBBS 数据库迁移命令行入口
 *
 * 用法：
 *   pnpm --filter nodebbs-api db:migrate               # 执行全部待迁移脚本（自动识别空库 / 可选升级包 / 增量迁移）+ db:setup
 *   pnpm --filter nodebbs-api db:migrate --status      # 查看迁移状态（只读）
 *   pnpm --filter nodebbs-api db:migrate --dry-run     # 预检脏数据并列出待执行迁移（只读）
 *   pnpm --filter nodebbs-api db:migrate --baseline    # 将当前增量迁移标记为 baseline（不执行 SQL）
 *   pnpm --filter nodebbs-api db:migrate --no-setup    # 跳过 db:setup
 *   pnpm --filter nodebbs-api db:migrate --json        # 以 JSON 格式输出（供 CLI 集成调用）
 */
import chalk from 'chalk';
import { pool } from '../db/index.js';
import { getMigrationStatus, runMigrations } from '../db/migrator.js';
import { modules } from '../modules/index.js';
import { runDbSetup } from './db-setup.js';

const enabledModules = modules
  .map((mod) => (mod?.[Symbol.for('fastify.display-name')] || mod?.name || '').replace(/-module$/, ''))
  .filter(Boolean);

const args = new Set(process.argv.slice(2));
const isStatus = args.has('--status');
const isDryRun = args.has('--dry-run') || args.has('--check');
const isBaseline = args.has('--baseline');
const noSetup = args.has('--no-setup');
const isJson = args.has('--json');

async function main() {
  if (isStatus) {
    const status = await getMigrationStatus(pool, { enabledModules });
    if (isJson) {
      console.log(JSON.stringify(status, null, 2));
      return;
    }

    console.log(chalk.bold('\n📦 NodeBBS 数据库迁移状态\n'));
    const dbStateLabel = status.isEmptyDb
      ? chalk.yellow('全新空库（尚未初始化）')
      : status.pendingUpgrades.length > 0
        ? chalk.yellow(`历史存量库（命中 ${status.pendingUpgrades.length} 个升级包）`)
        : chalk.green('表结构就绪');

    console.log(`  数据库状态: ${dbStateLabel}`);
    console.log(`  已执行增量迁移: ${chalk.green(status.applied.length)}`);
    console.log(
      `  待执行增量迁移: ${status.pending.length > 0 ? chalk.yellow(status.pending.length) : chalk.green(0)}`
    );
    if (status.skippedByScope.length > 0) {
      console.log(`  按扩展跳过: ${chalk.dim(status.skippedByScope.length)}`);
    }

    for (const u of status.pendingUpgrades) {
      console.log(chalk.yellow(`\n待执行升级包 [${u.name}] (${u.scripts.length} 条):`));
      for (const item of u.scripts) {
        console.log(
          `  • ${item.id} ${chalk.dim(`[${item.scope}]`)} ${item.description || ''}`
        );
      }
    }

    if (status.pending.length > 0) {
      console.log(chalk.yellow('\n待执行增量迁移:'));
      for (const item of status.pending) {
        console.log(
          `  • ${item.id} ${chalk.dim(`[${item.scope}${item.version ? ` · v${item.version}` : ''}]`)} ${item.description || ''}`
        );
      }
    }

    if (status.checksumMismatches.length > 0) {
      console.log(chalk.yellow('\n⚠️  校验和变化:'));
      for (const m of status.checksumMismatches) {
        console.log(`  • ${m.id} (库中: ${m.recorded} / 当前: ${m.current})`);
      }
    }
    console.log('');
    return;
  }

  const logger = isJson
    ? { info: () => {}, warn: () => {}, error: () => {} }
    : console;

  const result = await runMigrations(pool, {
    dryRun: isDryRun,
    baseline: isBaseline,
    runSetup: !noSetup,
    onSetup: runDbSetup,
    enabledModules,
    logger,
  });

  if (isJson) {
    console.log(JSON.stringify(result, null, 2));
    if (result.blockers?.length > 0) {
      process.exitCode = 2;
    }
    return;
  }

  if (isDryRun) {
    console.log(chalk.bold('\n🔍 NodeBBS 数据库迁移预检结果（未修改数据库）\n'));
    if (result.isEmptyDb) {
      console.log(chalk.cyan('  • 检测到全新空库：执行迁移时将自动初始化全量表结构并登记基线。'));
    } else if (result.pendingUpgrades.length === 0 && result.pending.length === 0) {
      console.log(chalk.green('  ✅ 数据库已是最新状态，无待执行迁移。'));
    } else {
      for (const u of result.pendingUpgrades) {
        console.log(chalk.yellow(`  待执行升级包 [${u.name}] (${u.scripts.length}):`));
        for (const item of u.scripts) {
          console.log(`    - ${item.id} ${chalk.dim(`[${item.scope}]`)} ${item.description || ''}`);
        }
      }
      if (result.pending.length > 0) {
        console.log(chalk.yellow(`  待执行增量迁移 (${result.pending.length}):`));
        for (const item of result.pending) {
          console.log(`    - ${item.id} ${chalk.dim(`[${item.scope}]`)} ${item.description || ''}`);
        }
      }
    }

    if (result.warnings.length > 0) {
      console.log(chalk.yellow('\n  ⚠️  自动修复提示:'));
      for (const w of result.warnings) {
        console.log(`    - ${w}`);
      }
    }

    if (result.blockers.length > 0) {
      console.log(chalk.red('\n  ❌ 阻断项（需人工处理后再迁移）:'));
      for (const b of result.blockers) {
        console.log(`    - ${b}`);
      }
      process.exitCode = 2;
    } else {
      console.log(chalk.green('\n  ✅ 预检通过，可以安全执行迁移。\n'));
    }
  }
}

main()
  .catch((error) => {
    if (isJson) {
      console.error(JSON.stringify({ error: error.message }));
    } else {
      console.error(chalk.red(`\n❌ 迁移失败: ${error.message}\n`));
    }
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end().catch(() => {});
  });
