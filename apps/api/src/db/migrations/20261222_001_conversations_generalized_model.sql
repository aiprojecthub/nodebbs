-- @version: 3.1.0
-- @scope: extension:conversations
-- @description: 通用会话底座表结构扩展与存量数据回填（conversations / conversation_participants / messages / message_deletions / user_conversation_preferences）

-- 1. 扩展 conversations 主表（兼容全新库与历史 1v1 库）
CREATE TABLE IF NOT EXISTS conversations (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  type varchar(20) NOT NULL DEFAULT 'direct',
  direct_key varchar(64),
  context_type varchar(40),
  context_id varchar(64),
  title varchar(120),
  avatar varchar(500),
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  last_message_id integer,
  last_message_at timestamptz,
  metadata jsonb,
  user1_id integer REFERENCES users(id) ON DELETE CASCADE,
  user2_id integer REFERENCES users(id) ON DELETE CASCADE,
  user1_unread_count integer NOT NULL DEFAULT 0,
  user2_unread_count integer NOT NULL DEFAULT 0,
  is_deleted_by_user1 boolean NOT NULL DEFAULT false,
  is_deleted_by_user2 boolean NOT NULL DEFAULT false,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  CONSTRAINT conversations_user_pair UNIQUE (user1_id, user2_id)
);

ALTER TABLE conversations ADD COLUMN IF NOT EXISTS type varchar(20) NOT NULL DEFAULT 'direct';
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS direct_key varchar(64);
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS context_type varchar(40);
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS context_id varchar(64);
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS title varchar(120);
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS avatar varchar(500);
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS created_by integer REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS metadata jsonb;

ALTER TABLE conversations ALTER COLUMN user1_id DROP NOT NULL;
ALTER TABLE conversations ALTER COLUMN user2_id DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS conversations_direct_key_uniq
  ON conversations (direct_key)
  WHERE direct_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS conversations_context_idx ON conversations (context_type, context_id);
CREATE INDEX IF NOT EXISTS conversations_type_idx ON conversations (type);
CREATE INDEX IF NOT EXISTS conversations_user1_idx ON conversations (user1_id);
CREATE INDEX IF NOT EXISTS conversations_user2_idx ON conversations (user2_id);
CREATE INDEX IF NOT EXISTS conversations_last_message_at_idx ON conversations (last_message_at);

-- 回填历史 1v1 会话的 direct_key
UPDATE conversations
SET direct_key = 'dm:' || LEAST(user1_id, user2_id)::text || ':' || GREATEST(user1_id, user2_id)::text
WHERE direct_key IS NULL
  AND user1_id IS NOT NULL
  AND user2_id IS NOT NULL;

-- 2. 扩展 messages 消息表
CREATE TABLE IF NOT EXISTS messages (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id integer NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id integer REFERENCES users(id) ON DELETE SET NULL,
  type varchar(20) NOT NULL DEFAULT 'text',
  content text NOT NULL,
  metadata jsonb,
  reply_to_message_id integer,
  client_message_id varchar(64),
  is_recalled boolean NOT NULL DEFAULT false,
  recalled_at timestamptz,
  recipient_id integer REFERENCES users(id) ON DELETE CASCADE,
  is_read boolean NOT NULL DEFAULT false,
  read_at timestamptz,
  is_deleted_by_sender boolean NOT NULL DEFAULT false,
  is_deleted_by_recipient boolean NOT NULL DEFAULT false,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE messages ADD COLUMN IF NOT EXISTS type varchar(20) NOT NULL DEFAULT 'text';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS metadata jsonb;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_message_id integer;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS client_message_id varchar(64);
ALTER TABLE messages ADD COLUMN IF NOT EXISTS is_recalled boolean NOT NULL DEFAULT false;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS recalled_at timestamptz;

ALTER TABLE messages ALTER COLUMN sender_id DROP NOT NULL;
ALTER TABLE messages ALTER COLUMN recipient_id DROP NOT NULL;

-- 历史 messages.read_at 无时区列平滑升级为 timestamptz
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'messages'
      AND column_name = 'read_at'
      AND data_type = 'timestamp without time zone'
  ) THEN
    ALTER TABLE messages
      ALTER COLUMN read_at TYPE timestamptz
      USING read_at AT TIME ZONE 'UTC';
  END IF;
