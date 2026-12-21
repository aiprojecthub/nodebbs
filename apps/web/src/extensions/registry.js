/**
 * 前端通用扩展注册与查询工具（Server / Client 同构，不含客户端专有 API）
 *
 * 标准前端扩展清单格式：
 * {
 *   id: string,                     // 与后端扩展 id 对齐，如 'ledger' / 'shop'
 *   name?: string,                  // 展示名称
 *   dependencies?: string[],        // 依赖的其他扩展 id
 *   providers?: Array<Component>,   // 包裹在 RootLayout 上的 Provider 组件（接收 { initialData, children }）
 *   globalWidgets?: Array<Component>, // 根布局全局挂载组件（如 AutoCheckIn）
 *   ssrLoader?: () => Promise<object>, // 可选服务端初始数据加载器
 *   dashboardNav?: Array<object>,   // 管理后台侧边栏菜单项
 *   profileNav?: Array<object>,     // 个人中心侧边栏菜单项
 *   slots?: Record<string, Array<{ order?: number, component: Component }>>,
 * }
 */

/**
 * 定义标准前端扩展清单
 * @param {object} descriptor
 * @returns {object}
 */
export function defineWebExtension(descriptor) {
  if (!descriptor || !descriptor.id) {
    throw new Error('[web-extensions] defineWebExtension 需要提供有效的 id');
  }
  return {
    name: descriptor.id,
    dependencies: [],
    providers: [],
    globalWidgets: [],
    ssrLoader: null,
    dashboardNav: [],
    profileNav: [],
    slots: {},
    contributions: {},
    ...descriptor,
  };
}

/**
 * 校验依赖完整性并按拓扑顺序排列前端扩展
 * @param {Array<object>} list
 * @returns {Array<object>}
 */
export function sortWebExtensions(list) {
  const byId = new Map();
  for (const ext of list) {
    if (byId.has(ext.id)) {
      throw new Error(`[web-extensions] 重复注册扩展: ${ext.id}`);
    }
    byId.set(ext.id, ext);
  }

  for (const ext of list) {
    for (const depId of ext.dependencies || []) {
      if (!byId.has(depId)) {
        throw new Error(
          `[web-extensions] 扩展 "${ext.id}" 依赖 "${depId}"，但 "${depId}" 未启用`
        );
      }
    }
  }

  const visited = new Set();
  const visiting = new Set();
  const sorted = [];

  const visit = (ext) => {
    if (visited.has(ext.id)) return;
    if (visiting.has(ext.id)) {
      throw new Error(`[web-extensions] 检测到循环依赖: ${ext.id}`);
    }
    visiting.add(ext.id);
    for (const depId of ext.dependencies || []) {
      visit(byId.get(depId));
    }
    visiting.delete(ext.id);
    visited.add(ext.id);
    sorted.push(ext);
  };

  for (const ext of list) {
    visit(ext);
  }

  return sorted;
}

/**
 * 创建绑定到具体启用扩展数组的查询工具集
 * @param {Array<object>} rawExtensions
 */
export function createWebExtensionRegistry(rawExtensions) {
  const ordered = sortWebExtensions(rawExtensions);
  const idSet = new Set(ordered.map((e) => e.id));

  return {
    /** 按依赖拓扑排好序的已启用扩展列表 */
    list: ordered,

    /** 判断某个扩展是否已启用 */
    has(id) {
      return idSet.has(id);
    },

    /** 获取全部已启用扩展 ID */
    ids() {
      return ordered.map((e) => e.id);
    },

    /** 汇总指定插槽的所有贡献组件（按 order 升序） */
    getSlotItems(slotName) {
      const items = [];
      for (const ext of ordered) {
        const list = ext.slots?.[slotName];
        if (!Array.isArray(list)) continue;
        for (let i = 0; i < list.length; i += 1) {
          const entry = list[i];
          if (!entry?.component) continue;
          items.push({
            key: `${ext.id}:${slotName}:${entry.key || i}`,
            order: entry.order ?? 100,
            component: entry.component,
          });
        }
      }
      items.sort((a, b) => a.order - b.order);
      return items;
    },

    /** 汇总所有已启用扩展注册的导航项（'dashboardNav' | 'profileNav'） */
    getNavItems(navType) {
      const items = [];
      for (const ext of ordered) {
        const list = ext[navType];
        if (Array.isArray(list)) {
          items.push(...list);
        }
      }
      return items;
    },

    /** 汇总所有已启用扩展在指定命名空间下的声明式贡献项（通用解耦注册点） */
    getContributions(namespace) {
      if (!namespace) return [];
      const items = [];
      for (const ext of ordered) {
        const list = ext.contributions?.[namespace];
        if (Array.isArray(list)) {
          items.push(...list);
        }
      }
      return items;
    },

    /** 在指定命名空间的贡献项中查找首条匹配记录 */
    findContribution(namespace, predicate) {
      if (!namespace || typeof predicate !== 'function') return null;
      for (const ext of ordered) {
        const list = ext.contributions?.[namespace];
        if (!Array.isArray(list)) continue;
        const found = list.find(predicate);
        if (found) return found;
      }
      return null;
    },

    /** 并行执行所有已启用扩展的 ssrLoader，按扩展 id 归集数据 */
    async loadSsrData(context = {}) {
      const data = {};
      await Promise.all(
        ordered.map(async (ext) => {
          if (typeof ext.ssrLoader !== 'function') return;
          try {
            data[ext.id] = await ext.ssrLoader(context);
          } catch (error) {
            console.error(`[web-extensions] ssrLoader(${ext.id}) 失败:`, error);
          }
        })
      );
      return data;
    },
  };
}
