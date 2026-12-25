import apiClient from '@/lib/api';

/**
 * 通用支付扩展前端 API（纯收单网关：渠道 / 订单 / 查单 / 取消 / 退款）
 */
export const paymentApi = {
  // 公开：获取已启用支付渠道
  async getProviders() {
    return apiClient.get('/payment/providers');
  },

  // 用户：获取我的支付订单
  async getMyOrders(params = {}) {
    return apiClient.get('/payment/orders', params);
  },

  // 用户：轮询支付订单状态
  async getOrderStatus(orderNo) {
    return apiClient.get(`/payment/orders/${encodeURIComponent(orderNo)}/status`);
  },

  // 用户：获取待支付订单的收银台载荷（继续支付）
  async getCheckoutPayload(orderNo) {
    return apiClient.get(`/payment/orders/${encodeURIComponent(orderNo)}/checkout`);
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
    async getOrders(params = {}) {
      return apiClient.get('/payment/admin/orders', params);
    },
    async syncOrder(orderNo) {
      return apiClient.post(`/payment/admin/orders/${encodeURIComponent(orderNo)}/sync`);
    },
    async refundOrder(orderNo, data) {
      return apiClient.post(`/payment/admin/orders/${encodeURIComponent(orderNo)}/refund`, data);
    },
    async syncRefund(refundNo) {
      return apiClient.post(`/payment/admin/refunds/${encodeURIComponent(refundNo)}/sync`);
    },
  },
};
