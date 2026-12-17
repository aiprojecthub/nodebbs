/**
 * 后端扩展统一定义与加载器
 *
 * 约定：每个扩展通过 defineExtension() 导出标准清单：
 * {
 *   id: string,                  // 唯一标识，如 'ledger' / 'shop'
 *   name?: string,               // 展示名称
 *   dependencies?: string[],     // 依赖的其他扩展 id 列表
 *   plugin: Function,            // Fastify 插件（建议用 fastify-plugin 包裹）
 *   staticDirs?: string[],       // 兼容字段：需要放行 IPX 图片处理的公开 uploads 子目录名
 *   uploadCategories?: Array<{
 *     name: string,
 *     label?: string,
 *     visibility?: 'public' | 'private',
 *     ipxEnabled?: boolean,
 *     defaultExtensions?: string[],
 *     badgeColor?: string,
 *     legacyDirs?: string[],     // 历史只读公开目录名（仅用于静态文件与 IPX 兼容放行，不开放新上传）
 *   }>,                          // 扩展/模块声明的上传分类（统一驱动上传校验、静态路由与后台筛选）
 *   dbSetupStatements?: Array<{ name: string, sql: string }>, // db-setup 初始化脚本执行的扩展/自定义索引 SQL
 *   permissions?: Array,         // 扩展自有权限点（Phase 2 接入）
 *   rolePermissions?: Object,    // 默认角色权限映射（Phase 2 接入）
 *   seeder?: Class,              // 扩展自有 Seeder 类（Phase 2 接入）
 * }
 */

/**
 * 定义一个标准后端扩展清单
 * @param {object} descriptor
 * @returns {object}
 */
export function defineExtension(descriptor) {
  if (!descriptor || !descriptor.id || typeof descriptor.plugin !== 'function') {
    throw new Error('[extensions] defineExtension 需要提供有效的 id 与 plugin 函数');
  }
  return {
    dependencies: [],
    staticDirs: [],
    uploadCategories: [],
    dbSetupStatements: [],
    ...descriptor,
  };
}

/**
 * 校验依赖完整性并按拓扑顺序排列扩展
 * @param {Array<object>} extensionList
 * @returns {Array<object>}
 */
export function sortExtensions(extensionList) {
  const byId = new Map();
  for (const ext of extensionList) {
    if (byId.has(ext.id)) {
      throw new Error(`[extensions] 重复注册扩展: ${ext.id}`);
    }
    byId.set(ext.id, ext);
  }

  // 校验所有声明的依赖均已启用
  for (const ext of extensionList) {
    for (const depId of ext.dependencies || []) {
      if (!byId.has(depId)) {
        throw new Error(
          `[extensions] 扩展 "${ext.id}" 依赖 "${depId}"，但 "${depId}" 未在 extensions/index.js 中启用`
        );
      }
    }
  }

  // DFS 拓扑排序（带循环依赖检测）
  const visited = new Set();
  const visiting = new Set();
  const sorted = [];

  const visit = (ext) => {
    if (visited.has(ext.id)) return;
    if (visiting.has(ext.id)) {
      throw new Error(`[extensions] 检测到循环依赖: ${ext.id}`);
    }
    visiting.add(ext.id);
    for (const depId of ext.dependencies || []) {
      visit(byId.get(depId));
    }
    visiting.delete(ext.id);
    visited.add(ext.id);
    sorted.push(ext);
  };

  for (const ext of extensionList) {
    visit(ext);
  }

  return sorted;
}

/**
 * 从扩展与模块清单中汇总需要放行的静态图片目录名（仅收集公开且允许 IPX 的分类）
 * @param {Array<object>} items
 * @returns {string[]}
 */
