-- @version: 3.1.0
-- @scope: conversations
-- @description: 清理 v3.0 遗留的站内信通知记录（新站内信已独立于通知铃铛体系，消息正文与未读数已迁移至 conversations 表）

DELETE FROM notifications
WHERE type = 'message';
