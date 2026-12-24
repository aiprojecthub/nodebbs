-- @version: 3.1.0
-- @scope: extension:conversations
-- @description: 新增站内信 RBAC 权限点（conversation.send / conversation.initiate / conversation.bypass_privacy）并补齐内置角色默认授权

INSERT INTO permissions (slug, name, description, module, action, is_system)
VALUES
  (
    'conversation.send',
    '发送站内信',
    '在已有站内信会话中发送和回复消息（条件未配置时回退至系统配置默认值）',
    'conversation',
    'send',
    true
  ),
  (
    'conversation.initiate',
    '发起新站内信',
    '向无历史记录的陌生用户主动发起新会话（条件未配置时回退至系统配置默认值）',
    'conversation',
    'initiate',
    true
  ),
  (
    'conversation.bypass_privacy',
    '穿透站内信限制',
    '允许跳过对方隐私设置、普通拉黑与全站发送开关（适用于管理员、版主或官方客服）',
    'conversation',
    'bypass_privacy',
    true
  )
ON CONFLICT (slug) DO NOTHING;

-- 内置 admin 角色拥有全部站内信权限
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.slug = 'admin'
  AND p.slug IN ('conversation.send', 'conversation.initiate', 'conversation.bypass_privacy')
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- 内置 admin / user 角色以及自定义默认角色默认拥有发送与发起新站内信权限（确保存量站点升级零破坏，管理员可在角色管理中按需收紧或差异化配额）
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE (r.slug IN ('admin', 'user') OR r.is_default = true)
  AND p.slug IN ('conversation.send', 'conversation.initiate')
ON CONFLICT (role_id, permission_id) DO NOTHING;
