/**
 * 支付渠道适配器基类与错误定义
 */

export class PaymentProviderError extends Error {
  constructor(code, message, statusCode = 502, raw = null) {
    super(message);
    this.name = 'PaymentProviderError';
    this.code = code;
    this.statusCode = statusCode;
    this.raw = raw;
  }
}

export class BasePaymentProvider {
  constructor(providerName, config = {}, options = {}) {
    this.providerName = providerName;
    this.config = config;
    this.isSandbox = !!options.isSandbox;
  }

  async createPayment() {
    throw new Error(`${this.providerName}: createPayment not implemented`);
  }

  async queryPayment() {
    throw new Error(`${this.providerName}: queryPayment not implemented`);
  }

  async closePayment() {
    throw new Error(`${this.providerName}: closePayment not implemented`);
  }

  async createRefund() {
    throw new Error(`${this.providerName}: createRefund not implemented`);
  }

  async verifyAndParseWebhook() {
    throw new Error(`${this.providerName}: verifyAndParseWebhook not implemented`);
  }

  formatWebhookResponse(ok, message = '') {
    return {
      statusCode: ok ? 200 : 400,
      contentType: 'application/json',
      body: { ok, message },
    };
  }
}
