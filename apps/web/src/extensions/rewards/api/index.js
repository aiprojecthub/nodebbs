import apiClient from '../../../lib/api';

// ============= 奖励系统 API =============
export const rewardsApi = {
  // 每日签到
  async checkIn() {
    return apiClient.post('/check-in');
  },

  // 获取签到状态
  async getCheckInStatus() {
    return apiClient.get('/check-in');
  },

  // 通用：打赏指定目标内容
  async rewardTarget(targetType, targetId, amount, message) {
    return apiClient.post('/rewards/reward', { targetType, targetId, amount, message });
  },

  // 通用：获取指定目标的打赏列表
  async getTargetRewards(targetType, targetId, params = {}) {
    return apiClient.get(`/rewards/targets/${targetType}/${targetId}`, params);
  },

  // 通用：批量获取多个目标的打赏统计
  async getBatchTargetRewards(targetType, targetIds) {
    if (!targetIds || targetIds.length === 0) {
      return {};
    }
    return apiClient.post(`/rewards/targets/${targetType}/batch`, { targetIds });
  },

  // 向后兼容别名：打赏帖子
  async reward(postId, amount, message) {
    return this.rewardTarget('post', postId, amount, message);
  },

  // 向后兼容别名：获取帖子的打赏列表
  async getPostRewards(postId, params = {}) {
    return this.getTargetRewards('post', postId, params);
  },

  // 向后兼容别名：批量获取多个帖子的打赏统计
  async getBatchPostRewards(postIds) {
    return this.getBatchTargetRewards('post', postIds);
  },

  // 获取积分排行榜
  async getRanking(params = {}) {
    return apiClient.get('/rewards/rank', params);
  },
};
