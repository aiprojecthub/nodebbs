#!/usr/bin/env node
/**
 * NodeBBS 版本发布脚本（macOS / Linux）
 *
 * 从当前开发分支名推导版本号（dev/x.y.z 或 dev/x.y.z-rc.1），执行发布前门禁校验，
 * 同步更新仓库内所有 package.json，合入 main（正式版）并原子推送附注 tag 以触发 CI 构建。
 *
 * 用法：
 *   pnpm release [选项]
 *   node scripts/release.mjs [选项]
 *
 * 选项：
 *   --dry-run         预演模式：执行全部前置检查并展示发布摘要，不修改文件或 Git 状态
 *   --skip-build      跳过 pnpm build 检查（仍执行 ext:check 与 theme:check）
 *   --skip-checks     跳过全部质量门禁检查（ext:check / theme:check / build）
 *   --no-ff           正式版合入 main 时创建显式合并提交（默认 --ff-only 保持线性历史）
 *   --delete-branch   正式版发布完成后删除已合并的本地开发分支
 *   -y, --yes         跳过交互确认
 *   -h, --help        显示帮助信息
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const PACKAGE_FILES = [
  'package.json',
  'apps/api/package.json',
  'apps/web/package.json',
];

const MAIN_BRANCH = 'main';
const REMOTE = 'origin';
const MAX_SHOWN_COMMITS = 25;

// SemVer 2.0.0（不含 +build 元数据，兼容 Docker 镜像标签）
const SEMVER_PATTERN =
  '(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)(?:-(?:0|[1-9]\\d*|\\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\\.(?:0|[1-9]\\d*|\\d*[a-zA-Z-][0-9a-zA-Z-]*))*)?';
const SEMVER_REGEX = new RegExp(`^${SEMVER_PATTERN}$`);
const BRANCH_REGEX = new RegExp(`^dev/(${SEMVER_PATTERN})$`);

function printHelp() {
  console.log(`
🚀 NodeBBS 版本发布工具

用法：
  pnpm release [选项]

规则：
  • 正式版本：在 dev/x.y.z 分支执行 → 更新版本、合入 ${MAIN_BRANCH}、打附注 tag 并原子推送
  • 预发布版：在 dev/x.y.z-rc.1 等分支执行 → 更新版本、在当前分支打附注 tag 并原子推送（不合入 ${MAIN_BRANCH}，CI 不覆盖 latest）

选项：
  --dry-run         预演模式：跑完所有前置检查并打印发布摘要，不修改任何文件或 Git 状态
  --skip-build      跳过 pnpm build 检查（仍会执行 ext:check / theme:check）
  --skip-checks     跳过全部发布前检查（ext:check / theme:check / build）
  --no-ff           合入 ${MAIN_BRANCH} 时保留合并提交（默认使用 --ff-only）
  --delete-branch   正式版发布完成后删除已合并的本地开发分支
  -y, --yes         跳过交互确认
  -h, --help        显示此帮助信息
`);
}

function parseArgs(argv) {
  const options = {
    dryRun: false,
    skipBuild: false,
    skipChecks: false,
    noFf: false,
    deleteBranch: false,
    yes: false,
    help: false,
  };

  for (const arg of argv) {
    if (arg === '--') continue;
    switch (arg) {
      case '--dry-run':
        options.dryRun = true;
        break;
      case '--skip-build':
        options.skipBuild = true;
        break;
      case '--skip-checks':
        options.skipChecks = true;
        break;
      case '--no-ff':
        options.noFf = true;
        break;
      case '--delete-branch':
        options.deleteBranch = true;
        break;
      case '-y':
      case '--yes':
        options.yes = true;
        break;
      case '-h':
      case '--help':
        options.help = true;
        break;
      default:
        throw new Error(`未知参数: ${arg}（使用 --help 查看支持的选项）`);
    }
  }

  return options;
}

/** 统一命令执行器 */
function execCommand(cmd, args, { capture = true, allowFail = false } = {}) {
  const result = spawnSync(cmd, args, {
    cwd: ROOT,
    encoding: capture ? 'utf8' : undefined,
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });

  if (result.error) {
    throw new Error(`执行命令失败: ${cmd} ${args.join(' ')} — ${result.error.message}`);
  }

  const stdout = capture ? (result.stdout || '').trimEnd() : '';
  const stderr = capture ? (result.stderr || '').trimEnd() : '';

  if (result.status !== 0 && !allowFail) {
    const detail = capture ? (stderr || stdout).trim() : '';
    throw new Error(
      `命令执行失败 (exit ${result.status}): ${cmd} ${args.join(' ')}${detail ? `\n${detail}` : ''}`,
    );
  }

  return {
    ok: result.status === 0,
    status: result.status,
    stdout,
    stderr,
  };
}

