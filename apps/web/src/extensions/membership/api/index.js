import apiClient from '@/lib/api';

// ============= 独立会员计划 API =============
export const membershipApi = {
  // 获取公开在售会员等级与周期定价
  async getPlans() {
    return apiClient.get('/membership/plans');
  },

  // 获取当前用户会员状态与生效等级列表
  async getMe() {
    return apiClient.get('/membership/me');
  },

  // 使用站内货币购买/续费/升级会员
  async buy(skuId, idempotencyKey) {
    return apiClient.post('/membership/buy', {
      skuId,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
  },

  // 发起人民币在线支付（支付宝 / 微信支付）
  async createExternalOrder(data) {
    return apiClient.post('/membership/orders/pay', data);
  },

  // 获取会员订单列表（默认查本人，管理员可传 scope: 'all'）
  async getOrders(params = {}) {
    return apiClient.get('/membership/orders', params);
  },

  admin: {
    async getPlans() {
      return apiClient.get('/membership/plans', { includeInactive: true });
    },

    async getRoles() {
      return apiClient.get('/membership/admin/roles');
    },

    async createPlan(data) {
      return apiClient.post('/membership/admin/plans', data);
    },

    async updatePlan(planId, data) {
      return apiClient.request(`/membership/admin/plans/${planId}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      });
    },

    async deletePlan(planId) {
      return apiClient.delete(`/membership/admin/plans/${planId}`);
    },

    async createSku(planId, data) {
      return apiClient.post(`/membership/admin/plans/${planId}/skus`, data);
    },

    async updateSku(skuId, data) {
      return apiClient.request(`/membership/admin/skus/${skuId}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      });
    },

    async deleteSku(skuId) {
      return apiClient.delete(`/membership/admin/skus/${skuId}`);
    },

    async getMembers(params = {}) {
      return apiClient.get('/membership/admin/members', params);
    },

    async grant(data) {
      return apiClient.post('/membership/admin/grant', data);
    },

    async revokeMember(id, reason = '') {
      return apiClient.post(`/membership/admin/members/${id}/revoke`, { reason });
    },

    async revokeOrder(orderNo, reason = '') {
      return apiClient.post(`/membership/admin/orders/${encodeURIComponent(orderNo)}/revoke`, {
        reason,
      });
    },

    async refundOrder(orderNo, reason = '') {
      return apiClient.post(`/membership/admin/orders/${encodeURIComponent(orderNo)}/refund`, {
        reason,
      });
    },

    async cancelOrder(orderNo, reason = '') {
      return apiClient.post(`/membership/admin/orders/${encodeURIComponent(orderNo)}/cancel`, {
        reason,
      });
    },
  },
};
