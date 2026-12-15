/**
 * OAuth 服务统一错误类
 *
 * 所有面向用户的可预期业务/协议错误应抛出 OAuthError（带明确 statusCode 与安全文案）；
 * 路由层据 instanceof OAuthError 透传 message，其余未知异常仅记服务端日志并返回通用兜底提示，
 * 避免内部堆栈、含密钥的 URL 或第三方原始报文泄露给客户端。
 */
export class OAuthError extends Error {
  /**
   * @param {string} code - 错误码
   * @param {string} message - 面向用户的安全错误消息
   * @param {number|object} [statusCodeOrDetails=400] - HTTP 状态码（或兼容旧签名的 details 对象）
   * @param {object} [details={}] - 额外的错误详情（仅用于服务端日志，不直接下发）
   */
  constructor(code, message, statusCodeOrDetails = 400, details = {}) {
    super(message);
    this.name = 'OAuthError';
    this.code = code;
    if (typeof statusCodeOrDetails === 'number') {
      this.statusCode = statusCodeOrDetails;
      this.details = details;
    } else {
      this.statusCode = 400;
      this.details = statusCodeOrDetails || {};
    }
  }

  toJSON() {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      statusCode: this.statusCode,
      details: this.details,
    };
  }
}

export const OAuthErrorCode = {
  PROVIDER_NOT_CONFIGURED: 'PROVIDER_NOT_CONFIGURED',
  PROVIDER_DISABLED: 'PROVIDER_DISABLED',
  UNSUPPORTED_PROVIDER: 'UNSUPPORTED_PROVIDER',
  INVALID_CONFIG: 'INVALID_CONFIG',
  INVALID_STATE: 'INVALID_STATE',
  INVALID_TICKET: 'INVALID_TICKET',
  TOKEN_EXCHANGE_FAILED: 'TOKEN_EXCHANGE_FAILED',
  USER_INFO_FAILED: 'USER_INFO_FAILED',
  LOGIN_FAILED: 'LOGIN_FAILED',
  EMAIL_CONFLICT: 'EMAIL_CONFLICT',
  ACCOUNT_OCCUPIED: 'ACCOUNT_OCCUPIED',
  PROVIDER_ALREADY_LINKED: 'PROVIDER_ALREADY_LINKED',
  ACCOUNT_DELETED: 'ACCOUNT_DELETED',
  REGISTRATION_NOT_ALLOWED: 'REGISTRATION_NOT_ALLOWED',
  LAST_LOGIN_METHOD: 'LAST_LOGIN_METHOD',
  NOT_LINKED: 'NOT_LINKED',
  USER_NOT_FOUND: 'USER_NOT_FOUND',
};

/**
 * 统一的 OAuth 路由错误响应辅助函数
 *
 * OAuthError 按自身 statusCode 返回安全文案与错误码；
 * 其余未知异常统一记录日志并返回兜底文案，防止敏感信息外泄。
 */
export function sendOAuthError(
  fastify,
  reply,
  error,
  { logContext = '[OAuth] 操作失败', fallbackMessage = '第三方登录失败，请稍后重试', fallbackStatus = 400 } = {}
) {
  if (error instanceof OAuthError) {
    if (error.statusCode >= 500) {
      fastify.log.error(error, logContext);
    } else {
      fastify.log.warn({ code: error.code, details: error.details }, `${logContext}: ${error.message}`);
    }
    return reply.code(error.statusCode).send({
      error: error.message,
      code: error.code,
    });
  }

  fastify.log.error(error, logContext);
  return reply.code(fallbackStatus).send({ error: fallbackMessage });
}
