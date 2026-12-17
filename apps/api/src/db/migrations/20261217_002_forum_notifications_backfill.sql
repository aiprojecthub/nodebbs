-- @version: 3.0.0
-- @scope: module:forum
-- @description: 论坛模块存量站内通知回填（category、topic_id/post_id 迁移至 target_type/target_id 与 metadata、replyTarget 语义）

-- 1. 回填论坛模块通知大类
UPDATE notifications
SET category = CASE
  WHEN type IN ('reply', 'topic_reply', 'like', 'mention') THEN 'interaction'
  WHEN type IN ('lottery_won', 'lottery_lost', 'lottery_drawn') THEN 'reward'
  ELSE category
END
WHERE category = 'system'
  AND type IN ('reply', 'topic_reply', 'like', 'mention', 'lottery_won', 'lottery_lost', 'lottery_drawn');

-- 2. 回填 topic_id / post_id 至通用 target_type / target_id 与 metadata
UPDATE notifications
SET
  target_type = COALESCE(target_type, CASE WHEN post_id IS NOT NULL THEN 'post' WHEN topic_id IS NOT NULL THEN 'topic' ELSE NULL END),
  target_id = COALESCE(target_id, post_id, topic_id),
  metadata = (CASE WHEN jsonb_typeof(metadata) = 'object' THEN metadata ELSE '{}'::jsonb END)
    || CASE WHEN topic_id IS NOT NULL AND NOT ((CASE WHEN jsonb_typeof(metadata) = 'object' THEN metadata ELSE '{}'::jsonb END) ? 'topicId') THEN jsonb_build_object('topicId', topic_id) ELSE '{}'::jsonb END
    || CASE WHEN post_id IS NOT NULL AND NOT ((CASE WHEN jsonb_typeof(metadata) = 'object' THEN metadata ELSE '{}'::jsonb END) ? 'postId') THEN jsonb_build_object('postId', post_id) ELSE '{}'::jsonb END
WHERE (topic_id IS NOT NULL OR post_id IS NOT NULL)
  AND (
    target_type IS NULL
    OR target_id IS NULL
    OR (topic_id IS NOT NULL AND NOT ((CASE WHEN jsonb_typeof(metadata) = 'object' THEN metadata ELSE '{}'::jsonb END) ? 'topicId'))
    OR (post_id IS NOT NULL AND NOT ((CASE WHEN jsonb_typeof(metadata) = 'object' THEN metadata ELSE '{}'::jsonb END) ? 'postId'))
  );

-- 3. 回填历史 reply 通知的 replyTarget 语义：先排除「回复了你的话题」，避免被 '%回复了你%' 误判为 'post'
UPDATE notifications
SET metadata = (CASE WHEN jsonb_typeof(metadata) = 'object' THEN metadata ELSE '{}'::jsonb END)
  || jsonb_build_object(
    'replyTarget',
    CASE
      WHEN message NOT LIKE '%回复了你的话题%'
        AND (message LIKE '%帖子%' OR message LIKE '%回复了你%')
      THEN 'post'
      ELSE 'topic'
    END
  )
WHERE type = 'reply'
  AND NOT ((CASE WHEN jsonb_typeof(metadata) = 'object' THEN metadata ELSE '{}'::jsonb END) ? 'replyTarget');
