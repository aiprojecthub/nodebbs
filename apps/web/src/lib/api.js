import { getApiBaseUrl } from './api-url';
import { parseRetryAfterHeader } from './rate-limit-error';

// API 客户端配置

class ApiClient {
  constructor() {
    this.baseURL = getApiBaseUrl();
  }

  async request(endpoint, options = {}) {
    const url = `${this.baseURL}${endpoint}`;
    const headers = {
      'Content-Type': 'application/json',
      ...options.headers,
    };

    // Cookie 自动处理认证，无需手动添加 Authorization 头

    const config = {
      ...options,
      headers,
      credentials: 'include', // 允许跨域请求携带 Cookie
    };

    try {
      const response = await fetch(url, config);

      // 处理 401 未授权
      if (response.status === 401) {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('unauthorized'));
        }
      }

      // 仅在非 2xx 错误响应中容错反代（Nginx / Cloudflare）返回的非 JSON 页面；
      // 2xx 响应体若非合法 JSON 应照常抛错，避免静默返回 {} 掩盖上游异常页面
      let data = {};
      const rawText = await response.text();
      if (rawText) {
        try {
          data = JSON.parse(rawText);
        } catch (parseErr) {
          if (response.ok) {
            throw parseErr;
          }
          data = {};
        }
      }

      // 被封禁：广播给 AuthContext 刷新用户态（覆盖「会话中途被封禁」，让顶部横幅立刻出现）。
      // 这里**不弹 toast**：各处的 catch 块普遍是 toast.error(err.message)，
      // 再弹一个就会双提示。改为把 message 规范化成短句，由组件原有的 catch 弹唯一一条；
      // 解封时间与原因不进 message，由顶部常驻的 BannedBanner 承载。
      const isBanned = response.status === 403 && data?.code === 'USER_BANNED';
      if (isBanned && typeof window !== 'undefined') {
        window.dispatchEvent(new Event('user-banned'));
      }

      if (!response.ok) {
        // 统一提取 429 限速元数据（优先使用后端 JSON，回退读取标准 Retry-After 响应头）
        let resetTime = data?.resetTime;
        const rawRetryAfter = data?.retryAfter;
        const parsedRetryAfter =
          rawRetryAfter !== null && rawRetryAfter !== undefined && rawRetryAfter !== ''
            ? Number(rawRetryAfter)
            : NaN;
        let retryAfter =
          Number.isFinite(parsedRetryAfter) && parsedRetryAfter > 0
            ? Math.ceil(parsedRetryAfter)
            : undefined;

        if (response.status === 429) {
          if (!retryAfter) {
            const headerSec = parseRetryAfterHeader(response.headers?.get?.('retry-after'));
            if (headerSec) {
              retryAfter = headerSec;
            } else if (resetTime) {
              const diffSec = Math.ceil((new Date(resetTime).getTime() - Date.now()) / 1000);
              if (Number.isFinite(diffSec) && diffSec > 0) {
                retryAfter = diffSec;
              }
            }
          }
          if (!resetTime && retryAfter) {
            resetTime = new Date(Date.now() + retryAfter * 1000).toISOString();
          }
        }

        let errorMessage;
        if (isBanned) {
          errorMessage = '账号已被封禁，无法进行此操作';
        } else if (response.status === 429) {
          const rawMsg = data?.message || data?.error;
          if (rawMsg && /\d+\s*秒/.test(rawMsg)) {
            errorMessage = rawMsg;
          } else if (retryAfter) {
            errorMessage = `${rawMsg || '请求过于频繁'}（约 ${retryAfter} 秒后重试）`;
          } else {
            errorMessage = rawMsg || '请求过于频繁，请稍后再试';
          }
        } else {
          errorMessage = data?.message || data?.error || 'API 请求失败';
        }

        const error = new Error(errorMessage);
        error.status = response.status;
        error.code = data?.code;
        error.resetTime = resetTime;
        error.retryAfter = retryAfter;
        error.tier = data?.tier;
        error.data = data;
        throw error;
      }

