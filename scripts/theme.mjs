#!/usr/bin/env node
/**
 * NodeBBS 源码级论坛主题脚手架与 Swizzling 工具
 *
 * 用法：
 *   pnpm theme:list                                       # 列出所有可用主题与覆写统计
 *   pnpm theme:create <name> [--example]                  # 创建新源码主题脚手架
 *   pnpm theme:swizzle <theme> [target] [--wrap] [--force]# 列出可覆写组件，或复制/包裹指定组件到主题目录
 *   pnpm theme:check [name]                               # 校验主题元信息、覆写路径与边界规范
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FORUM_UI_REL_DIR,
  FORUM_THEMES_REL_DIR,
  THEME_NAME_REGEX,
  listDefaultSwizzleTargets,
  listCustomThemeNames,
  resolveForumThemeSwizzles,
} from '../apps/web/theme-swizzle.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WEB_ROOT = path.join(ROOT, 'apps/web');
const UI_ROOT = path.join(WEB_ROOT, FORUM_UI_REL_DIR);
const THEMES_ROOT = path.join(WEB_ROOT, FORUM_THEMES_REL_DIR);

function readThemeJson(themeDir) {
  const manifestPath = path.join(themeDir, 'theme.json');
  if (!fs.existsSync(manifestPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return { __parseError: true };
  }
}

function stripJsExt(rel) {
  return rel.replace(/\.(jsx|js)$/, '');
}

function walkAllFiles(dir, baseDir = dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkAllFiles(full, baseDir, acc);
    } else if (entry.isFile()) {
      acc.push(path.relative(baseDir, full).split(path.sep).join('/'));
    }
  }
  return acc;
}

function cmdList() {
  const active = String(process.env.FORUM_THEME || 'default').trim() || 'default';
  const defaultTargets = listDefaultSwizzleTargets(WEB_ROOT);
  const themes = listCustomThemeNames(WEB_ROOT);

  console.log('\n🎨 NodeBBS 源码级论坛主题列表\n');
  console.log(`  当前 FORUM_THEME: ${active}\n`);
  console.log(
    `  • default${active === 'default' ? ' (active)' : ''} — 内置默认论坛 UI（${defaultTargets.length} 个可覆写组件）`
  );

  if (themes.length === 0) {
    console.log('\n  暂未创建自定义源码主题。运行以下命令创建：');
    console.log('    pnpm theme:create my-brand --example\n');
    return;
  }

  for (const name of themes) {
    const info = resolveForumThemeSwizzles(WEB_ROOT, name);
    const meta = readThemeJson(info.themeDir);
    const desc =
      meta && !meta.__parseError && meta.description ? ` — ${meta.description}` : '';
    const activeBadge = active === name ? ' (active)' : '';
    console.log(
      `  • ${name}${activeBadge} — 覆写 ${info.overrides.length} 个组件${
        info.helpers.length > 0 ? `，辅助文件 ${info.helpers.length} 个` : ''
      }${desc}`
    );
  }
  console.log('');
}

function buildWrapTemplate(relTarget, sourceCode) {
  const isClient = /^\s*['"]use client['"]\s*;?/.test(sourceCode);
  const stem = stripJsExt(relTarget);
  const defaultImportPath = `@forum-ui-default/${stem}`;
  const hasDefaultExport = /export\s+default\b/.test(sourceCode);

  // 提取常见顶层命名导出（函数/常量），方便一键透传
  const namedExports = [];
  const namedRegex = /export\s+(?:async\s+)?(?:function|const|let|var)\s+([A-Za-z0-9_$]+)/g;
  let m;
  while ((m = namedRegex.exec(sourceCode)) !== null) {
    if (m[1] !== 'default') namedExports.push(m[1]);
  }

  const lines = [];
  if (isClient) {
    lines.push("'use client';");
    lines.push('');
  }
  lines.push(`/**`);
  lines.push(` * Swizzle (Wrap) 覆写：${relTarget}`);
  lines.push(` * 通过 @forum-ui-default/${stem} 复用默认实现，保留上游业务逻辑更新。`);
  lines.push(` */`);

  if (hasDefaultExport) {
    lines.push(`import DefaultComponent from '${defaultImportPath}';`);
    if (namedExports.length > 0) {
      lines.push(`export { ${namedExports.join(', ')} } from '${defaultImportPath}';`);
    }
    lines.push('');
    lines.push('export default function SwizzledComponent(props) {');
    lines.push('  return <DefaultComponent {...props} />;');
    lines.push('}');
  } else if (namedExports.length > 0) {
    const aliasImports = namedExports.map((exp) => `${exp} as Default${exp}`).join(', ');
    lines.push(`import { ${aliasImports} } from '${defaultImportPath}';`);
    lines.push('');
    for (const exp of namedExports) {
      lines.push(`export function ${exp}(props) {`);
      lines.push(`  return <Default${exp} {...props} />;`);
      lines.push('}');
      lines.push('');
    }
  } else {
    lines.push(`export * from '${defaultImportPath}';`);
  }

  lines.push('');
  return lines.join('\n');
}

function cmdCreate(args) {
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const positional = args.filter((a) => !a.startsWith('--'));
  const name = positional[0];

  if (!name) {
    console.error('❌ 请提供主题名称，例如：pnpm theme:create my-brand');
    process.exit(1);
  }
  if (name === 'default' || !THEME_NAME_REGEX.test(name)) {
    console.error(
      `❌ 非法的主题名称 "${name}"：仅支持小写字母、数字、-、_，且不能为 default`
    );
    process.exit(1);
  }

  const themeDir = path.join(THEMES_ROOT, name);
  if (fs.existsSync(themeDir)) {
    console.error(`❌ 主题目录已存在: ${FORUM_THEMES_REL_DIR}/${name}`);
    process.exit(1);
  }

  fs.mkdirSync(themeDir, { recursive: true });

  const manifest = {
    name,
    displayName: name,
    version: '1.0.0',
    extends: 'default',
    description: `${name} 自定义论坛源码主题`,
    author: '',
  };
  fs.writeFileSync(
    path.join(themeDir, 'theme.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8'
  );

  const readme = `# ${name} 论坛主题

基于 NodeBBS 默认论坛 UI 的源码级 Swizzling 主题（仅作用于用户端，不影响管理后台）。

## 开发与构建

\`\`\`bash
# 列出可覆写的论坛组件
pnpm theme:swizzle ${name}

# 包裹方式覆写某个组件（推荐：平滑承接上游更新）
pnpm theme:swizzle ${name} components/TopicCard --wrap

# 完整复制源码覆写某个组件
pnpm theme:swizzle ${name} globals/Header

# 校验主题文件结构
pnpm theme:check ${name}

# 本地开发预览
FORUM_THEME=${name} pnpm dev

# 生产构建 / Docker 镜像构建
FORUM_THEME=${name} pnpm --filter nodebbs-web build
docker build --build-arg FORUM_THEME=${name} -f apps/web/Dockerfile .
\`\`\`
`;
  fs.writeFileSync(path.join(themeDir, 'README.md'), readme, 'utf8');

  if (flags.has('--example')) {
    const targetRel = 'globals/Footer.jsx';
    const srcFile = path.join(UI_ROOT, targetRel);
    const destFile = path.join(themeDir, targetRel);
    fs.mkdirSync(path.dirname(destFile), { recursive: true });
    const srcCode = fs.readFileSync(srcFile, 'utf8');
    fs.writeFileSync(destFile, buildWrapTemplate(targetRel, srcCode), 'utf8');
  }

  console.log(`\n✅ 已创建源码主题: apps/web/${FORUM_THEMES_REL_DIR}/${name}\n`);
  console.log('下一步：');
  console.log(`  1. 查看可覆写组件：pnpm theme:swizzle ${name}`);
  console.log(`  2. 覆写指定组件：  pnpm theme:swizzle ${name} components/TopicCard --wrap`);
  console.log(`  3. 启动本地开发：  FORUM_THEME=${name} pnpm dev\n`);
}

