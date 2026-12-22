-- @version: 3.1.0
-- @scope: extension:conversations
-- @description: 新增站内信举报上下文证据快照表 conversation_report_snapshots

CREATE TABLE IF NOT EXISTS conversation_report_snapshots (
  report_id integer PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
  report_type varchar(20) NOT NULL,
  conversation_id integer NOT NULL,
  target_message_id integer,
  reporter_id integer REFERENCES users(id) ON DELETE SET NULL,
  snapshot jsonb NOT NULL,
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS conversation_report_snapshots_conv_idx
  ON conversation_report_snapshots (conversation_id);