function git(args, opts = {}) {
  return execCommand('git', args, opts);
}

/** 严格按 SemVer 2.0.0 比较两个合法版本号（返回值 >0 表示 a > b） */
function compareSemver(a, b) {
  if (!SEMVER_REGEX.test(a) || !SEMVER_REGEX.test(b)) {
    throw new Error(`无效的 SemVer 版本号比较: "${a}" vs "${b}"`);
  }

  const parse = (v) => {
    const [core, ...preParts] = v.split('-');
    const [major, minor, patch] = core.split('.').map(Number);
    const prerelease = preParts.length > 0 ? preParts.join('-').split('.') : [];
    return { major, minor, patch, prerelease };
  };

  const pa = parse(a);
  const pb = parse(b);

  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] !== pb[key]) return pa[key] - pb[key];
  }

  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;

  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i += 1) {
    const ia = pa.prerelease[i];
    const ib = pb.prerelease[i];
    if (ia === undefined) return -1;
    if (ib === undefined) return 1;
    if (ia === ib) continue;

    const numA = /^\d+$/.test(ia);
    const numB = /^\d+$/.test(ib);
    if (numA && numB) return Number(ia) - Number(ib);
    if (numA) return -1;
    if (numB) return 1;
    return ia < ib ? -1 : 1;
  }

  return 0;
}

function readPackageFile(relPath) {
  const absPath = path.join(ROOT, relPath);
  if (!fs.existsSync(absPath)) {
    throw new Error(`找不到版本文件: ${relPath}`);
  }
  const raw = fs.readFileSync(absPath, 'utf8');
  let data;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    throw new Error(`解析 JSON 失败 (${relPath}): ${err.message}`);
  }
  if (typeof data.version !== 'string' || !SEMVER_REGEX.test(data.version)) {
    throw new Error(`${relPath} 的 version 字段不是合法 SemVer: "${data.version}"`);
  }
  return { absPath, relPath, raw, data };
}

function writePackageVersion(pkgFile, nextVersion) {
  const hasTrailingNewline = pkgFile.raw.endsWith('\n');
  const updated = { ...pkgFile.data, version: nextVersion };
  const content = `${JSON.stringify(updated, null, 2)}${hasTrailingNewline ? '\n' : ''}`;
  fs.writeFileSync(pkgFile.absPath, content, 'utf8');
}

function assertCleanWorktree(context = '发布前') {
  const statusOutput = git(['status', '--porcelain']).stdout;
  if (statusOutput) {
    throw new Error(
      `${context}工作区存在未提交或未跟踪的变更，请先提交或清理：\n${statusOutput
        .split('\n')
        .map((line) => `   ${line}`)
        .join('\n')}`,
    );
  }
}

function parseLsRemoteSha(output) {
  if (!output) return null;
  const firstLine = output.split('\n')[0];
  return firstLine ? firstLine.split(/\s+/)[0] : null;
}

function getRepoWebUrl(rootPkg) {
  const rawUrl = typeof rootPkg.repository === 'string'
    ? rootPkg.repository
    : rootPkg.repository?.url;
  if (!rawUrl) return null;
  return rawUrl
    .replace(/^git\+/, '')
    .replace(/\.git$/, '')
    .replace(/^git@github\.com:/, 'https://github.com/');
}

async function confirmPrompt(question) {
  if (!process.stdin.isTTY) {
    throw new Error('当前为非交互终端，请传入 --yes (-y) 确认发布，或使用 --dry-run 预演');
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(question);
    return /^[Yy]$/.test(answer.trim());
  } finally {
    rl.close();
  }
}

function getCommitsSinceLastTag() {
  const latestTag = git(['describe', '--tags', '--abbrev=0'], { allowFail: true });
  const range = latestTag.ok && latestTag.stdout ? `${latestTag.stdout}..HEAD` : 'HEAD';
  const log = git(['log', range, '--oneline', '--no-decorate'], { allowFail: true });
  const commits = log.ok && log.stdout ? log.stdout.split('\n').filter(Boolean) : [];
  return {
    baseTag: latestTag.ok ? latestTag.stdout : null,
    commits,
  };
}

