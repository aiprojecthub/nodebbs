-- @version: 3.0.0
-- @scope: extension:social
-- @description: 社交扩展存量站内通知回填（私信与关注归入 social 分类）

UPDATE notifications
SET category = 'social'
WHERE category = 'system'
  AND type IN ('message', 'follow');
