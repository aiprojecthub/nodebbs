import { eq, inArray } from 'drizzle-orm';
import db from '../../db/index.js';
import { users } from '../../db/schema.js';
import { isUserEffectivelyBanned } from '../user/index.js';
import { truncateText } from '../../utils/normalization.js';
import {
  USER_REPORT_REASONS,
  MAX_SNAPSHOT_EXCERPT_LENGTH,
} from './constants.js';

/**
 * 底座内置 'user' 举报目标适配器
 */
export function createUserReportTarget() {
  return {
    type: 'user',
    label: '用户',
    badgeVariant: 'outline',
    reasons: USER_REPORT_REASONS,

    async resolveTarget(targetId) {
      const [user] = await db
        .select({
          id: users.id,
          username: users.username,
          name: users.name,
          isDeleted: users.isDeleted,
          isBanned: users.isBanned,
          bannedUntil: users.bannedUntil,
        })
        .from(users)
        .where(eq(users.id, targetId))
        .limit(1);

      if (!user || user.isDeleted) {
        return { exists: false, rejectReason: '用户不存在或已注销' };
      }

      if (isUserEffectivelyBanned(user)) {
        return { exists: false, rejectReason: '该用户已被封禁，无需重复举报' };
      }

      return {
        exists: true,
        targetUserId: user.id,
        name: user.username,
      };
    },

    async captureTargetSnapshot(targetId) {
      const [user] = await db
        .select({
          id: users.id,
          username: users.username,
          name: users.name,
          bio: users.bio,
          avatar: users.avatar,
          role: users.role,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(eq(users.id, targetId))
        .limit(1);

      if (!user) return null;

      const displayTitle =
        user.name && user.name !== user.username
          ? `${user.name} (@${user.username})`
          : `@${user.username}`;

      const meta = [];
      if (user.role) {
        meta.push({ label: '角色', value: user.role });
      }
      if (user.createdAt) {
        meta.push({
          label: '注册时间',
          value: new Date(user.createdAt).toISOString().slice(0, 10),
        });
      }

      return {
        title: displayTitle,
        excerpt: user.bio
          ? truncateText(user.bio, MAX_SNAPSHOT_EXCERPT_LENGTH)
          : `用户 @${user.username}`,
        content: user.bio ? truncateText(user.bio, 1000) : '',
        href: `/users/${user.username}`,
        author: {
          id: user.id,
          username: user.username,
          name: user.name || null,
          avatar: user.avatar || null,
        },
        meta,
        capturedAt: new Date().toISOString(),
      };
    },

    async batchGetLiveStatus(targetIds) {
      const map = new Map();
      if (!targetIds || targetIds.length === 0) return map;

      const rows = await db
        .select({
          id: users.id,
          username: users.username,
          isDeleted: users.isDeleted,
          isBanned: users.isBanned,
          bannedUntil: users.bannedUntil,
        })
        .from(users)
        .where(inArray(users.id, targetIds));

      for (const row of rows) {
        const banned = isUserEffectivelyBanned(row);
        map.set(row.id, {
          exists: !row.isDeleted,
          isDeleted: Boolean(row.isDeleted),
          isBanned: banned,
          statusLabel: row.isDeleted ? '已注销' : banned ? '已封禁' : null,
          href: row.isDeleted ? null : `/users/${row.username}`,
        });
      }

      for (const id of targetIds) {
        if (!map.has(id)) {
          map.set(id, {
            exists: false,
            isDeleted: true,
            isBanned: false,
            statusLabel: '已注销',
            href: null,
          });
        }
      }
      return map;
    },

    actions: [],

    getNotificationMeta(targetSnapshot) {
      const username = targetSnapshot?.author?.username;
      if (!username) return {};
      return {
        targetUsername: username,
        actionUrl: `/users/${username}`,
        actionLabel: '查看用户',
      };
    },
  };
}