/** 阶段 1：校验仓库、分支、工作区与 package.json 版本，构建发布计划 */
function buildReleasePlan(options) {
  const toplevel = git(['rev-parse', '--show-toplevel']).stdout;
  if (fs.realpathSync(toplevel) !== fs.realpathSync(ROOT)) {
    throw new Error(`脚本所在目录与 Git 仓库根目录不一致: ${toplevel}`);
  }

  const branch = git(['branch', '--show-current']).stdout;
  if (!branch) {
    throw new Error('当前处于 detached HEAD 状态，请先切换到 dev/<version> 分支');
  }

  const branchMatch = branch.match(BRANCH_REGEX);
  if (!branchMatch) {
    throw new Error(
      `无效的发布分支名: "${branch}"\n   请确保分支名格式为 dev/x.y.z（正式版）或 dev/x.y.z-rc.1（预发布版）`,
    );
  }

  assertCleanWorktree('发布前');

  const version = branchMatch[1];
  const isPrerelease = version.includes('-');
  const pkgFiles = PACKAGE_FILES.map(readPackageFile);
  const distinctVersions = new Set(pkgFiles.map((f) => f.data.version));

  if (distinctVersions.size > 1) {
    console.warn('⚠️  当前各 package.json 版本号不一致：');
    for (const f of pkgFiles) {
      console.warn(`   - ${f.relPath}: ${f.data.version}`);
    }
    console.warn('');
  }

  if (distinctVersions.size === 1 && pkgFiles[0].data.version === version) {
    throw new Error(`所有 package.json 版本号已是 ${version}，请确认是否重复发布或忘记切分支`);
  }

  // 目标版本必须严格高于所有子包当前版本，避免静默降级
  for (const f of pkgFiles) {
    if (compareSemver(version, f.data.version) <= 0) {
      throw new Error(`目标版本 ${version} 必须高于 ${f.relPath} 当前版本 ${f.data.version}`);
    }
  }

  const plan = {
    branch,
    version,
    tag: `v${version}`,
    isPrerelease,
    mergeToMain: !isPrerelease,
    targetBranch: isPrerelease ? branch : MAIN_BRANCH,
    currentVersion: pkgFiles[0].data.version,
    modeLabel: isPrerelease
      ? `预发布版（不合入 ${MAIN_BRANCH}，不覆盖 latest）`
      : `正式版（合入 ${MAIN_BRANCH}，覆盖 latest）`,
    mergeStrategyLabel: options.noFf ? '--no-ff（创建合并提交）' : '--ff-only（线性历史）',
    originalMainSha: null,
  };

  return { plan, pkgFiles };
}

