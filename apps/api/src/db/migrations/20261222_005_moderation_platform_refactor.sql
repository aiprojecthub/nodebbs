-- @version: 3.1.0
-- @scope: core
-- @description: 内容审核平台化重构：扩展 moderation_items 控制面字段与待审唯一索引，新增 system.bypass_moderation 免审权限

-- 1. 扩展 moderation_items 队列控制面字段（幂等）
ALTER TABLE moderation_items
  ADD COLUMN IF NOT EXISTS mode varchar(20) NOT NULL DEFAULT 'gate',
  ADD COLUMN IF NOT EXISTS operation varchar(20) NOT NULL DEFAULT 'create',
  ADD COLUMN IF NOT EXISTS scope_key varchar(80),
  ADD COLUMN IF NOT EXISTS trigger_source varchar(30) NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS risk_signals jsonb,
  ADD COLUMN IF NOT EXISTS resolution_actions jsonb,
  ADD COLUMN IF NOT EXISTS meta jsonb;

-- 2. 回填存量数据 mode：带 field 或 payload 的视为 stage 字段暂存类
UPDATE moderation_items
SET mode = 'stage'
WHERE mode = 'gate'
  AND (field IS NOT NULL OR payload IS NOT NULL);

-- 3. 合并清理历史可能并存的重复 pending 项（保留最新一条，其余置为 cancelled），确保唯一索引创建成功
WITH ranked AS (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY target_type, target_id
           ORDER BY created_at DESC, id DESC
         ) AS rn
  FROM moderation_items
  WHERE status = 'pending'
)
UPDATE moderation_items
SET status = 'cancelled',
    reason = COALESCE(reason, '重复待审项自动合并清理')
WHERE id IN (SELECT id FROM ranked WHERE rn > 1);

-- 4. 补齐待审部分唯一索引与复合筛选索引
CREATE UNIQUE INDEX IF NOT EXISTS moderation_items_active_pending_uidx
  ON moderation_items (target_type, target_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS moderation_items_status_type_created_idx
  ON moderation_items (status, target_type, created_at DESC);

CREATE INDEX IF NOT EXISTS moderation_items_status_scope_created_idx
  ON moderation_items (status, scope_key, created_at DESC);

-- 5. 新增 system.bypass_moderation 免审权限并为内置 admin 角色授权
INSERT INTO permissions (slug, name, description, module, action, is_system)
VALUES (
  'system.bypass_moderation',
  '豁免内容审核',
  '允许持有该权限的角色跳过常规人工先审后发流程（支持按账号注册天数、限定分类与生效时间段精细化配置；仍受高危自动拦截约束）',
  'system',
  'bypass_moderation',
  true
)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.slug = 'admin'
  AND p.slug = 'system.bypass_moderation'
ON CONFLICT (role_id, permission_id) DO NOTHING;