function cmdSwizzle(args) {
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const positional = args.filter((a) => !a.startsWith('--'));
  const themeName = positional[0];
  const rawTarget = positional[1];

  const defaultTargets = listDefaultSwizzleTargets(WEB_ROOT);

  if (!themeName) {
    console.error('❌ 用法：pnpm theme:swizzle <theme> [target] [--wrap] [--force]');
    process.exit(1);
  }

  const themeDir = path.join(THEMES_ROOT, themeName);
  if (!fs.existsSync(themeDir)) {
    console.error(
      `❌ 未找到主题 "${themeName}"。请先运行：pnpm theme:create ${themeName}`
    );
    process.exit(1);
  }

  // 未传 target 时分类展示所有可 Swizzle 目标
  if (!rawTarget) {
    const groups = { views: [], layouts: [], globals: [], components: [], constants: [] };
    for (const rel of defaultTargets) {
      const top = rel.split('/')[0];
      if (groups[top]) groups[top].push(rel);
    }
    console.log(`\n📦 可覆写组件清单（共 ${defaultTargets.length} 个）：\n`);
    for (const [group, items] of Object.entries(groups)) {
      console.log(`  [${group}] (${items.length})`);
      for (const item of items) {
        const exists = fs.existsSync(path.join(themeDir, item));
        console.log(`    ${exists ? '✓' : '·'} ${item}${exists ? ' (已覆写)' : ''}`);
      }
      console.log('');
    }
    console.log(`示例：pnpm theme:swizzle ${themeName} components/TopicCard --wrap\n`);
    return;
  }

  const normalizedInput = rawTarget.replace(/^\/+/, '').replace(/\\/g, '/');
  const matched = defaultTargets.find(
    (t) => t === normalizedInput || stripJsExt(t) === stripJsExt(normalizedInput)
  );

  if (!matched) {
    console.error(`❌ 未找到匹配的默认组件 "${rawTarget}"`);
    console.error(`   运行 pnpm theme:swizzle ${themeName} 查看完整可覆写清单。`);
    process.exit(1);
  }

  const srcFile = path.join(UI_ROOT, matched);
  const destFile = path.join(themeDir, matched);

  if (fs.existsSync(destFile) && !flags.has('--force')) {
    console.error(
      `❌ 目标文件已存在: apps/web/${FORUM_THEMES_REL_DIR}/${themeName}/${matched}`
    );
    console.error('   如需覆盖请附加 --force 参数。');
    process.exit(1);
  }

  const srcCode = fs.readFileSync(srcFile, 'utf8');
  fs.mkdirSync(path.dirname(destFile), { recursive: true });

  if (flags.has('--wrap')) {
    fs.writeFileSync(destFile, buildWrapTemplate(matched, srcCode), 'utf8');
    console.log(
      `\n✅ 已生成 Wrap 覆写组件：apps/web/${FORUM_THEMES_REL_DIR}/${themeName}/${matched}`
    );
  } else {
    fs.writeFileSync(destFile, srcCode, 'utf8');
    console.log(
      `\n✅ 已复制源码到主题目录：apps/web/${FORUM_THEMES_REL_DIR}/${themeName}/${matched}`
    );
  }
  console.log(`   启动预览：FORUM_THEME=${themeName} pnpm dev\n`);
}