export function collectStaticDirs(items = []) {
  const dirs = new Set();
  for (const item of items) {
    const categories = Array.isArray(item?.uploadCategories) ? item.uploadCategories : [];
    for (const cat of categories) {
      if (cat?.name && cat.visibility !== 'private' && cat.ipxEnabled !== false) {
        dirs.add(cat.name);
        if (Array.isArray(cat.legacyDirs)) {
          for (const legacyDir of cat.legacyDirs) {
            if (legacyDir && legacyDir !== 'attachments') {
              dirs.add(legacyDir);
            }
          }
        }
      }
    }
    const list = item?.staticDirs || [];
    for (const dir of list) {
      if (dir && dir !== 'attachments') {
        dirs.add(dir);
      }
    }
  }
  return Array.from(dirs);
}

/**
 * 从扩展与模块清单中汇总上传分类定义（按 name 去重，后者可覆写前者）
 * @param {Array<object>} items
 * @returns {Array<{ name: string, label: string, visibility: 'public' | 'private', ipxEnabled: boolean, defaultExtensions?: string[], badgeColor?: string, legacyDirs?: string[] }>}
 */
export function collectUploadCategories(items = []) {
  const byName = new Map();
  for (const item of items) {
    const categories = Array.isArray(item?.uploadCategories) ? item.uploadCategories : [];
    for (const cat of categories) {
      if (!cat || !cat.name) continue;
      const visibility = cat.visibility === 'private' ? 'private' : 'public';
      byName.set(cat.name, {
        name: cat.name,
        label: cat.label || cat.name,
        visibility,
        ipxEnabled: visibility === 'public' && cat.ipxEnabled !== false,
        ...(Array.isArray(cat.defaultExtensions) ? { defaultExtensions: cat.defaultExtensions } : {}),
        ...(cat.badgeColor ? { badgeColor: cat.badgeColor } : {}),
        ...(Array.isArray(cat.legacyDirs) && cat.legacyDirs.length > 0
          ? { legacyDirs: cat.legacyDirs }
          : {}),
      });
    }
    // 兼容仅声明 staticDirs 的历史扩展
    const dirs = Array.isArray(item?.staticDirs) ? item.staticDirs : [];
    for (const dir of dirs) {
      if (!dir || byName.has(dir)) continue;
      byName.set(dir, {
        name: dir,
        label: dir,
        visibility: 'public',
        ipxEnabled: true,
      });
    }
  }
  return Array.from(byName.values());
}

/**
 * 从扩展与模块清单中汇总 db-setup 自定义 SQL 语句（数据库扩展 / 自定义索引）
 * 每项形如 { name: string, sql: string }，按 sql 去重并保留注册顺序。
 * @param {Array<object>} items
 * @returns {Array<{ name: string, sql: string }>}
 */
export function collectDbSetupStatements(items = []) {
  const seen = new Set();
  const statements = [];
  for (const item of items) {
    const list = item?.dbSetupStatements || [];
    for (const stmt of list) {
      if (!stmt || !stmt.name || !stmt.sql) continue;
      const key = stmt.sql.trim();
      if (seen.has(key)) continue;
      seen.add(key);
      statements.push({ name: stmt.name, sql: stmt.sql });
    }
  }
  return statements;
}

/**
 * 按拓扑顺序向 Fastify 注册已启用扩展，并暴露只读查询接口
 * @param {import('fastify').FastifyInstance} fastify
 * @param {Array<object>} extensionList
 * @param {object} opts
 */
export function registerExtensions(fastify, extensionList, opts = {}) {
  const ordered = sortExtensions(extensionList);

  for (const ext of ordered) {
    fastify.register(async function extensionWrapper(instance) {
      if (instance.extensions) {
        instance.extensions.register(ext);
      }
    });
    fastify.register(ext.plugin, Object.assign({}, opts));
  }

  // 暴露已启用扩展只读端点，供前端或外部系统感知
  fastify.get(
    '/api/extensions/enabled',
    {
      schema: {
        tags: ['system'],
        description: '获取当前后端已启用的扩展清单',
      },
    },
    async () => ({
      extensions: fastify.extensions ? fastify.extensions.listIds() : ordered.map((e) => e.id),
      details: fastify.extensions ? fastify.extensions.list() : ordered.map((e) => ({
        id: e.id,
        name: e.name || e.id,
        dependencies: e.dependencies || [],
      })),
    })
  );
}