      return data;
    } catch (err) {
      console.error('API Error:', err);
      throw err;
    }
  }

  buildQueryString(params) {
    if (!params) {
      return '';
    }

    const filteredEntries = Object.entries(params).filter(([, value]) => (
      value !== undefined && value !== null
    ));

    if (filteredEntries.length === 0) {
      return '';
    }

    return `?${new URLSearchParams(filteredEntries).toString()}`;
  }

  // GET 请求
  async get(endpoint, params, options = {}) {
    const queryString = this.buildQueryString(params);
    return this.request(endpoint + queryString, {
      method: 'GET',
      ...options,
      headers: { ...options.headers },
    });
  }

  // POST 请求
  async post(endpoint, data, options = {}) {
    return this.request(endpoint, {
      method: 'POST',
      body: JSON.stringify(data || {}),
      ...options,
      headers: { ...options.headers },
    });
  }

  // PUT 请求
  async put(endpoint, data, options = {}) {
    return this.request(endpoint, {
      method: 'PUT',
      body: JSON.stringify(data || {}),
      ...options,
      headers: { ...options.headers },
    });
  }

  // PATCH 请求
  async patch(endpoint, data, options = {}) {
    return this.request(endpoint, {
      method: 'PATCH',
      body: JSON.stringify(data || {}),
      ...options,
      headers: { ...options.headers },
    });
  }

  // DELETE 请求
  async delete(endpoint, params) {
    const queryString = this.buildQueryString(params);
    return this.request(endpoint + queryString, {
      method: 'DELETE',
      body: JSON.stringify({}),
    });
  }
}

// 创建单例实例
export const apiClient = new ApiClient();

// 论坛模块 API 已拆至 @/modules/forum/api；此处 re-export 保持旧导入路径兼容。
// 新代码请直接 import from '@/modules/forum/api'。
export { categoryApi, topicApi, postApi, tagApi, searchApi, draftApi } from '@/modules/forum/api';

