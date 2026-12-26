import apiClient from '@/lib/api';

// ============= 商城系统 API =============
export const shopApi = {
  async getItems(params = {}) {
    return apiClient.get('/shop/items', params);
  },

  async getItem(itemId) {
    return apiClient.get(`/shop/items/${itemId}`);
  },

  async buyItem(itemId, quantity = 1, optionsOrKey) {
    const opts =
      typeof optionsOrKey === 'string'
        ? { idempotencyKey: optionsOrKey }
        : (optionsOrKey || {});
    return apiClient.post(`/shop/items/${itemId}/buy`, {
      quantity,
      ...(opts.buyerFormData ? { buyerFormData: opts.buyerFormData } : {}),
      ...(opts.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {}),
    });
  },

  async giftItem(itemId, recipientId, message, quantity = 1, optionsOrKey) {
    const opts =
      typeof optionsOrKey === 'string'
        ? { idempotencyKey: optionsOrKey }
        : (optionsOrKey || {});
    return apiClient.post(`/shop/items/${itemId}/gift`, {
      recipientId,
      message,
      quantity,
      ...(opts.buyerFormData ? { buyerFormData: opts.buyerFormData } : {}),
      ...(opts.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {}),
    });
  },

  async createExternalOrder(data) {
    return apiClient.post('/shop/orders/pay', data);
  },

  async getOrders(params = {}) {
    return apiClient.get('/shop/orders', params);
  },

  async getMyItems(params = {}) {
    return apiClient.get('/shop/my-items', params);
  },

  async equipItem(userItemId) {
    return apiClient.post(`/shop/my-items/${userItemId}/equip`);
  },

  async unequipItem(userItemId) {
    return apiClient.post(`/shop/my-items/${userItemId}/unequip`);
  },

  admin: {
    async getItems(params = {}) {
      return apiClient.get('/shop/items', { ...params, includeInactive: true });
    },

    async createItem(data) {
      return apiClient.post('/shop/items', data);
    },

    async updateItem(itemId, data) {
      return apiClient.request(`/shop/items/${itemId}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      });
    },

    async deleteItem(itemId) {
      return apiClient.delete(`/shop/items/${itemId}`);
    },

    async grantItem(itemId, data) {
      return apiClient.post(`/shop/admin/items/${itemId}/grant`, data);
    },

    async shipOrder(orderNo, data = {}) {
      return apiClient.post(`/shop/orders/${encodeURIComponent(orderNo)}/ship`, data);
    },

    async refundOrder(orderNo, data = {}) {
      return apiClient.post(`/shop/orders/${encodeURIComponent(orderNo)}/refund`, data);
    },

    async revokeOrder(orderNo, data = {}) {
      return apiClient.post(`/shop/orders/${encodeURIComponent(orderNo)}/revoke`, data);
    },

    async getItemCodes(itemId, params = {}) {
      return apiClient.get(`/shop/items/${itemId}/codes`, params);
    },

    async importItemCodes(itemId, data) {
      return apiClient.post(`/shop/items/${itemId}/codes/import`, data);
    },

    async updateCodeStatus(codeId, status) {
      return apiClient.request(`/shop/codes/${codeId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
    },

    async deleteCode(codeId) {
      return apiClient.delete(`/shop/codes/${codeId}`);
    },
  },
};
