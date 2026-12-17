import db from '#core/db/index.js';
import { users, blockedUsers } from '#core/db/schema.js';
import { and, eq, inArray, or } from 'drizzle-orm';
import { extractMentions } from '../utils/extractMentions.js';
import { checkCategoryAccess, loadCategoryHierarchy } from './visibilityService.js';

/**
 * 解析正文中的 @username 提及并向有效用户发送站内通知。
 * 自动排除：作者本人、已封禁用户、双向拉黑用户、无权访问该私密/受限分类的用户，以及 excludeUserIds。
 *
 * @param {object} params
 * @param {object} params.notification - fastify.notification
 * @param {string} params.content
 * @param {number} params.authorId
 * @param {string} [params.authorName]
 * @param {string} params.authorUsername
 * @param {number} params.topicId
 * @param {string} params.topicTitle
 * @param {number|null} [params.categoryId] - 所属分类 ID（传入时与 permission 联动校验私密分类可读权限，防标题泄露）
 * @param {object|null} [params.permission] - fastify.permission
 * @param {number|null} [params.postId]
 * @param {number[]} [params.excludeUserIds]
 */
export async function dispatchMentionNotifications({
  notification,
  content,
  authorId,
  authorName,
  authorUsername,
  topicId,
  topicTitle,
  categoryId = null,
  permission = null,
  postId = null,
  excludeUserIds = [],
}) {
  if (!notification || !content) return;

  const usernames = extractMentions(content, 10);
  if (usernames.length === 0) return;

  const matchedUsers = await db
    .select({ id: users.id, username: users.username, isBanned: users.isBanned })
    .from(users)
    .where(inArray(users.username, usernames));

  const excludeSet = new Set([authorId, ...excludeUserIds]);
  const candidates = matchedUsers.filter((u) => !u.isBanned && !excludeSet.has(u.id));
  if (candidates.length === 0) return;

  const candidateIds = candidates.map((u) => u.id);
  const blocks = await db
    .select({ userId: blockedUsers.userId, blockedUserId: blockedUsers.blockedUserId })
    .from(blockedUsers)
    .where(
      or(
        and(eq(blockedUsers.userId, authorId), inArray(blockedUsers.blockedUserId, candidateIds)),
        and(inArray(blockedUsers.userId, candidateIds), eq(blockedUsers.blockedUserId, authorId))
      )
    );

  const blockedSet = new Set();
  for (const b of blocks) {
    blockedSet.add(b.userId === authorId ? b.blockedUserId : b.userId);
  }

  let recipients = candidates.filter((u) => !blockedSet.has(u.id));
  if (recipients.length === 0) return;

  // 若所属分类为私有或存在 RBAC 分类限制，逐一校验被提及用户是否可读，严禁向无权用户泄露私密话题标题
  if (categoryId != null && permission) {
    const hierarchy = await loadCategoryHierarchy();
    const accessResults = await Promise.all(
      recipients.map((u) =>
        checkCategoryAccess({
          categoryId,
          user: { id: u.id },
          permission,
          hierarchy,
        })
      )
    );
    recipients = recipients.filter((_, idx) => accessResults[idx]?.allowed);
    if (recipients.length === 0) return;
  }

  const displayAuthor = authorName || authorUsername;
  const targetType = postId ? 'post' : 'topic';
  const targetId = postId || topicId;
  const payloads = recipients.map((u) => ({
    userId: u.id,
    type: 'mention',
    triggeredByUserId: authorId,
    targetType,
    targetId,
    dedupeKey: `mention:${targetType}:${targetId}`,
    dedupeMode: 'ignore',
    topicId,
    postId,
    message: `${displayAuthor} 在「${topicTitle}」中提到了你`,
    metadata: { mentionedUsername: u.username, topicId, postId },
  }));

  await notification.sendBatch(payloads);
}