function cmdCheck(args) {
  const targetTheme = args.find((a) => !a.startsWith('--'));
  const themes = targetTheme ? [targetTheme] : listCustomThemeNames(WEB_ROOT);

  console.log('\n🔍 NodeBBS 源码主题校验\n');

  if (themes.length === 0) {
    console.log('  未发现自定义源码主题（当前使用 default 内置主题）。');
    console.log('✅ 检查通过！\n');
    return;
  }

  let hasErrors = false;

  for (const name of themes) {
    console.log(`  检查主题: ${name}`);
    let info;
    try {
      info = resolveForumThemeSwizzles(WEB_ROOT, name);
    } catch (err) {
      console.error(`    ❌ ${err.message}`);
      hasErrors = true;
      continue;
    }

    const meta = readThemeJson(info.themeDir);
    if (!meta) {
      console.error('    ❌ 缺少 theme.json 清单文件');
      hasErrors = true;
    } else if (meta.__parseError) {
      console.error('    ❌ theme.json JSON 解析失败');
      hasErrors = true;
    } else {
      if (!meta.name || !meta.version) {
        console.error('    ❌ theme.json 必须包含 name 与 version 字段');
        hasErrors = true;
      }
    }

    const allFiles = walkAllFiles(info.themeDir);
    for (const rel of allFiles) {
      if (/\.(ts|tsx)$/.test(rel)) {
        console.error(`    ❌ 禁止使用 TypeScript 文件（请使用 .js/.jsx）: ${rel}`);
        hasErrors = true;
      }
      if (/\.(js|jsx)$/.test(rel)) {
        const content = fs.readFileSync(path.join(info.themeDir, rel), 'utf8');
        if (/from\s+['"]@\/app\/dashboard|from\s+['"]@\/components\/layout\/Dashboard/.test(content)) {
          console.error(`    ❌ 前台主题禁止引用管理后台模块: ${rel}`);
          hasErrors = true;
        }
      }
    }

    if (info.orphans.length > 0) {
      for (const orphan of info.orphans) {
        console.warn(
          `    ⚠️  未匹配默认 UI 路径的文件（不会触发 Swizzling，若为辅助组件请移入 _components/ 或 helpers/）: ${orphan}`
        );
      }
    }

    console.log(
      `    ✓ 有效覆写: ${info.overrides.length} 个，辅助文件: ${info.helpers.length} 个`
    );
    for (const ov of info.overrides) {
      console.log(`      - ${ov.alias} -> ${ov.themeFile}`);
    }
  }

  if (hasErrors) {
    console.error('\n❌ 主题校验失败，请修复上述问题。\n');
    process.exit(1);
  }

  console.log('\n✅ 所有源码主题校验通过！\n');
}

const [, , subcommand, ...rest] = process.argv;

switch (subcommand) {
  case 'list':
    cmdList();
    break;
  case 'create':
    cmdCreate(rest);
    break;
  case 'swizzle':
    cmdSwizzle(rest);
    break;
  case 'check':
    cmdCheck(rest);
    break;
  default:
    console.log(`
NodeBBS 源码级主题工具

用法：
  pnpm theme:list                                        列出所有可用主题
  pnpm theme:create <name> [--example]                   创建新源码主题脚手架
  pnpm theme:swizzle <theme> [target] [--wrap] [--force] 列出或覆写指定论坛组件
  pnpm theme:check [name]                                校验主题目录与覆写映射
`);
    process.exit(subcommand ? 1 : 0);
}
