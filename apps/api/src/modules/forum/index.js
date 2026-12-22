import fp from 'fastify-plugin';
import path from 'node:path';
import AutoLoad from '@fastify/autoload';
import { sql } from 'drizzle-orm';
import { dirname } from '#core/utils/index.js';
import { DEFAULT_ATTACHMENT_EXTENSIONS } from '#core/constants/upload.js';
import db from '#core/db/index.js';
import { notifications } from '#core/db/schema.js';
import { categories } from '#modules/forum/db/schema.js';
import { cleanupExpiredDraftPolls } from './services/pollService.js';
import {
  bindLotteryLogger,
  unbindLotteryLogger,
  cleanupExpiredDraftLotteries,
  drawDueLotteries,
} from './services/lotteryService.js';
import { cleanupExpiredDraftAttachments } from './services/attachmentService.js';
import { cleanupExcessPostRevisions } from './services/revisionService.js';
import { registerForumIntegrations } from './services/coreIntegrations.js';
import { registerForumEconomyListeners } from './services/economyListeners.js';

const __dirname = dirname(import.meta.url);

/**
 * 论坛业务模块。
 *
 * 决策：投票/抽奖是论坛功能（与 topics 同住本模块），直接使用 topics。
 * 论坛表定义在 ./db/schema.js（由 core 的 src/db/schema.js 末尾 re-export 作为 drizzle 组合入口）。
 *
 * 自注册（依赖反转：core 与扩展均不反向依赖论坛）：
 *  - API 路由（topics / posts / categories / tags / search / polls / lotteries / attachments / users / sitemap），统一 /api 前缀。
 *  - 清理任务（草稿投票/抽奖、到期开奖、孤儿通知、孤儿帖子打赏）注册到 core 的 fastify.cleanup 调度器。
 *  - 审核适配器、举报目标、操作日志解析器、后台统计、Sitemap、用户主页统计、用户删除钩子、勋章指标、打赏目标统一在 coreIntegrations 中注册。
 */
