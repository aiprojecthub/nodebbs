/**
 * 服务器配置模块
 *
 * 职责：
 * - 自动加载 plugins 目录下的所有插件（数据库、认证、缓存等基础设施）
 * - 自动加载 extensions 目录下的所有扩展（积分、商城、徽章等业务模块）
 * - 自动加载 routes 目录下的所有路由（API 接口定义）
 */
'use strict';

import path from 'node:path';
import AutoLoad from '@fastify/autoload';
import { dirname } from './utils/index.js';
import { modules } from './modules/index.js';
import { extensions } from './extensions/index.js';
import {
  collectDbSetupStatements,
  collectStaticDirs,
  collectUploadCategories,
  registerExtensions,
} from './extensions/loader.js';
import { runDbSetup } from './scripts/db-setup.js';

const __dirname = dirname(import.meta.url);

/**
 * 服务器主函数
 * @param {import('fastify').FastifyInstance} fastify - Fastify 实例
 * @param {object} opts - 选项
 */
export default async function (fastify, opts) {
  // 从启用的扩展和业务模块中汇总上传分类、静态图片子目录与已启用模块名（避免 core 反向依赖 modules/）
  const staticTypes = collectStaticDirs([...extensions, ...modules]);
  const uploadCategories = collectUploadCategories([...extensions, ...modules]);
  const enabledModules = modules
    .map((mod) => (mod?.[Symbol.for('fastify.display-name')] || mod?.name || '').replace(/-module$/, ''))
    .filter(Boolean);
  const onDbSetup = (pgPool, logger) =>
    runDbSetup(pgPool, logger, collectDbSetupStatements([...extensions, ...modules]));

  /**
   * 加载基础插件
   * 位置：src/plugins/
   * 包含：数据库 (db)、Redis (redis)、认证 (auth)、消息 (message)、存储 (storage)、扩展点注册表 (registries) 等
   */
  fastify.register(AutoLoad, {
    dir: path.join(__dirname, 'plugins'),
    options: Object.assign({}, opts, { staticTypes, uploadCategories, enabledModules, onDbSetup }),
    maxDepth: 1,
  });

  /**
   * 加载已启用的扩展（静态组合根，按依赖拓扑顺序注册）
   * 位置：src/extensions/index.js
   */
  registerExtensions(fastify, extensions, opts);

  /**
   * 加载业务模块（静态组合根，硬编码无运行时开关）
   * 位置：src/modules/  —— 组合根见 src/modules/index.js
   */
  for (const mod of modules) {
    fastify.register(mod, Object.assign({}, opts));
  }

  /**
   * 加载核心 API 路由
   * 位置：src/routes/
   * 所有路由自动添加 /api 前缀
   */
  fastify.register(AutoLoad, {
    dir: path.join(__dirname, 'routes'),
    options: {
      prefix: '/api',
    },
  });
}

