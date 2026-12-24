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

-- 3. 升级迁移旧版 reports 明细表（Expand → Backfill，保留 reports_legacy_v3 备查，避免单版本破坏性删表）
DO $$
DECLARE
  v_case_id integer;
  v_pending_group record;
  v_closed_row record;
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_name = 'reports'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'reports' AND column_name = 'case_id'
  ) THEN
    ALTER TABLE reports RENAME TO reports_legacy_v3;
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid = 'reports_legacy_v3'::regclass
        AND conname = 'reports_pkey'
    ) THEN
      ALTER TABLE reports_legacy_v3 RENAME CONSTRAINT reports_pkey TO reports_legacy_v3_pkey;
    END IF;
    ALTER SEQUENCE IF EXISTS reports_id_seq RENAME TO reports_legacy_v3_id_seq;
    ALTER INDEX IF EXISTS reports_reporter_idx RENAME TO reports_legacy_v3_reporter_idx;
    ALTER INDEX IF EXISTS reports_type_idx RENAME TO reports_legacy_v3_type_idx;
    ALTER INDEX IF EXISTS reports_target_idx RENAME TO reports_legacy_v3_target_idx;
    ALTER INDEX IF EXISTS reports_status_idx RENAME TO reports_legacy_v3_status_idx;

    CREATE TABLE reports (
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

    -- 回填 pending 记录：按 (report_type, target_id) 归并为单个待处理案件
    FOR v_pending_group IN
      SELECT
        report_type,
        target_id,
        COUNT(DISTINCT reporter_id)::integer AS report_count,
        MIN(created_at) AS first_created_at,
        MAX(created_at) AS latest_reported_at
      FROM reports_legacy_v3
      WHERE status = 'pending'
      GROUP BY report_type, target_id
    LOOP
      INSERT INTO report_cases (
        report_type, target_id, status, report_count, priority, max_severity,
        reason_summary, latest_reported_at, created_at, updated_at
      )
      VALUES (
        v_pending_group.report_type,
        v_pending_group.target_id,
        'pending',
        GREATEST(v_pending_group.report_count, 1),
        15 + LEAST(GREATEST(v_pending_group.report_count - 1, 0) * 10, 100),
        'low',
        jsonb_build_object('other', GREATEST(v_pending_group.report_count, 1)),
        COALESCE(v_pending_group.latest_reported_at, now()),
        COALESCE(v_pending_group.first_created_at, now()),
        COALESCE(v_pending_group.latest_reported_at, now())
      )
      RETURNING id INTO v_case_id;

      INSERT INTO reports (
        case_id, report_type, target_id, reporter_id, reason_category, reason, created_at, updated_at
      )
      SELECT DISTINCT ON (reporter_id)
        v_case_id, report_type, target_id, reporter_id, 'other', reason, created_at, updated_at
      FROM reports_legacy_v3
      WHERE status = 'pending'
        AND report_type = v_pending_group.report_type
        AND target_id = v_pending_group.target_id
      ORDER BY reporter_id, created_at DESC, id DESC;
    END LOOP;

    -- 回填历史已结案记录（resolved / dismissed）：逐条建案保留原始处理人与备注
    FOR v_closed_row IN
      SELECT *
      FROM reports_legacy_v3
      WHERE status <> 'pending'
    LOOP
      INSERT INTO report_cases (
        report_type, target_id, status, report_count, priority, max_severity,
        reason_summary, latest_reported_at, resolved_by, resolved_at, resolver_note,
        created_at, updated_at
      )
      VALUES (
        v_closed_row.report_type,
        v_closed_row.target_id,
        CASE WHEN v_closed_row.status = 'dismissed' THEN 'dismissed' ELSE 'resolved' END,
        1,
        15,
        'low',
        jsonb_build_object('other', 1),
        COALESCE(v_closed_row.created_at, now()),
        v_closed_row.resolved_by,
        v_closed_row.resolved_at,
        v_closed_row.resolver_note,
        COALESCE(v_closed_row.created_at, now()),
        COALESCE(v_closed_row.updated_at, now())
      )
      RETURNING id INTO v_case_id;

      INSERT INTO reports (
        case_id, report_type, target_id, reporter_id, reason_category, reason, created_at, updated_at
      )
      VALUES (
        v_case_id,
        v_closed_row.report_type,
        v_closed_row.target_id,
        v_closed_row.reporter_id,
        'other',
        v_closed_row.reason,
        v_closed_row.created_at,
        v_closed_row.updated_at
      );
    END LOOP;
  END IF;

  -- 幂等回填历史迁移案件的 target_user_id（确保禁止自审护栏、用户级处罚与累犯画像正常生效）
  UPDATE report_cases rc
  SET target_user_id = u.id
  FROM users u
  WHERE rc.report_type = 'user'
    AND rc.target_id = u.id
    AND rc.target_user_id IS NULL;

  IF to_regclass('topics') IS NOT NULL THEN
    UPDATE report_cases rc
    SET target_user_id = u.id
    FROM topics t
    INNER JOIN users u ON u.id = t.user_id
    WHERE rc.report_type = 'topic'
      AND rc.target_id = t.id
      AND rc.target_user_id IS NULL;
  END IF;

  IF to_regclass('posts') IS NOT NULL THEN
    UPDATE report_cases rc
    SET target_user_id = u.id
    FROM posts p
    INNER JOIN users u ON u.id = p.user_id
    WHERE rc.report_type = 'post'
      AND rc.target_id = p.id
      AND rc.target_user_id IS NULL;
  END IF;

  IF to_regclass('messages') IS NOT NULL THEN
    UPDATE report_cases rc
    SET target_user_id = u.id
    FROM messages m
    INNER JOIN users u ON u.id = m.sender_id
    WHERE rc.report_type = 'message'
      AND rc.target_id = m.id
      AND rc.target_user_id IS NULL;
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
  '允许用户举报违规内容或用户（支持配置频率限制、账号注册时长与生效时间段条件）',
  'report',
  'create',
  true
)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE (r.slug IN ('admin', 'user') OR r.is_default = true)
  AND p.slug = 'report.create'
ON CONFLICT (role_id, permission_id) DO NOTHING;
