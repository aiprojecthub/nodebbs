-- @version: 3.0.0
-- @scope: core
-- @description: 新增系统级权限 system.bypass_rate_limit（豁免访问限速）并为内置 admin 角色授权

INSERT INTO permissions (slug, name, description, module, action, is_system)
VALUES (
  'system.bypass_rate_limit',
  '豁免访问限速',
  '允许拥有此权限的角色跳过全局与分级访问限速（认证防爆破接口仍受安全策略保护）',
  'system',
  'bypass_rate_limit',
  true
)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.slug = 'admin'
  AND p.slug = 'system.bypass_rate_limit'
ON CONFLICT (role_id, permission_id) DO NOTHING;