function encodePageSlug(slug) {
  return String(slug || '')
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

// ============= 认证 API =============
export const authApi = {
  // 注册
  async register(data) {
    const { captchaToken, ...rest } = data;
    return apiClient.post('/auth/register', rest, {
      headers: captchaToken ? { 'x-captcha-token': captchaToken } : {},
    });
  },

  // 登录（支持用户名或邮箱）
  async login(identifier, password, captchaToken) {
    return apiClient.post('/auth/login', { identifier, password }, {
      headers: captchaToken ? { 'x-captcha-token': captchaToken } : {},
    });
  },

  // 登出
  async logout() {
    try {
      await apiClient.post('/auth/logout');
    } catch (e) {
      console.error('登出失败:', e);
    }
    // Cookie 会被后端清除，无需前端操作
  },

  // 获取当前用户
  async getCurrentUser() {
    return apiClient.get('/auth/me');
  },

  // 使用验证码重置密码
  async resetPassword(email, code, password) {
    return apiClient.post('/auth/reset-password', { email, code, password });
  },

  // 使用验证码验证邮箱
  async verifyEmail(code) {
    return apiClient.post('/auth/verify-email', { code });
  },

  // 发送验证码（统一接口）
  async sendCode(identifier, type, captchaToken) {
    return apiClient.post('/auth/send-code', { identifier, type }, {
      headers: captchaToken ? { 'x-captcha-token': captchaToken } : {},
    });
  },

  // 校验验证码（仅校验，不参与业务逻辑）
  async verifyCode(identifier, code, type) {
    return apiClient.post('/auth/verify-code', { identifier, code, type });
  },

  // ============= 扫码登录 API =============
  // 生成扫码登录请求
  async generateQRLogin() {
    return apiClient.post('/auth/qr-login/generate');
  },

  // 查询扫码登录状态（传入 pollToken 时通过 Header 校验发起端，避免多标签页 Cookie 互踩）
  async getQRLoginStatus(requestId, pollToken) {
    const options = pollToken
      ? { headers: { 'X-QR-Poll-Token': pollToken } }
      : undefined;
    return apiClient.get(`/auth/qr-login/status/${requestId}`, undefined, options);
  },

  // App端标记已扫码
  async scanQRLogin(requestId) {
    return apiClient.post('/auth/qr-login/scan', { requestId });
  },

  // App端确认扫码登录
  async confirmQRLogin(requestId) {
    return apiClient.post('/auth/qr-login/confirm', { requestId });
  },

  // 取消扫码登录请求
  async cancelQRLogin(requestId) {
    return apiClient.post('/auth/qr-login/cancel', { requestId });
  },

  // ============= 手机号登录 API =============
  // 手机号验证码登录（密码登录复用 /auth/login）
  async phoneLoginByCode(phone, code) {
    return apiClient.post('/auth/phone-login', { phone, code });
  },

  // ============= 通用 OAuth / OIDC API（元数据驱动，覆盖内置与自定义提供商）=============
  // 获取指定提供商的授权链接
  async getOAuthConnectUrl(provider, returnUrl) {
    return apiClient.get(
      `/oauth/${encodeURIComponent(provider)}/connect`,
      returnUrl ? { returnUrl } : undefined
    );
  },

  // 通用 OAuth 回调处理
  async oauthCallback(provider, code, state) {
    return apiClient.post(`/oauth/${encodeURIComponent(provider)}/callback`, {
      code,
      state,
    });
  },

  // 使用一次性 OAuth 票据换取会话 Cookie（Apple form_post 等服务端回调模式）
  async exchangeOAuthTicket(ticket) {
    return apiClient.post('/oauth/exchange', { ticket });
  },

  // 微信小程序登录
  async wechatMiniprogramLogin(code, userInfo = null) {
    return apiClient.post('/oauth/wechat_miniprogram/login', { code, userInfo });
  },

  // ============= 三方账号关联 =============
  // 获取关联的 OAuth 账号及可解绑状态
  async getOAuthAccounts() {
    return apiClient.get('/oauth/accounts');
  },

  // 发起关联：获取授权链接（需登录）
  async getOAuthLinkUrl(provider) {
    return apiClient.get(`/oauth/${provider}/link/connect`);
  },

  // 关联回调：用 code 换取三方身份并绑定到当前账号
  async linkOAuthCallback(provider, code, state) {
    return apiClient.post(`/oauth/${provider}/link/callback`, { code, state });
  },

  // 解除 OAuth 账号关联（用 POST：密码不能出现在 query string 里）
  async unlinkOAuthAccount(provider, password) {
    return apiClient.post(`/oauth/unlink/${provider}`, { password });
  },
};

// ============= 用户 API =============
export const userApi = {
  // 创建用户（管理员）
  async createUser(data) {
    return apiClient.post('/users', data);
  },

  // 获取用户列表（管理员）
  async getList(params = {}) {
    return apiClient.get('/users', params);
  },

  // 获取用户资料
  async getProfile(username) {
    return apiClient.get(`/users/${username}`);
  },

  // 更新当前用户资料
  async updateProfile(data) {
    return apiClient.patch('/users/me', data);
  },

  // 当前用户待审核的资料字段（昵称/简介/头像）
  async getMyPendingFields() {
    return apiClient.get('/users/me/pending-fields');
  },

  // 更新用户信息（管理员）
  async updateUser(userId, data) {
    return apiClient.patch(`/users/${userId}`, data);
  },

  // 修改密码
  async changePassword(currentPassword, newPassword) {
    return apiClient.post('/users/me/change-password', {
      currentPassword,
      newPassword,
    });
  },

  // 修改用户名
  async changeUsername(newUsername, password) {
    return apiClient.post('/users/me/change-username', {
      newUsername,
      password,
    });
  },

  // 修改邮箱 - 一次性提交所有验证信息
  async changeEmail(oldEmailCode, newEmail, newEmailCode, password) {
    return apiClient.post('/users/me/change-email', {
      oldEmailCode,
      newEmail,
      newEmailCode,
      password,
    });
  },

  // 绑定邮箱（无邮箱用户）
  async bindEmail(email, code, password) {
    return apiClient.post('/users/me/bind-email', {
      email,
      code,
      password,
    });
  },

  // 修改手机号 - 一次性提交所有验证信息
  async changePhone(oldPhoneCode, newPhone, newPhoneCode, password) {
    return apiClient.post('/users/me/change-phone', {
      oldPhoneCode,
      newPhone,
      newPhoneCode,
      password,
    });
  },

  // 绑定手机号（无手机号用户）
  async bindPhone(phone, code, password) {
    return apiClient.post('/users/me/bind-phone', {
      phone,
      code,
      password,
    });
  },

  // 获取用户收藏列表
  async getBookmarks(username, params = {}) {
    return apiClient.get(`/users/${username}/bookmarks`, params);
  },

  // 删除用户（管理员）
  async deleteUser(userId, permanent = false) {
    return apiClient.delete(`/users/${userId}`, { permanent });
  },

  // 更新用户角色（管理员）
  async updateUserRoles(userId, roleIds) {
    return apiClient.request(`/users/${userId}/roles`, {
      method: 'PUT',
      body: JSON.stringify({ roleIds }),
    });
  },

  // 用户自助注销
  async requestDeletion(data) {
    return apiClient.post('/users/me/request-deletion', data);
  },

  // 恢复待注销用户（管理员）
  async restoreUser(userId) {
    return apiClient.post(`/users/${userId}/restore`);
  },

  // 匿名化用户（管理员）
  async anonymizeUser(userId) {
    return apiClient.post(`/users/${userId}/anonymize`);
  },
};

// ============= 通知 API =============
export const notificationApi = {
  // 轻量级获取未读通知数量（供顶栏定时轮询）
  async getUnreadCount() {
    return apiClient.get('/notifications/unread-count');
  },

  // 获取通知列表（支持 unreadOnly 布尔、readStatus 以及 category/type/search 等扩展参数）
  async getList(
    page = 1,
    limit = 20,
    unreadOnly = false,
    readStatus = undefined,
    extraParams = {}
  ) {
    const params = { page, limit };
    if (readStatus) {
      params.readStatus = readStatus;
    } else if (unreadOnly) {
      params.unreadOnly = true;
    }
    if (extraParams && typeof extraParams === 'object') {
      if (extraParams.category && extraParams.category !== 'all') {
        params.category = extraParams.category;
      }
      if (extraParams.type) {
        params.type = extraParams.type;
      }
      if (extraParams.search) {
        params.search = extraParams.search;
      }
      if (extraParams.cursor) {
        params.cursor = extraParams.cursor;
      }
    }
    return apiClient.get('/notifications', params);
  },

  // 标记为已读
  async markAsRead(id) {
    return apiClient.patch(`/notifications/${id}/read`);
  },

  // 标记所有（或指定分类）为已读
  async markAllAsRead(category = undefined) {
    const body = category && category !== 'all' ? { category } : {};
    return apiClient.post('/notifications/read-all', body);
  },

  // 删除通知
  async delete(id) {
    return apiClient.delete(`/notifications/${id}`);
  },

  // 删除所有（或指定分类）已读通知
  async deleteAllRead(category = undefined) {
    const url =
      category && category !== 'all'
        ? `/notifications/read/all?category=${encodeURIComponent(category)}`
        : '/notifications/read/all';
    return apiClient.delete(url);
  },
};

// ============= 审核 API =============
export const moderationApi = {
  // 获取举报目标与原因预设元数据（零硬编码）
  async getReportMeta() {
    return apiClient.get('/moderation/reports/meta');
  },

  // 统一举报提交接口（支持结构化 reasonCategory + reason）
  async createReport(reportType, targetId, reason, reasonCategory = undefined) {
    const payload = { reportType, targetId, reason };
    if (reasonCategory) {
      payload.reasonCategory = reasonCategory;
    }
    return apiClient.post('/moderation/reports', payload);
  },

  // 获取举报案件统计与可见类型/原因元数据（版主/管理员）
  async getReportCaseStat() {
    return apiClient.get('/moderation/report-cases/stat');
  },

  // 获取举报案件聚合列表（版主/管理员）
  async getReportCases(params = {}) {
    const query = {
      reportType: params.reportType || 'all',
      status: params.status || 'pending',
      reasonCategory: params.reasonCategory || 'all',
      sort: params.sort || 'priority',
      page: params.page || 1,
      limit: params.limit || 20,
    };
    if (params.search) query.search = params.search;
    if (params.targetUserId) query.targetUserId = params.targetUserId;
    return apiClient.get('/moderation/report-cases', query);
  },

  // 获取单个举报案件详情（含举报明细、快照与有权限执行的处置动作）
  async getReportCaseDetail(caseId) {
    return apiClient.get(`/moderation/report-cases/${caseId}`);
  },

  // 结案处理（支持组合处置：targetAction + userAction + banDuration + note）
  async resolveReportCase(caseId, payload) {
    return apiClient.post(`/moderation/report-cases/${caseId}/resolve`, payload);
  },

  // 重新打开已结案件
  async reopenReportCase(caseId, note = '') {
    return apiClient.post(`/moderation/report-cases/${caseId}/reopen`, { note });
  },

  // 封禁用户 (管理员)
  async banUser(id, options = {}) {
    return apiClient.post(`/moderation/users/${id}/ban`, options);
  },

  // 解封用户 (管理员)
  async unbanUser(id) {
    return apiClient.post(`/moderation/users/${id}/unban`);
  },

  // 修改用户角色 (管理员)
  async changeUserRole(id, role) {
    return apiClient.patch(`/moderation/users/${id}/role`, { role });
  },

  // 获取用户状态 (管理员/版主)
  async getUserStatus(id) {
    return apiClient.get(`/moderation/users/${id}/status`);
  },

  // ============= 通用内容审核队列 =============
  // 获取统一审核队列（支持 type / status / operation / triggerSource / search / submittedBy / page / limit）
  async getQueue(params = {}) {
    const query = {
      type: params.type || 'all',
      status: params.status || 'pending',
      operation: params.operation || 'all',
      triggerSource: params.triggerSource || 'all',
      page: params.page || 1,
      limit: params.limit || 20,
      ...(params.search ? { search: params.search } : {}),
      ...(params.submittedBy ? { submittedBy: params.submittedBy } : {}),
    };
    return apiClient.get('/moderation/queue', query);
  },

  // 审核队列各类型待审计数与审核台元数据
  async getQueueStat() {
    return apiClient.get('/moderation/queue/stat');
  },

  // 获取单条审核项完整详情（含全文快照、实时存活状态与可用联动动作）
  async getItemDetail(id) {
    return apiClient.get(`/moderation/queue/${id}`);
  },

  // 通过一个审核项
  async approveItem(id) {
    return apiClient.post(`/moderation/queue/${id}/approve`);
  },

  // 驳回一个审核项（支持字符串原因或完整联动处置对象）
  async rejectItem(id, payload = {}) {
    const body = typeof payload === 'string' ? { reason: payload } : payload || {};
    return apiClient.post(`/moderation/queue/${id}/reject`, body);
  },

  // 批量通过或批量驳回
  async batchReview(payload) {
    return apiClient.post('/moderation/queue/batch', payload);
  },

  // 读取内容审核策略配置
  async getModerationConfig() {
    return apiClient.get('/moderation/config');
  },

  // 保存内容审核策略配置
  async setModerationConfig(config) {
    return apiClient.put('/moderation/config', config);
  },
};

// ============= 操作日志 API =============
export const oplogApi = {
  // 获取操作日志列表
  async getLogs(params = {}) {
    return apiClient.get('/oplogs', params);
  },

  // 获取特定内容的操作日志
  async getLogsByTarget(targetType, targetId) {
    return apiClient.get(`/oplogs/${targetType}/${targetId}`);
  },
};

// ============= 系统 API =============
export const systemApi = {
  // 获取论坛统计
  async getStats() {
    return apiClient.get('/stats');
  },
};

// ============= 会话 API =============
export const conversationApi = {
  // 获取会话列表
  async getList(page = 1, limit = 20, options = {}) {
    return apiClient.get('/conversations', { page, limit, ...options });
  },

  // 获取未读总数
  async getUnreadCount() {
    return apiClient.get('/conversations/unread-count');
  },

  // 获取 SSE 实时推送流地址（配合 EventSource { withCredentials: true }）
  getStreamUrl() {
    return `${apiClient.baseURL}/conversations/stream`;
  },

  // 获取个人站内信隐私偏好
  async getPreferences() {
    return apiClient.get('/conversations/preferences');
  },

  // 更新个人站内信隐私偏好
  async updatePreferences(permission) {
    return apiClient.patch('/conversations/preferences', { permission });
  },

  // 按对方 userId 只读查询既有的 1v1 直接会话（不自动创建）
  async findDirect(recipientId) {
    return apiClient.get(`/conversations/direct/${recipientId}`);
  },

  // 按对方 userId 获取或创建 1v1 直接会话
  async openDirect(recipientId) {
    return apiClient.post('/conversations/direct', { recipientId });
  },

  // 搜索可发起站内信的站内用户
  async searchRecipients(q, limit = 10) {
    return apiClient.get('/conversations/recipients', { q, limit });
  },

  // 获取会话详情（含成员、已读水位线与发信资格）
  async getDetail(conversationId) {
    return apiClient.get(`/conversations/${conversationId}`);
  },

  // 纯读获取会话消息记录（支持 cursor 历史翻页或 afterId 增量补拉）
  async getMessages(conversationId, options = {}) {
    const params = {};
    if (options.limit) params.limit = options.limit;
    if (options.afterId) {
      params.afterId = options.afterId;
    } else {
      params.cursor = options.cursor || '1';
    }
    return apiClient.get(`/conversations/${conversationId}/messages`, params);
  },

  // 向指定会话发送消息
  async sendMessage(conversationId, { content, type = 'text', clientMessageId } = {}) {
    return apiClient.post(`/conversations/${conversationId}/messages`, {
      content,
      type,
      ...(clientMessageId ? { clientMessageId } : {}),
    });
  },

  // 显式标记会话已读
  async markAsRead(conversationId, { lastReadMessageId } = {}) {
    return apiClient.post(
      `/conversations/${conversationId}/read`,
      lastReadMessageId ? { lastReadMessageId } : {}
    );
  },

  // 更新单会话置顶 / 免打扰偏好
  async updateConversationPreferences(conversationId, patch = {}) {
    return apiClient.patch(`/conversations/${conversationId}/preferences`, patch);
  },

  // O(1) 清空会话历史记录（保留会话在列表）
  async clearConversation(conversationId) {
    return apiClient.post(`/conversations/${conversationId}/clear`);
  },

  // O(1) 删除（隐藏）会话
  async deleteConversation(conversationId) {
    return apiClient.delete(`/conversations/${conversationId}`);
  },

  // 限时撤回消息
  async recallMessage(conversationId, messageId) {
    return apiClient.post(`/conversations/${conversationId}/messages/${messageId}/recall`);
  },

  // 按人软删除单条消息
  async deleteMessage(conversationId, messageId) {
    return apiClient.delete(`/conversations/${conversationId}/messages/${messageId}`);
  },

  // 管理员获取站内信治理配置
  async getAdminConfig() {
    return apiClient.get('/conversations/admin/config');
  },

  // 管理员更新站内信治理配置
  async updateAdminConfig(config) {
    return apiClient.patch('/conversations/admin/config', config);
  },
};

// ============= 拉黑用户 API =============
export const blockedUsersApi = {
  // 获取拉黑列表
  async getList(page = 1, limit = 20) {
    return apiClient.get('/blocked-users', { page, limit });
  },

  // 拉黑用户
  async block(userId, reason = null) {
    return apiClient.post(`/blocked-users/${userId}`, { reason });
  },

  // 取消拉黑
  async unblock(userId) {
    return apiClient.delete(`/blocked-users/${userId}`);
  },

  // 检查是否拉黑
  async check(userId) {
    return apiClient.get(`/blocked-users/check/${userId}`);
  },
};

// ============= 系统配置 API =============
export const settingsApi = {
  // 获取所有系统配置
  async getAll() {
    return apiClient.get('/settings');
  },

  // 获取特定配置
  async get(key) {
    return apiClient.get(`/settings/${key}`);
  },

  // 更新配置（仅管理员）
  async update(key, value) {
    return apiClient.patch(`/settings/${key}`, { value });
  },

  // 应急重置访问限速计数（仅管理员）
  async resetRateLimit({ scope, target = '', tier = 'all' }) {
    return apiClient.post('/settings/rate-limit/reset', { scope, target, tier });
  },
};

// ============= OAuth 配置 API =============
export const oauthConfigApi = {
  // 获取已启用的 OAuth 提供商（公开）
  // 仅返回已启用项，与调用者身份无关；登录 / 注册入口使用
  async getProviders() {
    return apiClient.get('/oauth/providers');
  },

  // 管理员：获取所有 OAuth 提供商（含脱敏配置与驱动元数据，需要 dashboard.settings 权限）
  async getAllProviders() {
    return apiClient.get('/oauth/providers/all');
  },

  // 管理员：创建自定义 OIDC / OAuth 2.0 提供商
  async createProvider(data) {
    return apiClient.post('/oauth/providers', data);
  },

  // 管理员：更新 OAuth 配置
  async updateProvider(provider, data) {
    return apiClient.patch(`/oauth/providers/${encodeURIComponent(provider)}`, data);
  },

  // 管理员：删除自定义 OAuth 提供商
  async deleteProvider(provider) {
    return apiClient.delete(`/oauth/providers/${encodeURIComponent(provider)}`);
  },

  // 管理员：测试 OAuth 配置
  async testProvider(provider) {
    return apiClient.post(`/oauth/providers/${encodeURIComponent(provider)}/test`);
  },
};

// ============= 消息服务配置与投递日志 API =============
export const messageConfigApi = {
  // 公开：获取各渠道可用状态（不暴露底层具体服务商）
  async getStatus() {
    return apiClient.get('/message-providers/status');
  },

  // 获取指定渠道的提供商列表（管理员返回脱敏配置 + 驱动元数据）
  async getProviders(channel) {
    return apiClient.get(`/message-providers/${channel}`);
  },

  // 管理员：更新指定渠道的提供商配置
  async updateProvider(channel, provider, data) {
    return apiClient.patch(`/message-providers/${channel}/${provider}`, data);
  },

  // 管理员：测试指定渠道的提供商配置
  async testProvider(channel, provider, payload = {}) {
    return apiClient.post(`/message-providers/${channel}/${provider}/test`, payload);
  },

  // 管理员：分页查询消息投递日志
  async getLogs(params = {}) {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '' && value !== 'all') {
        query.set(key, String(value));
      }
    });
    const qs = query.toString();
    return apiClient.get(`/message-providers/logs${qs ? `?${qs}` : ''}`);
  },
};

