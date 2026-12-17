-- @version: 3.0.0
-- @scope: extension:rewards
-- @description: 打赏扩展存量站内通知回填（打赏与赠礼归入 reward 分类）

UPDATE notifications
SET category = 'reward'
WHERE category = 'system'
  AND type IN ('reward', 'reward_topic', 'reward_reply', 'gift_received');
