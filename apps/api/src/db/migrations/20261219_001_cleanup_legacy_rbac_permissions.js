/**
 * 清理历史遗留的废弃系统权限及受限内置角色（guest / user）超出白名单的权限绑定
 * - 固化 v3.0.3 时刻的系统权限与角色白名单快照，避免耦合实时 rbac.js 导致未来跨版本直升时误删待迁移权限
 * - 仅删除 is_system = true 且不在 v3.0.3 快照内的系统权限（外键级联清理 role_permissions）
 * - 保留管理员自定义权限（is_system = false）不被删除
 * - 按 v3.0.3 快照清理 guest / user 角色中超出白名单的历史绑定
 * 幂等可重入。
 */
import { tableExists } from '../migrator.js';

export const meta = {
  version: '3.0.3',
  scope: 'core',
  description: '清理已下线的废弃系统权限及受限角色超出白名单的历史权限绑定',
  transactional: true,
};

// v3.0.3 基线有效系统权限快照（独立固化，不随未来版本 rbac.js 变更而漂移）
const ACTIVE_SYSTEM_PERMISSIONS_V303 = [
  'topic.create',
  'topic.read',
  'topic.update',
  'topic.delete',
  'topic.close',
  'topic.poll.create',
  'topic.poll.delete',
  'topic.lottery.create',
  'topic.lottery.delete',
  'post.create',
  'post.read',
  'post.update',
  'post.delete',
  'user.read',
  'user.update',
  'user.delete',
  'upload.avatars',
  'upload.topics',
  'upload.attachments',
  'tag.read',
  'tag.create',
  'system.stats',
  'system.bypass_rate_limit',
  'dashboard.access',
  'dashboard.topics',
  'dashboard.posts',
  'dashboard.categories',
  'dashboard.tags',
  'dashboard.files',
  'dashboard.emojis',
  'dashboard.users',
  'dashboard.roles',
  'dashboard.invitations',
  'dashboard.reports',
  'dashboard.moderation',
  'dashboard.extensions',
  'dashboard.ads',
  'dashboard.pages',
  'dashboard.polls',
  'dashboard.lotteries',
  'dashboard.settings',
];

// v3.0.3 受限内置角色允许配置的权限白名单快照
const ALLOWED_ROLE_PERMISSIONS_V303 = {
  guest: [
    'topic.read',
    'post.read',
    'user.read',
    'system.stats',
  ],
  user: [
    'topic.create',
    'topic.read',
    'topic.update',
    'topic.delete',
    'topic.close',
    'topic.poll.create',
    'topic.poll.delete',
    'topic.lottery.create',
    'topic.lottery.delete',
    'post.create',
    'post.read',
    'post.update',
    'post.delete',
    'user.read',
    'upload.avatars',
    'upload.topics',
    'upload.attachments',
    'tag.read',
    'tag.create',
    'system.stats',
  ],
};

export async function up({ client, logger }) {
  const hasRoles = await tableExists(client, 'roles');
  const hasPermissions = await tableExists(client, 'permissions');
  const hasRolePermissions = await tableExists(client, 'role_permissions');

  if (!hasRoles || !hasPermissions || !hasRolePermissions) {
    return;
  }

  // 1. 清理已从 v3.0.3 系统权限中下线的废弃系统权限（role_permissions 通过 ON DELETE CASCADE 自动清理）
  const removedPerms = await client.query(
    `DELETE FROM permissions
     WHERE is_system = true
       AND NOT (slug = ANY($1::text[]))
     RETURNING slug`,
    [ACTIVE_SYSTEM_PERMISSIONS_V303],
  );

  if (removedPerms.rowCount > 0) {
    logger.info(
      `[迁移] 已清理 ${removedPerms.rowCount} 个废弃系统权限: ${removedPerms.rows.map((r) => r.slug).join(', ')}`,
    );
  }

  // 2. 清理受限内置角色（guest / user）中不在白名单内的历史绑定
  for (const [roleSlug, allowedSlugs] of Object.entries(ALLOWED_ROLE_PERMISSIONS_V303)) {
    const revoked = await client.query(
      `DELETE FROM role_permissions rp
       USING roles r, permissions p
       WHERE rp.role_id = r.id
         AND rp.permission_id = p.id
         AND r.slug = $1
         AND NOT (p.slug = ANY($2::text[]))
       RETURNING p.slug`,
      [roleSlug, allowedSlugs],
    );

    if (revoked.rowCount > 0) {
      logger.info(
        `[迁移] 已清理角色 ${roleSlug} 的 ${revoked.rowCount} 条非白名单历史权限绑定: ${revoked.rows.map((r) => r.slug).join(', ')}`,
      );
    }
  }
}
