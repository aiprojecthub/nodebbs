import apiClient from '@/lib/api';

// ============= 商城系统 API =============
export const shopApi = {
  // 获取商城商品列表
  async getItems(params = {}) {
    return apiClient.get('/shop/items', params);
  },

  // 购买商品（兼容第 3 参数传 string idempotencyKey 或 { idempotencyKey, buyerFormData }）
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

  // 赠送商品（兼容第 5 参数传 string idempotencyKey 或 { idempotencyKey, buyerFormData }）
  async giftItem(itemId, receiverId, message, quantity = 1, optionsOrKey) {
    const opts =
      typeof optionsOrKey === 'string'
        ? { idempotencyKey: optionsOrKey }
        : (optionsOrKey || {});
    return apiClient.post(`/shop/items/${itemId}/gift`, {
      receiverId,
      message,
      quantity,
      ...(opts.buyerFormData ? { buyerFormData: opts.buyerFormData } : {}),
      ...(opts.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {}),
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

  // 买家/受赠人确认收货
  async confirmOrder(orderNo) {
    return apiClient.post(`/shop/orders/${encodeURIComponent(orderNo)}/confirm`);
  },

  // 查询订单交付物（卡密/凭证），reveal=true 时返回明文并标记已查看
  async getOrderDeliverables(orderNo, reveal = false) {
    return apiClient.get(`/shop/orders/${encodeURIComponent(orderNo)}/deliverables`, {
      reveal,
    });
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

    // 管理员手动发放物品给指定用户 (Admin Only)
    async grantItem(itemId, data) {
      return apiClient.post(`/shop/admin/items/${itemId}/grant`, data);
    },

    // 管理员发货 / 人工履约 (Admin Only)
    async shipOrder(orderNo, data = {}) {
      return apiClient.post(`/shop/orders/${encodeURIComponent(orderNo)}/ship`, data);
    },

    // 退款站内余额商城订单 (Admin Only)
    async refundOrder(orderNo, data = {}) {
      return apiClient.post(`/shop/orders/${encodeURIComponent(orderNo)}/refund`, data);
    },

    // 获取商品卡密池列表与统计 (Admin Only)
    async getItemCodes(itemId, params = {}) {
      return apiClient.get(`/shop/items/${itemId}/codes`, params);
    },

    // 批量导入卡密到商品池 (Admin Only)
    async importItemCodes(itemId, data) {
      return apiClient.post(`/shop/items/${itemId}/codes/import`, data);
    },

    // 启用/禁用单条卡密 (Admin Only)
    async updateCodeStatus(codeId, status) {
      return apiClient.request(`/shop/codes/${codeId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
    },

    // 删除未被领取的卡密 (Admin Only)
    async deleteCode(codeId) {
      return apiClient.delete(`/shop/codes/${codeId}`);
    },
  },
};
