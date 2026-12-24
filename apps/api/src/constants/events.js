/**
 * 事件总线 - 事件名常量
 * 所有事件的 emit/on 均应通过此文件的常量引用，避免字符串硬编码。
 *
 * Payload 约定（仅传递必要非敏感字段，避免泄露密码/邮箱/手机号等内部状态）：
 *   TOPIC_CREATED → { id, userId, title, slug, categoryId, createdAt }
 *   TOPIC_PENDING → { id, userId, title, slug, categoryId, createdAt }
 *   POST_CREATED  → { id, userId, topicId, postNumber, replyToPostId, createdAt }
 *   POST_PENDING  → { id, userId, topicId, postNumber, createdAt }
 *   POST_LIKED    → { postId, postAuthorId, userId }
 *   USER_REGISTERED → { userId, username, name, method, createdAt }
 *   USER_BANNED   → { userId, username, bannedBy, reason, bannedUntil }
 *   USER_UNBANNED → { userId, username, unbannedBy }
 *   USER_CHECKIN  → { userId, streak }
 *   USER_DELETION_REQUESTED → { userId, username }
 *   USER_DELETED  → { userId, username }
 *   USER_PREFERENCE_UPDATED → { userId, messagePermission, contentVisibility }
 *   REPORT_CREATED → { id, caseId, reportType, targetId, targetUserId, reporterId, reasonCategory, severity, reportCount, reason, createdAt }
 *   REPORT_CASE_RESOLVED → { caseId, reportType, targetId, targetUserId, verdict, resolvedBy, resolutionActions, resolvedAt }
 *   MODERATION_ITEM_CREATED → { id, targetType, targetId, mode, operation, triggerSource, submittedBy, scopeKey, createdAt }
 *   MODERATION_ITEM_REVIEWED → { id, targetType, targetId, mode, operation, action, status, submittedBy, reviewedBy, reason, resolutionActions, reviewedAt }
 *   PAYMENT_ORDER_PAID → { orderNo, bizType, bizOrderNo, userId, amount, currency, provider, paidAt }
 *   RBAC_ROLE_PERMISSIONS_CHANGED → { roleId, roleSlug }
 *   BADGE_DELETED → { badgeId }
 *   NOTIFICATION_CREATED → { id, userId, category, type, targetType, targetId, triggeredByUserId, createdAt }
 *   CONVERSATION_MESSAGE_CREATED → { conversationId, conversationType, messageId, senderId, recipientIds, type, content, metadata, createdAt }
 *   CONVERSATION_MESSAGE_RECALLED → { conversationId, messageId, recalledBy, participantIds, recalledAt }
 *   CONVERSATION_READ → { conversationId, userId, participantIds, lastReadMessageId, readAt }
 */
export const EVENTS = {
  TOPIC_CREATED: 'topic.created',
  TOPIC_PENDING: 'topic.pending',
  POST_CREATED: 'post.created',
  POST_PENDING: 'post.pending',
  POST_LIKED: 'post.liked',
  USER_REGISTERED: 'user.registered',
  USER_BANNED: 'user.banned',
  USER_UNBANNED: 'user.unbanned',
  USER_CHECKIN: 'user.checkin',
  USER_DELETION_REQUESTED: 'user.deletion_requested',
  USER_DELETED: 'user.deleted',
  USER_PREFERENCE_UPDATED: 'user.preference_updated',
  REPORT_CREATED: 'report.created',
  REPORT_CASE_RESOLVED: 'report.case_resolved',
  MODERATION_ITEM_CREATED: 'moderation.item_created',
  MODERATION_ITEM_REVIEWED: 'moderation.item_reviewed',
  PAYMENT_ORDER_PAID: 'payment.order_paid',
  RBAC_ROLE_PERMISSIONS_CHANGED: 'rbac.role_permissions_changed',
  BADGE_DELETED: 'badge.deleted',
  NOTIFICATION_CREATED: 'notification.created',
  CONVERSATION_MESSAGE_CREATED: 'conversations.message_created',
  CONVERSATION_MESSAGE_RECALLED: 'conversations.message_recalled',
  CONVERSATION_READ: 'conversations.read',
};
