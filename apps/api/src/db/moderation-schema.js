/**
 * 平台级通用内容审核 schema。
 *
 * 控制面：moderation_items 为全站统一审核队列（单一队列 / 审核台 / 策略决策 / 审计 / 扩展点）。
 * 数据面：gate 类业务表（如 topics/posts）保留 approval_status 冗余投影，读路径不变；
 *         stage 类（含字段暂存及已过审内容修订）待审期间线上保持旧值，新值暂存 payload，通过后写回。
 *
 * 依赖方向：db/moderation-schema → core（仅引用 users 表与公共列）。与 rbac-schema.js 同款循环安全：
 *   本文件在 schema.js 末尾被 `export *`，users 已先定义，且此处仅在 references()/relations 内惰性引用。
 */
import {
  pgTable,
  varchar,
  text,
  integer,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from './schema.js';
import { $defaults } from './columns.js';

// ============ Moderation Items (通用审核队列) ============
export const moderationItems = pgTable(
  'moderation_items',
  {
    ...$defaults,
    // 目标类型：如 'topic' | 'post' | 'user_name' | 'user_avatar' | 'user_bio' | 'reward_message' ...
    targetType: varchar('target_type', { length: 40 }).notNull(),
    // 业务行 ID（topic.id / post.id / user.id / postReward.id ...）
    targetId: integer('target_id').notNull(),
    // 审核模型：gate（行门禁，未通过前隐藏）| stage（暂存新值，线上保留旧值，通过后写回）
    mode: varchar('mode', { length: 20 }).notNull().default('gate'),
    // 操作语义：create（新建）| edit（已发布内容编辑/恢复）| resubmit（被拒内容重提）
    operation: varchar('operation', { length: 20 }).notNull().default('create'),
    // 通用业务范围键（如 'category:12'，用于数据库层分权过滤，底座零业务感知）
    scopeKey: varchar('scope_key', { length: 80 }),
    // 字段级暂存类型使用（如 'name' | 'avatar' | 'bio' | 'message'）；行级为 null
    field: varchar('field', { length: 40 }),
    // 提交者（内容作者）
    submittedBy: integer('submitted_by').references(() => users.id, {
      onDelete: 'cascade',
    }),
    // 审核状态：pending | approved | rejected | cancelled
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    // 触发来源：manual（人工先审策略）| auto_screener（自动预审命中风险）| resubmit（驳回重提）
    triggerSource: varchar('trigger_source', { length: 30 }).notNull().default('manual'),
    // 自动预审命中的结构化风险信号数组（[{ code, label, detail, severity, screener }]）
    riskSignals: jsonb('risk_signals'),
    // 暂存新值（stage 模式用，含字段值或已过审内容修订载荷；gate 模式为 null）
    payload: jsonb('payload'),
    // 统一声明式展示快照（{ title, excerpt, content, href, hrefLabel, diff, media, meta }）
    snapshot: jsonb('snapshot'),
    // 业务私有元数据（如预扣积分退还凭证等，供通过/驳回/取消副作用幂等消费）
    meta: jsonb('meta'),
    // 驳回/处理备注
    reason: text('reason'),
    // 审批时执行的联动处置记录（如 delete_target / ban_user 等）
    resolutionActions: jsonb('resolution_actions'),
    // 审核人
    reviewedBy: integer('reviewed_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('moderation_items_active_pending_uidx')
      .on(table.targetType, table.targetId)
      .where(sql`${table.status} = 'pending'`),
    index('moderation_items_status_idx').on(table.status),
    index('moderation_items_target_idx').on(table.targetType, table.targetId),
    index('moderation_items_submitted_by_idx').on(table.submittedBy),
    index('moderation_items_created_at_idx').on(table.createdAt),
    index('moderation_items_status_type_created_idx').on(
      table.status,
      table.targetType,
      table.createdAt.desc()
    ),
    index('moderation_items_status_scope_created_idx').on(
      table.status,
      table.scopeKey,
      table.createdAt.desc()
    ),
  ]
);
