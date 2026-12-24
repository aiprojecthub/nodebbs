-- @version: 3.1.0
-- @scope: module:forum
-- @description: 移除话题列表未读追踪功能：清理 subscriptions 表中的历史 tracking 记录（归入默认 normal）；按平滑迁移规范暂不删除 topic_user_reads 表

-- normal 级别在 subscriptions 表中以「无记录」表示，幂等删除历史 tracking 记录即可无损归一为 normal
DO $$
BEGIN
  IF to_regclass('public.subscriptions') IS NOT NULL THEN
    DELETE FROM subscriptions
    WHERE level = 'tracking';
  END IF;
END $$;
