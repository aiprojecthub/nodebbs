/**
 * 操作日志常量
 */

export const OPLOG_ACTIONS = {
  APPROVE: 'approve',
  REJECT: 'reject',
  BAN: 'ban',
  UNBAN: 'unban',
  USERNAME_CHANGE: 'username_change',
  EMAIL_BIND: 'email_bind',
  PHONE_BIND: 'phone_bind',
  EMAIL_CHANGE: 'email_change',
  PHONE_CHANGE: 'phone_change',
  REQUEST_DELETION: 'request_deletion',
  RESTORE: 'restore',
  ANONYMIZE: 'anonymize',
  EDIT_RESUBMIT: 'edit_resubmit',
  RESUBMIT: 'resubmit',
  REPORT_RESOLVE: 'report_resolve',
  REPORT_DISMISS: 'report_dismiss',
  REPORT_REOPEN: 'report_reopen',
  WARN: 'warn',
  OAUTH_LINK: 'oauth_link',
  OAUTH_UNLINK: 'oauth_unlink',
  DELETE_REVISION: 'delete_revision',
  CLEAR_REVISIONS: 'clear_revisions',
  SETTING_UPDATE: 'setting_update',
  MEMBERSHIP_GRANT: 'membership_grant',
  MEMBERSHIP_REVOKE: 'membership_revoke',
  MEMBERSHIP_REFUND: 'membership_refund',
  MEMBERSHIP_PLAN_UPDATE: 'membership_plan_update',
  SHOP_GRANT: 'shop_grant',
  SHOP_REVOKE: 'shop_revoke',
  SHOP_REFUND: 'shop_refund',
  SHOP_SHIP: 'shop_ship',
  PAYMENT_REFUND: 'payment_refund',
  PAYMENT_PROVIDER_UPDATE: 'payment_provider_update',
  LEDGER_OPERATION: 'ledger_operation',
};

export const OPLOG_TARGET_TYPES = {
  TOPIC: 'topic',
  POST: 'post',
  USER: 'user',
  REPORT: 'report',
  SETTING: 'setting',
};

/** 所有合法 action 值集合，用于服务层验证 */
export const VALID_ACTIONS = new Set(Object.values(OPLOG_ACTIONS));

/** 所有合法 targetType 值集合 */
export const VALID_TARGET_TYPES = new Set(Object.values(OPLOG_TARGET_TYPES));
