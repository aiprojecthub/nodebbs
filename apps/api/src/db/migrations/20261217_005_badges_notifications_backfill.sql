-- @version: 3.0.0
-- @scope: extension:badges
-- @description: 勋章扩展存量站内通知回填（获得勋章归入 reward 分类）

UPDATE notifications
SET category = 'reward'
WHERE category = 'system'
  AND type IN ('badge_earned');
