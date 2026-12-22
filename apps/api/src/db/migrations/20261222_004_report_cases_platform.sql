-- @version: 3.1.0
-- @scope: core
-- @description: 举报管理平台化重构：新建 report_cases 聚合案件表、精简 reports 明细表、移除未发布的 conversation_report_snapshots 并新增 report.create 权限

-- 1. 清理未发布的站内信独立取证快照表（已统一收口至底座 reports.evidence_snapshot）
DROP TABLE IF EXISTS conversation_report_snapshots;

-- 2. 新建举报案件聚合表 report_cases
CREATE TABLE IF NOT EXISTS report_cases (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  report_type varchar(50) NOT NULL,
  target_id integer NOT NULL,
  target_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  status varchar(20) NOT NULL DEFAULT 'pending',
  report_count integer NOT NULL DEFAULT 1,
  priority integer NOT NULL DEFAULT 0,
  max_severity varchar(20) NOT NULL DEFAULT 'low',
  reason_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  target_snapshot jsonb,
  latest_reported_at timestamptz NOT NULL DEFAULT now(),
  resolved_by integer REFERENCES users(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  resolution_actions jsonb,
  resolver_note text,
  reopened_count integer NOT NULL DEFAULT 0,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS report_cases_active_target_uidx
  ON report_cases (report_type, target_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS report_cases_status_priority_idx
  ON report_cases (status, priority DESC, latest_reported_at DESC);

CREATE INDEX IF NOT EXISTS report_cases_target_idx
  ON report_cases (report_type, target_id);

CREATE INDEX IF NOT EXISTS report_cases_target_user_idx
  ON report_cases (target_user_id);

CREATE INDEX IF NOT EXISTS report_cases_type_status_idx
  ON report_cases (report_type, status);

-- 3. 精简重建 reports 明细表（若仍为旧结构则重建，已升级则跳过，保证幂等）
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'reports'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'reports' AND column_name = 'case_id'
  ) THEN
    DROP TABLE reports CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS reports (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id integer NOT NULL REFERENCES report_cases(id) ON DELETE CASCADE,
  report_type varchar(50) NOT NULL,
  target_id integer NOT NULL,
  reporter_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason_category varchar(50) NOT NULL DEFAULT 'other',
  reason text NOT NULL,
  evidence_snapshot jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS reports_case_reporter_uidx
  ON reports (case_id, reporter_id);

CREATE INDEX IF NOT EXISTS reports_case_idx
  ON reports (case_id);

CREATE INDEX IF NOT EXISTS reports_target_reporter_idx
  ON reports (report_type, target_id, reporter_id);

CREATE INDEX IF NOT EXISTS reports_reporter_idx
  ON reports (reporter_id);

-- 4. 新增 report.create RBAC 权限点及内置角色默认授权
INSERT INTO permissions (slug, name, description, module, action, is_system)
VALUES (
  'report.create',
  '提交举报',
  '允许用户举报违规内容或用户（支持配置频率限制与账号注册时长条件）',
  'report',
  'create',
  true
)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.slug IN ('admin', 'user')
  AND p.slug = 'report.create'
ON CONFLICT (role_id, permission_id) DO NOTHING;