/** 阶段 2：校验远端连接、Tag 唯一性、目标分支同步与可合并性（--dry-run 下零修改本地 refs） */
function verifyRemoteAndMergeState(plan, options) {
  const remoteCheck = git(['remote', 'get-url', REMOTE], { allowFail: true });
  if (!remoteCheck.ok) {
    throw new Error(`未配置远端仓库 "${REMOTE}"`);
  }

  console.log(`📡 检查远端 ${REMOTE} 的 Tag 与分支状态...`);

  // 先查本地 tag，再用只读 ls-remote 查远端 tag（避免 fetch --tags 混淆来源或污染 dry-run）
  const localTagExists = git(['rev-parse', '--verify', '--quiet', `refs/tags/${plan.tag}`], {
    allowFail: true,
  }).ok;
  if (localTagExists) {
    throw new Error(`本地已存在 tag: ${plan.tag}`);
  }

  const remoteTagCheck = git(['ls-remote', '--tags', REMOTE, `refs/tags/${plan.tag}`]);
  if (remoteTagCheck.stdout) {
    throw new Error(`远端 ${REMOTE} 已存在 tag: ${plan.tag}`);
  }

  if (!plan.mergeToMain) {
    // 预发布版：若远端已存在同名分支，预检是否会 non-fast-forward
    const remoteBranchOut = git(['ls-remote', '--heads', REMOTE, `refs/heads/${plan.branch}`]).stdout;
    const remoteBranchSha = parseLsRemoteSha(remoteBranchOut);
    if (remoteBranchSha) {
      const hasCommit = git(['cat-file', '-e', `${remoteBranchSha}^{commit}`], { allowFail: true }).ok;
      const isAncestor = hasCommit
        && git(['merge-base', '--is-ancestor', remoteBranchSha, 'HEAD'], { allowFail: true }).ok;
      if (!isAncestor) {
        throw new Error(
          `远端 ${REMOTE}/${plan.branch} 存在本地未包含的提交 (${remoteBranchSha.slice(0, 7)})，请先拉取合并后再发布`,
        );
      }
    }
    return;
  }

  // 正式版：校验本地 main 与远端 main 状态
  const localMainExists = git(['show-ref', '--verify', '--quiet', `refs/heads/${MAIN_BRANCH}`], {
    allowFail: true,
  }).ok;
  if (!localMainExists) {
    throw new Error(`本地不存在 ${MAIN_BRANCH} 分支，请先拉取 ${MAIN_BRANCH} 分支`);
  }

  plan.originalMainSha = git(['rev-parse', MAIN_BRANCH]).stdout;

  const remoteMainOut = git(['ls-remote', '--heads', REMOTE, `refs/heads/${MAIN_BRANCH}`]).stdout;
  const remoteMainSha = parseLsRemoteSha(remoteMainOut);
  if (!remoteMainSha) {
    throw new Error(`远端 ${REMOTE} 不存在 ${MAIN_BRANCH} 分支`);
  }

  const remoteMainExistsLocally = git(['cat-file', '-e', `${remoteMainSha}^{commit}`], {
    allowFail: true,
  }).ok;

  if (!remoteMainExistsLocally) {
    if (options.dryRun) {
      throw new Error(
        `远端 ${REMOTE}/${MAIN_BRANCH} 存在本地尚未拉取的提交 (${remoteMainSha.slice(0, 7)})，请先执行 git fetch ${REMOTE} ${MAIN_BRANCH} 并同步分支`,
      );
    }
    git(['fetch', '--no-tags', REMOTE, MAIN_BRANCH]);
  }

  // 防止本地 main 有未推送的游离提交被顺带推出去
  const localMainSynced = git(['merge-base', '--is-ancestor', MAIN_BRANCH, remoteMainSha], {
    allowFail: true,
  }).ok;
  if (!localMainSynced) {
    throw new Error(
      `本地 ${MAIN_BRANCH} 分支领先或分叉于 ${REMOTE}/${MAIN_BRANCH}，请先处理本地 ${MAIN_BRANCH} 后再发布`,
    );
  }

  const branchContainsMain = git(['merge-base', '--is-ancestor', remoteMainSha, 'HEAD'], {
    allowFail: true,
  }).ok;

  if (!branchContainsMain) {
    if (!options.noFf) {
      throw new Error(
        `当前分支 ${plan.branch} 落后于 ${REMOTE}/${MAIN_BRANCH}，无法使用 --ff-only 合并。\n   请先同步 ${REMOTE}/${MAIN_BRANCH}，或传入 --no-ff。`,
      );
    }

    // --no-ff 预检 1：若 main 在分叉后修改过任一 package.json，随后改写版本再合并必然冲突
    const mergeBase = git(['merge-base', remoteMainSha, 'HEAD']).stdout;
    const touchedPkgFiles = git(
      ['diff', '--name-only', `${mergeBase}..${remoteMainSha}`, '--', ...PACKAGE_FILES],
    ).stdout;
    if (touchedPkgFiles) {
      throw new Error(
        `${REMOTE}/${MAIN_BRANCH} 在分叉后已修改过版本文件（${touchedPkgFiles.split('\n').join(', ')}），直接改版本号后 --no-ff 合并必然冲突。\n   请先将 ${REMOTE}/${MAIN_BRANCH} 合并或 rebase 到 ${plan.branch} 后再发布。`,
      );
    }

    // --no-ff 预检 2：不改工作区预检其余文件冲突（Git >= 2.38 支持 --write-tree）
    const mergeTree = git(['merge-tree', '--write-tree', remoteMainSha, 'HEAD'], { allowFail: true });
    if (mergeTree.status === 1) {
      throw new Error(
        `预检发现 ${plan.branch} 与 ${REMOTE}/${MAIN_BRANCH} 存在合并冲突，请先在开发分支解决冲突后再发布`,
      );
    }
    if (!mergeTree.ok) {
      console.warn('⚠️  当前 Git 版本不支持 merge-tree --write-tree 预检，已跳过冲突预检');
    }
  }
}