END $$;

-- 历史 messages.sender_id 外键平滑升级：从 ON DELETE CASCADE 改为 ON DELETE SET NULL
DO $$
DECLARE
  fk_rec record;
BEGIN
  FOR fk_rec IN
    SELECT tc.constraint_name
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu
        ON tc.constraint_name = kcu.constraint_name
       AND tc.table_schema = kcu.table_schema
       AND tc.table_name = kcu.table_name
     WHERE tc.table_schema = current_schema()
       AND tc.table_name = 'messages'
       AND tc.constraint_type = 'FOREIGN KEY'
       AND kcu.column_name = 'sender_id'
  LOOP
    EXECUTE format('ALTER TABLE messages DROP CONSTRAINT IF EXISTS %I', fk_rec.constraint_name);
  END LOOP;

  ALTER TABLE messages
    DROP CONSTRAINT IF EXISTS messages_sender_id_users_id_fk;

  ALTER TABLE messages
    ADD CONSTRAINT messages_sender_id_users_id_fk
    FOREIGN KEY (sender_id)
    REFERENCES users(id)
    ON DELETE SET NULL;
END $$;

CREATE INDEX IF NOT EXISTS messages_conversation_idx ON messages (conversation_id);
CREATE INDEX IF NOT EXISTS messages_conversation_id_idx ON messages (conversation_id, id);
CREATE INDEX IF NOT EXISTS messages_sender_idx ON messages (sender_id);
CREATE INDEX IF NOT EXISTS messages_recipient_idx ON messages (recipient_id);
CREATE INDEX IF NOT EXISTS messages_is_read_idx ON messages (is_read);
CREATE INDEX IF NOT EXISTS messages_created_at_idx ON messages (created_at);
CREATE INDEX IF NOT EXISTS messages_conversation_created_at_idx ON messages (conversation_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS messages_client_msg_id_uniq
  ON messages (conversation_id, sender_id, client_message_id)
  WHERE client_message_id IS NOT NULL;

-- 3. 新建 conversation_participants 会话成员表
CREATE TABLE IF NOT EXISTS conversation_participants (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id integer NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role varchar(20) NOT NULL DEFAULT 'member',
  unread_count integer NOT NULL DEFAULT 0,
  last_read_message_id integer,
  last_read_at timestamptz,
  cleared_before_message_id integer,
  is_hidden boolean NOT NULL DEFAULT false,
  is_pinned boolean NOT NULL DEFAULT false,
  pinned_at timestamptz,
  is_muted boolean NOT NULL DEFAULT false,
  left_at timestamptz,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  CONSTRAINT conversation_participants_conv_user_uniq UNIQUE (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS conversation_participants_conv_idx
  ON conversation_participants (conversation_id);
CREATE INDEX IF NOT EXISTS conversation_participants_user_list_idx
  ON conversation_participants (user_id, is_hidden, is_pinned, updated_at);
CREATE INDEX IF NOT EXISTS conversation_participants_user_unread_idx
  ON conversation_participants (user_id)
  WHERE unread_count > 0 AND is_hidden = false;

-- 回填历史 1v1 会话的 user1 与 user2 参与状态
INSERT INTO conversation_participants (
  conversation_id,
  user_id,
  role,
  unread_count,
  last_read_message_id,
  last_read_at,
  cleared_before_message_id,
  is_hidden,
  created_at,
  updated_at
)
SELECT
  c.id,
  c.user1_id,
  'member',
  CASE WHEN c.is_deleted_by_user1 THEN 0 ELSE COALESCE(c.user1_unread_count, 0) END,
  (
    SELECT MAX(m.id)
    FROM messages m
    WHERE m.conversation_id = c.id
      AND (m.sender_id = c.user1_id OR (m.recipient_id = c.user1_id AND m.is_read = true))
  ),
  (
    SELECT MAX(m.read_at)
    FROM messages m
    WHERE m.conversation_id = c.id
      AND m.recipient_id = c.user1_id
      AND m.is_read = true
  ),
  CASE WHEN c.is_deleted_by_user1 THEN c.last_message_id ELSE NULL END,
  COALESCE(c.is_deleted_by_user1, false),
  COALESCE(c.created_at, now()),
  COALESCE(c.updated_at, now())
FROM conversations c
WHERE c.user1_id IS NOT NULL
ON CONFLICT (conversation_id, user_id) DO NOTHING;

INSERT INTO conversation_participants (
  conversation_id,
  user_id,
  role,
  unread_count,
  last_read_message_id,
  last_read_at,
  cleared_before_message_id,
  is_hidden,
  created_at,
  updated_at
)
SELECT
  c.id,
  c.user2_id,
  'member',
  CASE WHEN c.is_deleted_by_user2 THEN 0 ELSE COALESCE(c.user2_unread_count, 0) END,
  (
    SELECT MAX(m.id)
    FROM messages m
    WHERE m.conversation_id = c.id
      AND (m.sender_id = c.user2_id OR (m.recipient_id = c.user2_id AND m.is_read = true))
  ),
  (
    SELECT MAX(m.read_at)
    FROM messages m
    WHERE m.conversation_id = c.id
      AND m.recipient_id = c.user2_id
      AND m.is_read = true
  ),
  CASE WHEN c.is_deleted_by_user2 THEN c.last_message_id ELSE NULL END,
  COALESCE(c.is_deleted_by_user2, false),
  COALESCE(c.created_at, now()),
  COALESCE(c.updated_at, now())
FROM conversations c
WHERE c.user2_id IS NOT NULL
ON CONFLICT (conversation_id, user_id) DO NOTHING;

-- 4. 新建 message_deletions 按人单条删除表并回填存量软删记录
CREATE TABLE IF NOT EXISTS message_deletions (
  message_id integer NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now(),
  CONSTRAINT message_deletions_pk PRIMARY KEY (message_id, user_id)
);

CREATE INDEX IF NOT EXISTS message_deletions_user_idx ON message_deletions (user_id);

INSERT INTO message_deletions (message_id, user_id, created_at)
SELECT m.id, m.sender_id, COALESCE(m.updated_at, now())
FROM messages m
WHERE m.is_deleted_by_sender = true AND m.sender_id IS NOT NULL
ON CONFLICT (message_id, user_id) DO NOTHING;

INSERT INTO message_deletions (message_id, user_id, created_at)
SELECT m.id, m.recipient_id, COALESCE(m.updated_at, now())
FROM messages m
WHERE m.is_deleted_by_recipient = true AND m.recipient_id IS NOT NULL
ON CONFLICT (message_id, user_id) DO NOTHING;

-- 5. 新建 user_conversation_preferences 用户站内信偏好表并从 users.message_permission 回填
CREATE TABLE IF NOT EXISTS user_conversation_preferences (
  user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  permission varchar(20) NOT NULL DEFAULT 'everyone',
  updated_at timestamptz DEFAULT now()
);

INSERT INTO user_conversation_preferences (user_id, permission, updated_at)
SELECT
  u.id,
  CASE
    WHEN u.message_permission IN ('everyone', 'existing_only', 'disabled') THEN u.message_permission
    WHEN u.message_permission = 'followers' THEN 'existing_only'
    WHEN u.message_permission IS NULL THEN 'everyone'
    ELSE 'disabled'
  END,
  COALESCE(u.updated_at, now())
FROM users u
ON CONFLICT (user_id) DO NOTHING;
