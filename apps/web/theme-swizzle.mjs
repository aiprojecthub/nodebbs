/**
 * 编译期源码级论坛主题 Swizzling 解析器
 *
 * 同时供 apps/web/next.config.mjs（Webpack + Turbopack）与 scripts/theme.mjs（CLI）复用：
 * - 通过环境变量 FORUM_THEME=<theme-name> 激活位于 src/modules/forum/themes/<theme-name>/ 的源码级主题；
 * - 主题目录中与 src/modules/forum/ui/ 路径一致的 .js/.jsx 文件会自动覆盖默认实现，其余文件自动回退到默认 UI；
 * - 提供 @forum-ui-default/* 别名，便于 Swizzle 组件通过包裹（Wrap）方式复用默认组件并平滑承接上游更新。
 */

import fs from 'node:fs';
import path from 'node:path';

export const FORUM_UI_REL_DIR = 'src/modules/forum/ui';
export const FORUM_THEMES_REL_DIR = 'src/modules/forum/themes';
export const THEME_NAME_REGEX = /^[a-z0-9][a-z0-9-_]{0,47}$/;

// 允许主题内部存放自定义辅助组件的保留目录，不视为孤立覆写文件
const THEME_HELPER_DIRS = new Set(['_components', 'helpers', 'lib', 'utils', 'styles']);

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function stripJsExt(relPosix) {
  return relPosix.replace(/\.(jsx|js)$/, '');
}

function walkJsFiles(rootDir, baseDir = rootDir, acc = []) {
  if (!fs.existsSync(rootDir)) return acc;
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      walkJsFiles(fullPath, baseDir, acc);
    } else if (entry.isFile() && /\.(jsx|js)$/.test(entry.name)) {
      acc.push(toPosix(path.relative(baseDir, fullPath)));
    }
  }
  return acc;
}

/**
 * 列出默认论坛 UI 中所有可 Swizzle 的目标文件（不含 index.js）
 * @param {string} webRoot - apps/web 绝对路径
 * @returns {string[]}
 */
export function listDefaultSwizzleTargets(webRoot) {
  const uiDir = path.join(webRoot, FORUM_UI_REL_DIR);
  return walkJsFiles(uiDir)
    .filter((rel) => rel !== 'index.js')
    .sort();
}

/**
 * 列出所有自定义源码主题目录名
 * @param {string} webRoot
 * @returns {string[]}
 */
export function listCustomThemeNames(webRoot) {
  const themesDir = path.join(webRoot, FORUM_THEMES_REL_DIR);
  if (!fs.existsSync(themesDir)) return [];
  return fs
    .readdirSync(themesDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort();
}

/**
 * 解析当前 FORUM_THEME 的编译期别名表（兼容 Webpack 与 Turbopack）
 * @param {string} webRoot
 * @param {string} rawThemeName
 */
export function resolveForumThemeSwizzles(webRoot, rawThemeName = process.env.FORUM_THEME) {
  const themeName = String(rawThemeName || 'default').trim() || 'default';
  const uiAbsDir = path.resolve(webRoot, FORUM_UI_REL_DIR);

  const webpackAliases = {
    '@forum-ui-default': uiAbsDir,
  };
  const turbopackAliases = {
    '@forum-ui-default/*': `./${FORUM_UI_REL_DIR}/*`,
  };

  if (themeName === 'default') {
    return {
      themeName: 'default',
      active: false,
      themeDir: null,
      overrides: [],
      helpers: [],
      orphans: [],
      webpackAliases,
      turbopackAliases,
    };
  }

  if (!THEME_NAME_REGEX.test(themeName)) {
    throw new Error(
      `[ForumTheme] 非法的 FORUM_THEME 名称 "${themeName}"（仅支持小写字母、数字、-、_）`
    );
  }

  const themeDir = path.resolve(webRoot, FORUM_THEMES_REL_DIR, themeName);
  if (!fs.existsSync(themeDir) || !fs.statSync(themeDir).isDirectory()) {
    throw new Error(
      `[ForumTheme] 未找到主题目录: ${FORUM_THEMES_REL_DIR}/${themeName}。可运行 pnpm theme:list 查看可用主题。`
    );
  }

  const defaultTargets = listDefaultSwizzleTargets(webRoot);
  const defaultByStem = new Map(defaultTargets.map((rel) => [stripJsExt(rel), rel]));

  const themeFiles = walkJsFiles(themeDir).sort();
  const overrides = [];
  const helpers = [];
  const orphans = [];

  for (const rel of themeFiles) {
    const firstSegment = rel.split('/')[0];
    if (THEME_HELPER_DIRS.has(firstSegment)) {
      helpers.push(rel);
      continue;
    }

    const stem = stripJsExt(rel);
    const matchedDefault = defaultByStem.get(stem);
    if (!matchedDefault) {
      orphans.push(rel);
      continue;
    }

    const absThemeFile = path.resolve(themeDir, rel);
    const relFromWebRoot = `./${FORUM_THEMES_REL_DIR}/${themeName}/${rel}`;
    const aliasBase = `@/modules/forum/ui/${stem}`;
    const aliasWithDefaultExt = `@/modules/forum/ui/${matchedDefault}`;

    // Webpack 精确匹配（加 $ 防止误命中同前缀子路径）
    webpackAliases[`${aliasBase}$`] = absThemeFile;
    webpackAliases[`${aliasWithDefaultExt}$`] = absThemeFile;

    // Turbopack 仅接受相对项目根路径
    turbopackAliases[aliasBase] = relFromWebRoot;
    turbopackAliases[aliasWithDefaultExt] = relFromWebRoot;

    overrides.push({
      target: matchedDefault,
      themeFile: `${FORUM_THEMES_REL_DIR}/${themeName}/${rel}`,
      alias: aliasBase,
    });
  }

  return {
    themeName,
    active: true,
    themeDir,
    overrides,
    helpers,
    orphans,
    webpackAliases,
    turbopackAliases,
  };
}
