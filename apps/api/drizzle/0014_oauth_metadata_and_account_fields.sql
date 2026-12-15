-- OAuth / OIDC 元数据驱动与三方账号通道快照字段迁移。
-- 手写迁移（drizzle-kit generate 因既有 snapshot 冲突暂不可用），幂等安全，可重复执行。

-- 1. oauth_providers 增加驱动类型、内置标记与自定义图标 URL
ALTER TABLE "oauth_providers"
  ADD COLUMN IF NOT EXISTS "type" varchar(50) DEFAULT 'custom' NOT NULL,
  ADD COLUMN IF NOT EXISTS "is_builtin" boolean DEFAULT true NOT NULL,
  ADD COLUMN IF NOT EXISTS "icon_url" varchar(500);

-- 回填存量内置提供商的驱动类型（不覆盖已有自定义配置）
UPDATE "oauth_providers"
SET "type" = "provider", "is_builtin" = true
WHERE "type" = 'custom'
  AND "provider" IN (
    'github',
    'google',
    'apple',
    'wechat_open',
    'wechat_mp',
    'wechat_miniprogram'
  );

-- 2. accounts 增加最近登录通道与第三方展示标识快照
ALTER TABLE "accounts"
  ADD COLUMN IF NOT EXISTS "channel" varchar(50),
  ADD COLUMN IF NOT EXISTS "provider_display_name" varchar(255);
