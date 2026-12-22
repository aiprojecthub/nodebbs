#!/usr/bin/env node
/**
 * NodeBBS 扩展健康检查与底座裁剪工具
 *
 * 用法：
 *   node scripts/extensions.mjs check              # 校验前后端扩展清单一致性、依赖完整性、schema 导出与核心边界
 *   node scripts/extensions.mjs prune              # 预演（dry-run）清理已停用扩展对应的目录、薄壳页与 schema 导出
 *   node scripts/extensions.mjs prune --apply      # 实际执行裁剪（适用于「复制底座建新项目」场景）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const API_MANIFEST_PATH = path.join(ROOT, 'apps/api/src/extensions/manifest.js');
const API_SCHEMA_PATH = path.join(ROOT, 'apps/api/src/db/schema.js');
const WEB_INDEX_PATH = path.join(ROOT, 'apps/web/src/extensions/index.js');

/** 已知扩展元信息（依赖关系 + 对应的目录与前端薄壳路由） */
const EXTENSION_CATALOG = {
  ledger: {
    scope: 'fullstack',
    dependencies: [],
    apiDir: 'apps/api/src/extensions/ledger',
    webDir: 'apps/web/src/extensions/ledger',
    webRoutes: [
      'apps/web/src/app/dashboard/ledger',
      'apps/web/src/app/profile/wallet',
      'apps/web/src/app/profile/recharge',
      'apps/web/src/app/profile/rewards',
    ],
  },
  payment: {
    scope: 'fullstack',
    dependencies: [],
    apiDir: 'apps/api/src/extensions/payment',
    webDir: 'apps/web/src/extensions/payment',
    webRoutes: ['apps/web/src/app/dashboard/payment'],
  },
  shop: {
    scope: 'fullstack',
    dependencies: ['ledger'],
    apiDir: 'apps/api/src/extensions/shop',
    webDir: 'apps/web/src/extensions/shop',
    webRoutes: ['apps/web/src/app/dashboard/shop', 'apps/web/src/app/profile/shop', 'apps/web/src/app/profile/items'],
  },
  badges: {
    scope: 'fullstack',
    dependencies: [],
    apiDir: 'apps/api/src/extensions/badges',
    webDir: 'apps/web/src/extensions/badges',
    webRoutes: ['apps/web/src/app/dashboard/badges', 'apps/web/src/app/profile/badges'],
  },
  rewards: {
    scope: 'fullstack',
    dependencies: ['ledger'],
    apiDir: 'apps/api/src/extensions/rewards',
    webDir: 'apps/web/src/extensions/rewards',
    webRoutes: ['apps/web/src/app/(main)/(sidebar)/rank'],
  },
  ads: {
    scope: 'fullstack',
    dependencies: [],
    apiDir: 'apps/api/src/extensions/ads',
    webDir: 'apps/web/src/extensions/ads',
    webRoutes: ['apps/web/src/app/dashboard/ads'],
  },
  emojis: {
    scope: 'fullstack',
    dependencies: [],
    apiDir: 'apps/api/src/extensions/emojis',
    webDir: 'apps/web/src/extensions/emojis',
    webRoutes: ['apps/web/src/app/dashboard/emojis'],
  },
  invitations: {
    scope: 'fullstack',
    dependencies: [],
    apiDir: 'apps/api/src/extensions/invitations',
    webDir: null,
    webRoutes: ['apps/web/src/app/dashboard/invitations'],
  },
  conversations: {
    scope: 'fullstack',
    dependencies: [],
    apiDir: 'apps/api/src/extensions/conversations',
    webDir: 'apps/web/src/extensions/conversations',
    webRoutes: ['apps/web/src/app/messages'],
  },
  social: {
    scope: 'fullstack',
    dependencies: [],
    apiDir: 'apps/api/src/extensions/social',
    webDir: null,
    webRoutes: [
      'apps/web/src/app/profile/blocked',
    ],
  },
  membership: {
    scope: 'fullstack',
    dependencies: [],
    apiDir: 'apps/api/src/extensions/membership',
    webDir: 'apps/web/src/extensions/membership',
    webRoutes: [
      'apps/web/src/app/dashboard/membership',
      'apps/web/src/app/profile/membership',
    ],
  },
};

