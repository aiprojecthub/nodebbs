import apiClient from '../../../lib/api';

// ============= 商城系统 API =============
export const shopApi = {
  // 获取商城商品列表
  async getItems(params = {}) {
    return apiClient.get('/shop/items', params);
  },

  // 购买商品
  async buyItem(itemId, quantity = 1, idempotencyKey) {
    return apiClient.post(`/shop/items/${itemId}/buy`, {
      quantity,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
  },

  // 赠送商品
  async giftItem(itemId, receiverId, message, quantity = 1, idempotencyKey) {
    return apiClient.post(`/shop/items/${itemId}/gift`, {
      receiverId,
      message,
      quantity,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
  },

  // 法币直购商品（需启用可选 payment 扩展）
  async createExternalOrder(data) {
    return apiClient.post('/shop/orders/pay', data);
  },

  // 获取商城订单列表（普通用户查本人订单，管理员可查全部）
  async getOrders(params = {}) {
    return apiClient.get('/shop/orders', params);
  },

  // 使用消耗品
  async useItem(userItemId, data) {
    return apiClient.post(`/shop/my-items/${userItemId}/use`, data);
  },

  // 获取我的商品列表
  async getMyItems(params = {}) {
    return apiClient.get('/shop/my-items', params);
  },

  // 获取指定用户装备的物品
  async getUserEquippedItems(userId) {
    return apiClient.get(`/shop/users/${userId}/equipped-items`);
  },

  // 装备商品
  async equipItem(userItemId) {
    return apiClient.post(`/shop/my-items/${userItemId}/equip`);
  },

  // 卸下商品
  async unequipItem(userItemId) {
    return apiClient.post(`/shop/my-items/${userItemId}/unequip`);
  },

  // 管理员 API
  admin: {
    // 获取所有商品 (支持 includeInactive 参数)
    async getItems(params = {}) {
      return apiClient.get('/shop/items', { ...params, includeInactive: true });
    },

    // 创建商品 (Admin Only)
    async createItem(data) {
      return apiClient.post('/shop/items', data);
    },

    // 更新商品 (Admin Only)
    async updateItem(itemId, data) {
      return apiClient.request(`/shop/items/${itemId}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      });
    },

    // 删除商品 (Admin Only)
    async deleteItem(itemId) {
      return apiClient.delete(`/shop/items/${itemId}`);
    },

    // 退款站内余额商城订单 (Admin Only)
    async refundOrder(orderNo, data = {}) {
      return apiClient.post(`/shop/orders/${encodeURIComponent(orderNo)}/refund`, data);
    },
  },
};
