/**
 * 会员服务统一门面（按职责拆分至 state / plan / order / lifecycle 四个子模块）
 */
export {
  grantDuration,
  getUserMembershipSummary,
  getManagedMembershipRoles,
  assertRoleNotBoundToPlan,
} from './membershipStateService.js';

export {
  listPlans,
  createPlan,
  updatePlan,
  deletePlan,
  createSku,
  updateSku,
  deleteSku,
} from './membershipPlanService.js';

export {
  buyMembershipWithLedger,
  createPendingMembershipOrder,
  fulfillMembershipOrder,
  cancelMembershipOrder,
  closeOrphanPendingMembershipOrders,
  refundMembershipOrder,
  adminGrantMembership,
  adminRevokeUserMembership,
  listUserMemberships,
  listMembershipOrders,
} from './membershipOrderService.js';

export { processMembershipLifecycle } from './membershipLifecycleService.js';