/** 阶段 3：执行发布前质量门禁 */
function runQualityGates(options) {
  if (options.skipChecks) {
    console.log('⏭️  已跳过全部质量门禁检查（--skip-checks）\n');
    return;
  }

  console.log('\n🧪 执行发布前质量门禁...');
  console.log('  ▸ pnpm ext:check');
  execCommand('pnpm', ['ext:check'], { capture: false });

  console.log('  ▸ pnpm theme:check');
  execCommand('pnpm', ['theme:check'], { capture: false });

  if (options.skipBuild) {
    console.log('  ⏭️  已跳过 pnpm build（--skip-build）');
  } else {
    console.log('  ▸ pnpm build');
    execCommand('pnpm', ['build'], { capture: false });
  }

  // 防止构建脚本意外修改或遗留文件污染后续发布提交
  assertCleanWorktree('质量门禁执行后');
  console.log('');
}

/** 阶段 4：打印发布摘要 */
function printReleaseSummary(plan) {
  const { baseTag, commits } = getCommitsSinceLastTag();

  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  发布类型 : ${plan.modeLabel}`);
  console.log(`  当前分支 : ${plan.branch}`);
  console.log(`  版本变更 : ${plan.currentVersion} → ${plan.version}`);
  console.log(`  目标 Tag : ${plan.tag} (annotated)`);
  if (plan.mergeToMain) {
    console.log(`  合并策略 : ${plan.mergeStrategyLabel}`);
  }
  console.log(`  更新文件 : ${PACKAGE_FILES.join(', ')}`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  if (commits.length > 0) {
    console.log(`\n📝 自 ${baseTag || '仓库初始'} 以来的提交 (${commits.length} 条)：`);
    for (const line of commits.slice(0, MAX_SHOWN_COMMITS)) {
      console.log(`   ${line}`);
    }
    if (commits.length > MAX_SHOWN_COMMITS) {
      console.log(`   ... 其余 ${commits.length - MAX_SHOWN_COMMITS} 条已省略`);
    }
  } else {
    console.log(`\n⚠️  自 ${baseTag || '上次标记'} 以来没有新提交`);
  }
  console.log('');
}

function printRecoveryGuide(state, plan) {
  console.error('\n⚠️  发布在中途失败，本地仓库已有部分变更，请按以下指引排查或回滚：\n');

  if (state.tagCreated && !state.pushed) {
    console.error('  若是网络问题导致推送失败，可直接重试推送：');
    console.error(`    git push --atomic ${REMOTE} ${plan.targetBranch} ${plan.tag}\n`);
  }

  console.error('  如需撤销本次本地发布变更，可依次执行：');

  if (state.mergeStarted && git(['rev-parse', '--verify', '--quiet', 'MERGE_HEAD'], { allowFail: true }).ok) {
    console.error('    git merge --abort');
  }
  if (state.tagCreated) {
    console.error(`    git tag -d ${plan.tag}`);
  }
  if ((state.mergedToMain || state.checkedOutMain) && plan.originalMainSha) {
    console.error(`    git checkout ${MAIN_BRANCH} && git reset --hard ${plan.originalMainSha}`);
  }
  if (state.committedOnBranch && state.originalBranchSha) {
    console.error(`    git checkout ${plan.branch} && git reset --hard ${state.originalBranchSha}`);
  } else if (state.filesModified) {
    console.error(`    git reset HEAD -- ${PACKAGE_FILES.join(' ')}`);
    console.error(`    git checkout -- ${PACKAGE_FILES.join(' ')}`);
  }
  console.error('');
}

/** 阶段 5：执行版本更新、提交、合并（正式版）、打标与原子推送 */
function executeRelease(plan, pkgFiles, options) {
  const state = {
    originalBranchSha: git(['rev-parse', 'HEAD']).stdout,
    filesModified: false,
    committedOnBranch: false,
    checkedOutMain: false,
    mergeStarted: false,
    mergedToMain: false,
    tagCreated: false,
    pushed: false,
  };

  try {
    console.log(`\n📦 更新版本号至 ${plan.version}...`);
    state.filesModified = true;
    for (const pkgFile of pkgFiles) {
      writePackageVersion(pkgFile, plan.version);
    }

    git(['add', '--', ...PACKAGE_FILES]);
    git(['commit', '-m', `chore: release ${plan.tag}`]);
    state.committedOnBranch = true;

    if (plan.mergeToMain) {
      console.log(`🔀 切换到 ${MAIN_BRANCH} 并合并 ${plan.branch}...`);
      git(['checkout', MAIN_BRANCH]);
      state.checkedOutMain = true;

      git(['pull', '--ff-only', '--no-tags', REMOTE, MAIN_BRANCH]);

      state.mergeStarted = true;
      if (options.noFf) {
        git(['merge', '--no-ff', plan.branch, '-m', `Merge branch '${plan.branch}' for release ${plan.tag}`]);
      } else {
        git(['merge', '--ff-only', plan.branch]);
      }
      state.mergeStarted = false;
      state.mergedToMain = true;
    }

    console.log(`🏷️  在 ${plan.targetBranch} 创建附注标签 ${plan.tag}...`);
    git(['tag', '-a', plan.tag, '-m', `Release ${plan.tag}`]);
    state.tagCreated = true;

    console.log(`📤 原子推送 ${plan.targetBranch} 与 ${plan.tag} 到 ${REMOTE}...`);
    execCommand('git', ['push', '--atomic', REMOTE, plan.targetBranch, plan.tag], { capture: false });
    state.pushed = true;
  } catch (err) {
    console.error(`\n❌ ${err.message}`);
    if (
      state.filesModified
      || state.committedOnBranch
      || state.checkedOutMain
      || state.mergeStarted
      || state.mergedToMain
      || state.tagCreated
    ) {
      printRecoveryGuide(state, plan);
    }
    return false;
  }

  return true;
}

/** 阶段 6：发布成功后的清理与引导（此阶段异常不触发回滚提示） */
function finalizeRelease(plan, rootPkg, options) {
  let branchDeleted = false;
  if (plan.mergeToMain && options.deleteBranch) {
    console.log(`🧹 删除已合并的本地分支 ${plan.branch}...`);
    const res = git(['branch', '-d', plan.branch], { allowFail: true });
    if (res.ok) {
      branchDeleted = true;
    } else {
      console.warn(`⚠️  发布已成功，但删除本地分支 ${plan.branch} 失败：${res.stderr || res.stdout}`);
    }
  }

  console.log(`\n✅ ${plan.tag} 发布完成！`);

  const repoUrl = getRepoWebUrl(rootPkg);
  if (repoUrl) {
    console.log(`   • CI 构建进度 : ${repoUrl}/actions`);
    console.log(`   • 创建 Release: ${repoUrl}/releases/new?tag=${encodeURIComponent(plan.tag)}`);
  }

  if (plan.mergeToMain) {
    console.log(`\n💡 当前位于 ${MAIN_BRANCH} 分支：`);
    if (!branchDeleted) {
      console.log(`   • 清理已发布本地分支: git branch -d ${plan.branch}`);
    }
    const remoteBranchExists = git(['ls-remote', '--heads', REMOTE, `refs/heads/${plan.branch}`], {
      allowFail: true,
    }).stdout;
    if (remoteBranchExists) {
      console.log(`   • 清理远端开发分支  : git push ${REMOTE} --delete ${plan.branch}`);
    }
    console.log('   • 开启下个版本开发  : git checkout -b dev/<next-version>');
  }
  console.log('');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  console.log(`\n🚀 NodeBBS 版本发布检查${options.dryRun ? '（Dry-Run 预演）' : ''}\n`);

  const { plan, pkgFiles } = buildReleasePlan(options);
  verifyRemoteAndMergeState(plan, options);
  runQualityGates(options);
  printReleaseSummary(plan);

  if (options.dryRun) {
    console.log('✅ Dry-run 完成：以上检查全部通过，未修改任何文件或 Git 状态。\n');
    return;
  }

  if (!options.yes) {
    const confirmed = await confirmPrompt(`确认发布 ${plan.tag}? (y/N) `);
    if (!confirmed) {
      console.log('已取消发布');
      return;
    }
  }

  const ok = executeRelease(plan, pkgFiles, options);
  if (!ok) {
    process.exitCode = 1;
    return;
  }

  finalizeRelease(plan, pkgFiles[0].data, options);
}

main().catch((err) => {
  console.error(`\n❌ ${err.message}\n`);
  process.exit(1);
});