/** 读取后端 ENABLED_EXTENSIONS */
async function readApiEnabledExtensions() {
  const mod = await import(pathToFileURL(API_MANIFEST_PATH).href);
  return Array.isArray(mod.ENABLED_EXTENSIONS) ? mod.ENABLED_EXTENSIONS : [];
}

/** 静态解析前端 ENABLED_WEB_EXTENSIONS（无需 Next.js 别名解析器） */
function readWebEnabledExtensions() {
  const source = fs.readFileSync(WEB_INDEX_PATH, 'utf8');
  const match = source.match(/export\s+const\s+ENABLED_WEB_EXTENSIONS\s*=\s*\[([\s\S]*?)\];/);
  if (!match) {
    throw new Error('无法在 apps/web/src/extensions/index.js 中找到 ENABLED_WEB_EXTENSIONS');
  }
  // 去掉注释后提取字符串字面量
  const stripped = match[1]
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  const ids = [];
  for (const m of stripped.matchAll(/['"]([^'"]+)['"]/g)) {
    ids.push(m[1]);
  }
  return ids;
}

/** 递归收集目录下所有 .js / .jsx 文件 */
function walkSourceFiles(dir, exts = ['.js']) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkSourceFiles(full, exts));
    } else if (entry.isFile() && exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

function walkJsFiles(dir) {
  return walkSourceFiles(dir, ['.js']);
}

/** 解析 db/schema.js 中处于激活状态的扩展 schema re-export */
function readExportedExtensionSchemas() {
  const source = fs.readFileSync(API_SCHEMA_PATH, 'utf8');
  const exported = new Set();
  for (const line of source.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('//')) continue;
    const match = trimmed.match(/^export\s+\*\s+from\s+['"]\.\.\/extensions\/([^/]+)\/schema\.js['"]/);
    if (match) {
      exported.add(match[1]);
    }
  }
  return exported;
}

async function runCheck() {
  const errors = [];
  const warnings = [];

  const apiEnabled = await readApiEnabledExtensions();
  const webEnabled = readWebEnabledExtensions();
  const apiSet = new Set(apiEnabled);
  const webSet = new Set(webEnabled);

  console.log('🔍 NodeBBS 扩展与底座边界检查\n');
  console.log(`  后端启用扩展 (${apiEnabled.length}): ${apiEnabled.join(', ') || '(无)'}`);
  console.log(`  前端启用扩展 (${webEnabled.length}): ${webEnabled.join(', ') || '(无)'}\n`);

  // 1. 校验依赖完整性
  for (const id of apiEnabled) {
    const meta = EXTENSION_CATALOG[id];
    if (!meta) {
      warnings.push(`[API] 扩展 "${id}" 未登记在 scripts/extensions.mjs 的 EXTENSION_CATALOG 中`);
      continue;
    }
    for (const dep of meta.dependencies) {
      if (!apiSet.has(dep)) {
        errors.push(`[API] 扩展 "${id}" 依赖 "${dep}"，但 "${dep}" 未在 apps/api/src/extensions/manifest.js 中启用`);
      }
    }
  }
  for (const id of webEnabled) {
    const meta = EXTENSION_CATALOG[id];
    if (!meta) {
      warnings.push(`[Web] 扩展 "${id}" 未登记在 scripts/extensions.mjs 的 EXTENSION_CATALOG 中`);
      continue;
    }
    for (const dep of meta.dependencies) {
      if (!webSet.has(dep)) {
        errors.push(`[Web] 扩展 "${id}" 依赖 "${dep}"，但 "${dep}" 未在 apps/web/src/extensions/index.js 中启用`);
      }
    }
  }

  // 2. 校验前后端全栈扩展一致性
  for (const id of apiEnabled) {
    if (!webSet.has(id)) {
      warnings.push(`[一致性] 后端启用了 "${id}"，但前端 ENABLED_WEB_EXTENSIONS 未启用它`);
    }
  }
  for (const id of webEnabled) {
    const meta = EXTENSION_CATALOG[id];
    if (meta?.scope === 'web-only') continue;
    if (!apiSet.has(id)) {
      errors.push(`[一致性] 前端启用了 "${id}"，但后端 ENABLED_EXTENSIONS 未启用它（会导致前端请求 404）`);
    }
  }

  // 3. 校验 db/schema.js 中的扩展表导出状态
  const exportedSchemas = readExportedExtensionSchemas();
  for (const [id, meta] of Object.entries(EXTENSION_CATALOG)) {
    if (!meta.apiDir) continue;
    const schemaFile = path.join(ROOT, meta.apiDir, 'schema.js');
    if (!fs.existsSync(schemaFile)) continue;

    if (apiSet.has(id) && !exportedSchemas.has(id)) {
      errors.push(`[Schema] 后端启用了 "${id}"，但 apps/api/src/db/schema.js 缺少 export * from '../extensions/${id}/schema.js'`);
    }
    if (!apiSet.has(id) && exportedSchemas.has(id)) {
      warnings.push(`[Schema] 后端停用了 "${id}"，但 apps/api/src/db/schema.js 仍在导出其 schema（新项目可注释掉该行）`);
    }
  }

  // 4. 校验架构依赖铁律：Core 与 Extensions 均禁止反向 import modules/
  const protectedDirs = [
    'apps/api/src/plugins',
    'apps/api/src/routes',
    'apps/api/src/services',
    'apps/api/src/extensions',
  ];
  const forbiddenImportRegex = /^\s*import\s+[\s\S]*?from\s+['"](?:#modules\/|\.\.?\/(?:.*\/)?modules\/)/gm;

  for (const relDir of protectedDirs) {
    for (const filePath of walkJsFiles(path.join(ROOT, relDir))) {
      const content = fs.readFileSync(filePath, 'utf8');
      if (forbiddenImportRegex.test(content)) {
        errors.push(`[架构边界] ${path.relative(ROOT, filePath)} 违规 import 了 modules/`);
      }
      forbiddenImportRegex.lastIndex = 0;
    }
  }

  // 5. 校验前端扩展边界：
  //    a) 严禁跨扩展直接 import 未声明为依赖的其他扩展（保证 membership 等扩展零依赖可独立裁剪）
  //    b) 严禁在核心目录（components/、lib/）或业务模块中直接静态 import membership/shop/payment（须走 ExtensionSlot / clientExtensionRegistry）
  //    c) 严禁在前端非组合根文件中静态 import 已停用的扩展目录
  const webExtImportRegex =
    /(?:^|\n)\s*(?:import|export)\s+[\s\S]*?from\s+['"](?:@\/extensions\/|\.\.\/extensions\/)([a-z0-9_-]+)(?:\/[^'"]*)?['"]/g;
  const webCompositionAllowlist = new Set([
    'apps/web/src/extensions/index.js',
    'apps/web/src/extensions/client.js',
    'apps/web/src/extensions/server.js',
  ]);
  const strictSlotOnlyExtensions = new Set(['membership', 'conversations']);
  const strictCrossExtChecked = new Set(['membership', 'conversations', 'shop', 'payment']);

  for (const filePath of walkSourceFiles(path.join(ROOT, 'apps/web/src'), ['.js', '.jsx'])) {
    const relPath = path.relative(ROOT, filePath).replace(/\\/g, '/');
    if (webCompositionAllowlist.has(relPath)) continue;

    const content = fs.readFileSync(filePath, 'utf8');
    const selfExtMatch = relPath.match(/^apps\/web\/src\/extensions\/([^/]+)\//);
    const selfExtId = selfExtMatch ? selfExtMatch[1] : null;
    const isAppThinRoute = relPath.startsWith('apps/web/src/app/');

    for (const match of content.matchAll(webExtImportRegex)) {
      const targetExtId = match[1];
      if (!EXTENSION_CATALOG[targetExtId]) continue;

      if (!webSet.has(targetExtId)) {
        errors.push(`[前端边界] ${relPath} 静态引用了已停用扩展 "${targetExtId}"，将导致 ext:prune 后编译失败`);
        continue;
      }

      if (selfExtId) {
        if (selfExtId === targetExtId) continue;
        const declaredDeps = EXTENSION_CATALOG[selfExtId]?.dependencies || [];
        if (!declaredDeps.includes(targetExtId)) {
          const msg = `[前端边界] ${relPath} 跨扩展静态引用了 "${targetExtId}"，但 "${selfExtId}" 未声明对其依赖（请改用 clientExtensionRegistry）`;
          if (strictCrossExtChecked.has(selfExtId)) {
            errors.push(msg);
          } else {
            warnings.push(msg);
          }
        }
        continue;
      }

      if (!isAppThinRoute && strictSlotOnlyExtensions.has(targetExtId)) {
        errors.push(
          `[前端边界] ${relPath} 直接静态引用了可选扩展 "${targetExtId}"，请改为 <ExtensionSlot> 或 clientExtensionRegistry`
        );
      }
    }
  }

  // 输出结果
  if (warnings.length > 0) {
    console.log('⚠️  警告:');
    for (const w of warnings) console.log(`  - ${w}`);
    console.log('');
  }

  if (errors.length > 0) {
    console.error('❌ 检查未通过:');
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }

  console.log('✅ 所有扩展配置、依赖关系、Schema 导出与架构边界检查全部通过！');
}

async function runPrune(apply) {
  const apiEnabled = new Set(await readApiEnabledExtensions());
  const webEnabled = new Set(readWebEnabledExtensions());

  const disabledIds = Object.keys(EXTENSION_CATALOG).filter((id) => {
    const meta = EXTENSION_CATALOG[id];
    if (meta.scope === 'web-only') return !webEnabled.has(id);
    return !apiEnabled.has(id) && !webEnabled.has(id);
  });

  console.log(`✂️  NodeBBS 扩展物理裁剪 (${apply ? 'APPLY 执行模式' : 'DRY-RUN 预演模式'})\n`);

  if (disabledIds.length === 0) {
    console.log('当前所有已知扩展均处于启用状态，没有需要裁剪的目录。');
    console.log('提示：先在 apps/api/src/extensions/manifest.js 与 apps/web/src/extensions/index.js 中注释掉不需要的扩展，再执行本命令。');
    return;
  }

  console.log(`待裁剪的已停用扩展: ${disabledIds.join(', ')}\n`);

  const pathsToRemove = [];
  for (const id of disabledIds) {
    const meta = EXTENSION_CATALOG[id];
    const candidates = [meta.apiDir, meta.webDir, ...(meta.webRoutes || [])].filter(Boolean);
    for (const rel of candidates) {
      const abs = path.join(ROOT, rel);
      if (fs.existsSync(abs)) {
        pathsToRemove.push(rel);
      }
    }
  }

  console.log('将移除以下目录/文件:');
  for (const rel of pathsToRemove) {
    console.log(`  - ${rel}`);
  }

  // 检查 schema.js 中需要注释的行
  const schemaContent = fs.readFileSync(API_SCHEMA_PATH, 'utf8');
  const schemaLines = schemaContent.split('\n');
  const linesToComment = [];
  for (let i = 0; i < schemaLines.length; i += 1) {
    const line = schemaLines[i];
    if (line.trim().startsWith('//')) continue;
    for (const id of disabledIds) {
      if (line.includes(`../extensions/${id}/schema.js`)) {
        linesToComment.push({ index: i, id, line });
      }
    }
  }

  if (linesToComment.length > 0) {
    console.log('\n将在 apps/api/src/db/schema.js 中注释以下 schema 导出:');
    for (const item of linesToComment) {
      console.log(`  - L${item.index + 1}: ${item.line.trim()}`);
    }
  }

  if (!apply) {
    console.log('\nℹ️  当前为 dry-run 模式，未做任何修改。确认无误后可追加 --apply 执行。');
    return;
  }

  for (const rel of pathsToRemove) {
    fs.rmSync(path.join(ROOT, rel), { recursive: true, force: true });
  }
  if (linesToComment.length > 0) {
    for (const item of linesToComment) {
      schemaLines[item.index] = `// ${schemaLines[item.index]} // pruned`;
    }
    fs.writeFileSync(API_SCHEMA_PATH, schemaLines.join('\n'));
  }

  console.log('\n✅ 裁剪完成！请记得同步移除 apps/api/src/extensions/index.js 与 apps/web/src/extensions/client.js 中对已删目录的 import，然后运行 pnpm ext:check 复核。');
}

const [, , command = 'check', ...rest] = process.argv;

if (command === 'check') {
  await runCheck();
} else if (command === 'prune') {
  await runPrune(rest.includes('--apply'));
} else {
  console.error(`未知命令: ${command}`);
  console.log('用法: node scripts/extensions.mjs <check|prune [--apply]>');
  process.exit(1);
}