async function forumModule(fastify, opts) {
  bindLotteryLogger(fastify.log);
  fastify.addHook('onClose', async () => {
    unbindLotteryLogger();
  });

  // 论坛清理任务自注册到核心调度器
  if (fastify.cleanup) {
    fastify.cleanup.registerTask('expired-draft-polls', () => cleanupExpiredDraftPolls());
    fastify.cleanup.registerTask('draw-due-lotteries', () =>
      fastify.ledger ? drawDueLotteries(fastify.ledger) : 0
    );
    fastify.cleanup.registerTask('expired-draft-lotteries', () =>
      fastify.ledger ? cleanupExpiredDraftLotteries(fastify.ledger) : 0
    );
    // 未绑话题的附件草稿超时回收，连同存储对象一起删，避免孤儿文件长期占空间
    fastify.cleanup.registerTask('expired-draft-attachments', () =>
      cleanupExpiredDraftAttachments(fastify.storage)
    );
    // 裁剪存量帖子超出单帖上限（5 条）的旧编辑历史，控制数据库体积
    fastify.cleanup.registerTask('excess-post-revisions', () =>
      cleanupExcessPostRevisions()
    );
    // 论坛内容（topics/posts）永久删除后，notifications 已无 FK 级联（schema 拆分时解除耦合），
    // 此任务清理指向已不存在内容的孤儿通知，并失效受影响用户的未读数缓存。
    fastify.cleanup.registerTask('orphan-content-notifications', async () => {
      const deleted = await db
        .delete(notifications)
        .where(sql`
          (${notifications.targetType} = 'topic' AND ${notifications.targetId} IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM topics WHERE topics.id = ${notifications.targetId}))
          OR (${notifications.targetType} = 'post' AND ${notifications.targetId} IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM posts WHERE posts.id = ${notifications.targetId}))
          OR (${notifications.topicId} IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM topics WHERE topics.id = ${notifications.topicId}))
          OR (${notifications.postId} IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM posts WHERE posts.id = ${notifications.postId}))
        `)
        .returning({ userId: notifications.userId, isRead: notifications.isRead });

      const unreadUserIds = deleted
        .filter((row) => !row.isRead)
        .map((row) => row.userId);
      if (unreadUserIds.length > 0 && fastify.notification?.invalidateUnreadCache) {
        await fastify.notification.invalidateUnreadCache(unreadUserIds);
      }

      return deleted.length;
    });
    // post_rewards 已解除对 posts.id 的数据库外键（泛化为通用打赏），定期清理已删帖子的孤儿记录
    if (fastify.rewards) {
      fastify.cleanup.registerTask('orphan-post-rewards', async () => {
        const res = await db.execute(sql`
          DELETE FROM post_rewards
          WHERE target_type = 'post'
            AND NOT EXISTS (SELECT 1 FROM posts WHERE posts.id = post_rewards.post_id)
        `);
        return res.rowCount ?? 0;
      });
    }
  }

  // RBAC「分类作用域」解析器自注册：父分类 → 含子分类的全集（向下继承）。
  // 让 core 的 permissionService 无需直接查询论坛 categories 表。
  if (fastify.setCategoryScopeResolver) {
    fastify.setCategoryScopeResolver(async (parentIds) => {
      if (!parentIds || parentIds.length === 0) return new Set();
      const allCats = await db
        .select({ id: categories.id, parentId: categories.parentId })
        .from(categories);
      const expanded = new Set(parentIds);
      const addChildren = (pid) => {
        for (const c of allCats) {
          if (c.parentId === pid && !expanded.has(c.id)) {
            expanded.add(c.id);
            addChildren(c.id);
          }
        }
      };
      for (const id of parentIds) addChildren(id);
      return expanded;
    });
  }

  // 向底座与扩展的标准扩展点注入论坛能力 + 论坛行为激励/勋章联动监听器
  registerForumIntegrations(fastify);
  registerForumEconomyListeners(fastify);

  // 论坛 API 路由
  fastify.register(AutoLoad, {
    dir: path.join(__dirname, 'routes'),
    options: Object.assign({ prefix: '/api' }, opts),
  });
}

const wrappedForumModule = fp(forumModule, {
  name: 'forum-module',
  // cleanup / rbac / registries 提供核心注册 API；extensions（ledger/badges/rewards）可选，按需接入
  dependencies: ['db', 'cleanup', 'rbac', 'registries', 'notification'],
});

// 声明论坛模块需要放行 IPX 图片处理的 uploads 子目录（兼容字段）
wrappedForumModule.staticDirs = ['topics'];

// 声明论坛模块的上传分类（供 server.js 自动汇总给 storagePlugin 与 staticPlugin）
wrappedForumModule.uploadCategories = [
  {
    name: 'topics',
    label: '话题',
    visibility: 'public',
    ipxEnabled: true,
    badgeColor: 'green',
    legacyDirs: ['topic'],
  },
  {
    name: 'attachments',
    label: '附件',
    visibility: 'private',
    ipxEnabled: false,
    defaultExtensions: DEFAULT_ATTACHMENT_EXTENSIONS,
    badgeColor: 'teal',
  },
];

// 声明论坛模块的自定义数据库索引（供 scripts/db-setup.js 自动汇总执行）
wrappedForumModule.dbSetupStatements = [
  {
    name: 'topics.title GIN 索引',
    sql: 'CREATE INDEX IF NOT EXISTS topics_title_trgm_idx ON topics USING gin (title gin_trgm_ops)',
  },
  {
    name: 'posts.raw_content GIN 索引',
    sql: 'CREATE INDEX IF NOT EXISTS posts_raw_content_trgm_idx ON posts USING gin (raw_content gin_trgm_ops)',
  },
];

export default wrappedForumModule;
