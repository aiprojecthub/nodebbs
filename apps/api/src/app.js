/**
 * API 服务入口文件
 *
 * 职责：
 * - 创建 Fastify 实例并配置全局选项
 * - 注册服务器模块
 * - 启动 HTTP 服务监听
 */
'use strict';

import Fastify from 'fastify';
import server from './server.js';
import env from './config/env.js';

/**
 * 日志配置
 * - 开发环境：debug 级别 + pino-pretty 彩色输出（使用 stream 绕过 thread-stream worker，避免 Node 24 + --watch 冲突）
 * - 生产环境：info 级别 + JSON 格式（不加载 pino-pretty）
 */
const logger = {
  level: env.isDev ? 'debug' : 'info',
  stream: env.isDev
    ? (await import('pino-pretty')).default({
        colorize: true,
        translateTime: 'SYS:yyyy-mm-dd HH:MM:ss',
        singleLine: false,
      })
    : undefined,
};

/**
 * 创建 Fastify 应用实例
 */
const app = Fastify({
  logger,
  disableRequestLogging: true, // 禁用默认的请求日志，由自定义中间件处理
  trustProxy: env.security.trustProxy, // 反向代理信任策略（通过 TRUST_PROXY 环境变量可控，用于获取真实客户端 IP）
  ajv: {
    customOptions: {
      allowUnionTypes: true, // 允许 JSON Schema 联合类型（如 type: ['integer', 'null']）
    },
  },
});

// 注册服务器模块（包含所有插件、扩展和路由）
app.register(server);

/**
 * 优雅关闭处理（确保 Docker stop / restart 时及时释放 HTTP 连接、数据库与 Redis 连接池）
 */
let isShuttingDown = false;
async function gracefulShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  app.log.info(`[系统] 收到 ${signal} 信号，正在优雅关闭服务...`);

  // 兜底超时，避免异常长连接阻塞容器退出
  const forceExitTimer = setTimeout(() => {
    app.log.error('[系统] 优雅关闭超时，强制退出进程');
    process.exit(1);
  }, 8000);
  forceExitTimer.unref();

  try {
    await app.close();
    app.log.info('[系统] 服务已安全关闭');
    process.exit(0);
  } catch (err) {
    app.log.error(err, '[系统] 优雅关闭过程中发生错误');
    process.exit(1);
  }
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

/**
 * 启动服务监听
 */
app.listen(
  { port: env.app.port, host: env.app.host },
  (err, address) => {
    if (err) {
      app.log.error(err);
      process.exit(1);
    }
    app.log.info(`[系统] 服务启动成功，地址: ${address}`);
  }
);
