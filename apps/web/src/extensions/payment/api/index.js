import apiClient from '@/lib/api';

export const paymentApi = {
  // 公开：获取已启用支付渠道
  async getProviders() {
    return apiClient.get('/payment/providers');
  },

  // 公开：获取上架中的充值套餐
  async getRechargePackages() {
    return apiClient.get('/payment/recharge-packages');
  },

  // 用户：创建充值支付单
  async createRechargeOrder(data) {
    return apiClient.post('/payment/orders/recharge', data);
  },

  // 用户：创建商城直购支付单
  async createShopOrder(data) {
    return apiClient.post('/payment/orders/shop', data);
  },

  // 用户：获取我的支付订单
  async getMyOrders(params = {}) {
    return apiClient.get('/payment/orders', params);
  },

  // 用户：轮询支付订单状态
  async getOrderStatus(orderNo) {
    return apiClient.get(`/payment/orders/${encodeURIComponent(orderNo)}/status`);
  },

  // 用户：取消待支付订单
  async cancelOrder(orderNo) {
    return apiClient.post(`/payment/orders/${encodeURIComponent(orderNo)}/cancel`);
  },

  // 管理员接口
  admin: {
    async getProviders() {
      return apiClient.get('/payment/admin/providers');
    },
    async updateProvider(provider, data) {
      return apiClient.request(`/payment/admin/providers/${encodeURIComponent(provider)}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      });
    },
    async getPackages() {
      return apiClient.get('/payment/admin/packages');
    },
    async createPackage(data) {
      return apiClient.post('/payment/admin/packages', data);
    },
    async updatePackage(id, data) {
      return apiClient.request(`/payment/admin/packages/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      });
    },
    async deletePackage(id) {
      return apiClient.delete(`/payment/admin/packages/${id}`);
    },
    async getOrders(params = {}) {
      return apiClient.get('/payment/admin/orders', params);
    },
    async syncOrder(orderNo) {
      return apiClient.post(`/payment/admin/orders/${encodeURIComponent(orderNo)}/sync`);
    },
    async refundOrder(orderNo, data) {
      return apiClient.post(`/payment/admin/orders/${encodeURIComponent(orderNo)}/refund`, data);
    },
  },
};