// ============= 邮件服务配置 API（兼容别名）=============
export const emailConfigApi = {
  async getProviders() {
    return messageConfigApi.getProviders('email');
  },

  async getAllProviders() {
    return messageConfigApi.getProviders('email');
  },

  async updateProvider(provider, data) {
    return messageConfigApi.updateProvider('email', provider, data);
  },

  async testProvider(provider, testEmail) {
    return messageConfigApi.testProvider('email', provider, { testEmail });
  },
};

// ============= 短信服务配置 API（兼容别名）=============
export const smsConfigApi = {
  async getProviders() {
    return messageConfigApi.getProviders('sms');
  },

  async getAllProviders() {
    return messageConfigApi.getProviders('sms');
  },

  async updateProvider(provider, data) {
    return messageConfigApi.updateProvider('sms', provider, data);
  },

  async testProvider(provider, testPhone, template) {
    return messageConfigApi.testProvider('sms', provider, { testPhone, template });
  },
};

// ============= 存储服务配置 API =============
export const storageConfigApi = {
  // 管理员：获取所有存储服务配置
  async getAllProviders() {
    return apiClient.get('/storage-providers');
  },

  // 管理员：更新存储服务配置
  async updateProvider(slug, data) {
    return apiClient.patch(`/storage-providers/${slug}`, data);
  },

  // 管理员：测试存储服务连接
  async testProvider(slug) {
    return apiClient.post(`/storage-providers/${slug}/test`);
  },

  // 管理员：创建存储服务商
  async createProvider(data) {
    return apiClient.post('/storage-providers', data);
  },

  // 管理员：删除存储服务商
  async deleteProvider(slug) {
    return apiClient.delete(`/storage-providers/${slug}`);
  },
};

