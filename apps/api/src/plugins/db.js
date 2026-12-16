import fp from 'fastify-plugin';
import db, { pool } from '../db/index.js';
import { checkPendingMigrationsOnStartup } from '../db/migrator.js';

/**
 * 数据库连接管理插件
 *
 * 职责：
 * 1. 检查数据库连接并校验迁移状态（默认拦截带病启动，AUTO_MIGRATE=true 时自动迁移）
 * 2. 将 Drizzle 实例挂载到 fastify.db
 * 3. 注册关闭钩子，在服务停止时优雅关闭数据库连接池
 */
async function dbPlugin(fastify, options) {
  try {
    const client = await pool.connect();
    client.release();
    fastify.log.info('✅ 数据库连接成功');
  } catch (error) {
    fastify.log.error(error, '❌ Database connection failed');
    throw error;
  }

  // 启动前迁移完整性护栏（由组合根 server.js 注入 enabledModules 与 onDbSetup，保持 core 单向依赖）
  await checkPendingMigrationsOnStartup(pool, fastify.log, {
    enabledModules: options?.enabledModules,
    onSetup: options?.onDbSetup,
  });

  fastify.decorate('db', db);

  fastify.addHook('onClose', async (instance) => {
    instance.log.info('正在关闭数据库连接池...');
    await pool.end();
    instance.log.info('数据库连接池已关闭');
  });
}

export default fp(dbPlugin, {
  name: 'db',
  dependencies: [],
});