// ============= CAPTCHA 配置 API =============
export const captchaConfigApi = {
  // 获取当前 CAPTCHA 配置（公开）
  async getConfig() {
    return apiClient.get('/captcha/config');
  },

  // 管理员：获取所有 CAPTCHA 提供商配置
  async getProviders() {
    return apiClient.get('/captcha/providers');
  },

  // 管理员：更新 CAPTCHA 提供商配置
  async updateProvider(provider, data) {
    return apiClient.request(`/captcha/providers/${provider}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },
};

// ============= 页面管理 API =============
export const pagesApi = {
  async getBySlug(slug) {
    return apiClient.get(`/pages/${encodePageSlug(slug)}`);
  },

  admin: {
    async getList(params = {}) {
      return apiClient.get('/pages/admin', params);
    },

    async getById(id) {
      return apiClient.get(`/pages/admin/${id}`);
    },

    async create(data) {
      return apiClient.post('/pages/admin', data);
    },

    async update(id, data) {
      return apiClient.patch(`/pages/admin/${id}`, data);
    },

    async delete(id) {
      return apiClient.delete(`/pages/admin/${id}`);
    },
  },
};

// ============= 管理后台 API =============
export const dashboardApi = {
  // 获取统计数据（仅管理员）
  async getStats() {
    return apiClient.get('/dashboard/stats');
  },
};

// ============= 通用上传 API =============
function getImageDimensions(file) {
  return new Promise((resolve) => {
    if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
      return resolve({ width: null, height: null });
    }
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ width: null, height: null });
    };
    img.src = url;
  });
}

export const uploadApi = {
  async upload(file, category = 'assets') {
    const mimetype = file?.type || 'application/octet-stream';

    // 1. 尝试获取预签名 URL（仅在具备完整文件名与正整数大小时走直传探测）
    let presignResult = null;
    if (file?.name && Number.isInteger(file?.size) && file.size > 0) {
      try {
        presignResult = await apiClient.post('/upload/presign', {
          filename: file.name,
          mimetype,
          size: file.size,
          category,
        });
      } catch (err) {
        // 4xx 为明确的业务校验/权限/限流错误，直接抛出，禁止降级重传与双倍扣减限流配额
        if (err?.status >= 400 && err.status < 500) {
          throw err;
        }
        console.warn('Presign request failed, falling back to server upload:', err.message);
      }
    }

    if (presignResult?.mode === 'presigned') {
      // 2. 客户端直传到对象存储（仅直传阶段失败可降级为服务端中转）
      let putSucceeded = false;
      try {
        const putResponse = await fetch(presignResult.uploadUrl, {
          method: 'PUT',
          headers: presignResult.headers || {},
          body: file,
        });
        if (!putResponse.ok) {
          throw new Error(`直传上传失败 (${putResponse.status})`);
        }
        putSucceeded = true;
      } catch (err) {
        console.warn('Direct PUT upload failed, falling back to server upload:', err.message);
      }

      if (putSucceeded) {
        // 3. 提取图片宽高并确认上传完成（confirm 失败不再降级，避免重复上传）
        const { width, height } = await getImageDimensions(file);
        return apiClient.post('/upload/confirm', {
          key: presignResult.key,
          filename: presignResult.filename,
          originalName: file.name,
          mimetype,
          size: file.size,
          category,
          provider: presignResult.provider,
          width,
          height,
        });
      }
    }

    // 降级：服务端中转上传
    const formData = new FormData();
    formData.append('file', file);

    const url = `${apiClient.baseURL}/upload?category=${encodeURIComponent(category)}`;

    const response = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      body: formData,
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.message || data.error || '上传失败');
    }

    return response.json();
  },
};

// ============= 文件管理 API =============
export const filesApi = {
  // 获取已注册上传分类列表（管理员）
  async getCategories() {
    return apiClient.get('/files/categories');
  },

  // 获取文件列表（管理员）
  async getList(params) {
    return apiClient.get('/files', params);
  },

  // 删除文件（管理员）
  async delete(id) {
    return apiClient.delete(`/files/${id}`);
  },
};

// ============= 邀请码 API（公开校验 + 管理员管理） =============
export const invitationsApi = {
  // 验证邀请码
  async validate(code) {
    return apiClient.post('/invitations/validate', { code });
  },

  // 管理员 API
  admin: {
    // 获取所有邀请码
    async getAll(params) {
      return apiClient.get('/invitations/all', params);
    },

    // 生成邀请码（支持批量 count）
    async generate(data) {
      return apiClient.post('/invitations/generate-admin', data);
    },

    // 禁用邀请码
    async disable(id) {
      return apiClient.patch(`/invitations/${id}/disable`);
    },

    // 恢复邀请码
    async enable(id) {
      return apiClient.patch(`/invitations/${id}/enable`);
    },

    // 获取统计数据
    async getStats() {
      return apiClient.get('/invitations/stats');
    },
  },
};

// ============= RBAC 权限管理 API =============
export const rbacApi = {
  // 获取公开角色信息
  async getPublicRoles() {
    return apiClient.get('/roles/public');
  },

  // 获取 RBAC 配置（模块、操作定义）
  async getConfig() {
    return apiClient.get('/roles/config');
  },

  // 管理员 API
  admin: {
    // 获取所有角色
    async getRoles() {
      return apiClient.get('/roles');
    },

    // 创建角色
    async createRole(data) {
      return apiClient.post('/roles', data);
    },

    // 获取角色详情
    async getRole(id) {
      return apiClient.get(`/roles/${id}`);
    },

    // 更新角色
    async updateRole(id, data) {
      return apiClient.patch(`/roles/${id}`, data);
    },

    // 删除角色
    async deleteRole(id) {
      return apiClient.delete(`/roles/${id}`);
    },

    // 获取角色权限
    async getRolePermissions(id) {
      return apiClient.get(`/roles/${id}/permissions`);
    },

    // 设置角色权限
    async setRolePermissions(id, permissions) {
      return apiClient.request(`/roles/${id}/permissions`, {
        method: 'PUT',
        body: JSON.stringify({ permissions }),
      });
    },

    // 获取所有权限
    async getPermissions() {
      return apiClient.get('/roles/permissions');
    },

    // 创建权限
    async createPermission(data) {
      return apiClient.post('/roles/permissions', data);
    },

    // 更新权限
    async updatePermission(id, data) {
      return apiClient.patch(`/roles/permissions/${id}`, data);
    },

    // 删除权限
    async deletePermission(id) {
      return apiClient.delete(`/roles/permissions/${id}`);
    },

    // 获取用户角色
    async getUserRoles(userId) {
      return apiClient.get(`/roles/users/${userId}/roles`);
    },

    // 分配角色给用户
    async assignRole(userId, roleId, expiresAt = null) {
      return apiClient.post(`/roles/users/${userId}/roles`, { roleId, expiresAt });
    },

    // 移除用户角色
    async removeRole(userId, roleId) {
      return apiClient.delete(`/roles/users/${userId}/roles/${roleId}`);
    },
  },
};

// ============= 积分系统 API (Imported from Feature) =============
export { rewardsApi } from '../extensions/rewards/api';
export { shopApi } from '../extensions/shop/api';
export { ledgerApi } from '../extensions/ledger/api';

// ============ 表情包管理 API =============
export { emojiApi } from '../extensions/emojis/api';



// ============= 广告系统 API =============
export { adsApi } from '../extensions/ads/api';

// ============= Webhook 配置 API =============
export const webhookConfigApi = {
  // 获取当前已注册的可订阅 Webhook 事件目录
  async getEvents() {
    return apiClient.get('/settings/webhook/events');
  },

  // 测试 Webhook 连接（支持切换渠道预览测试、复用同渠道已保存加密密钥与自定义超时）
  async testWebhook({ channel, channelConfig, url, secret, useSavedSecret = true, timeout } = {}) {
    const payload = { useSavedSecret };
    if (channel) {
      payload.channel = channel;
    }
    if (channelConfig && typeof channelConfig === 'object') {
      payload.channelConfig = channelConfig;
    }
    if (typeof url === 'string') {
      payload.url = url;
    }
    if (typeof secret === 'string' && secret.trim() !== '') {
      payload.secret = secret.trim();
    }
    if (timeout !== undefined && timeout !== null) {
      payload.timeout = Number(timeout);
    }
    return apiClient.post('/settings/webhook/test', payload);
  },

  // 获取近期 Webhook 投递摘要记录
  async getLogs(limit = 50) {
    return apiClient.get('/settings/webhook/logs', { limit });
  },

  // 清空近期 Webhook 投递摘要记录
  async clearLogs() {
    return apiClient.delete('/settings/webhook/logs');
  },
};

// ============= 在线状态心跳 API =============
export const onlineApi = {
  async ping() {
    return apiClient.post('/online/ping');
  },
};

// 导出 API 客户端实例
export default apiClient;
