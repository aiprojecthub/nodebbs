import { createSign, createVerify } from 'node:crypto';
import { BasePaymentProvider, PaymentProviderError } from './base.js';
import { normalizePem } from '../crypto.js';
import { PAYMENT_SCENES } from '../constants.js';

const ALIPAY_PROD_GATEWAY = 'https://openapi.alipay.com/gateway.do';
const ALIPAY_SANDBOX_GATEWAY = 'https://openapi-sandbox.dl.alipaydev.com/gateway.do';

/**
 * 格式化支付宝要求的 GMT+8 时间戳 (YYYY-MM-DD HH:mm:ss)
 */
function formatAlipayTimestamp(date = new Date()) {
  const cnTime = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${cnTime.getUTCFullYear()}-${pad(cnTime.getUTCMonth() + 1)}-${pad(cnTime.getUTCDate())} ` +
    `${pad(cnTime.getUTCHours())}:${pad(cnTime.getUTCMinutes())}:${pad(cnTime.getUTCSeconds())}`
  );
}

function fenToYuan(fen) {
  return (Number(fen) / 100).toFixed(2);
}

function yuanToFen(yuan) {
  return Math.round(Number(yuan) * 100);
}

/**
 * 支付宝 OpenAPI RSA2 适配器（零第三方 SDK，纯 Node.js 原生 crypto + fetch）
 *
 * 所需配置 config：
 * - appId: 支付宝应用 AppID
 * - privateKey: 应用私钥（支持 PKCS8/PKCS1 或单行 Base64）
 * - alipayPublicKey: 支付宝公钥（支持 PEM 或单行 Base64）
 */
export class AlipayProvider extends BasePaymentProvider {
  constructor(config = {}, options = {}) {
    super('alipay', config, options);
    this.gateway = this.isSandbox ? ALIPAY_SANDBOX_GATEWAY : ALIPAY_PROD_GATEWAY;
  }

  assertConfigured() {
    if (!this.config.appId || !this.config.privateKey || !this.config.alipayPublicKey) {
      throw new PaymentProviderError('ALIPAY_NOT_CONFIGURED', '支付宝渠道尚未完成配置（缺少 AppID 或密钥）', 400);
    }
  }

  getPrivateKeyPem() {
    return normalizePem(this.config.privateKey, 'PRIVATE KEY');
  }

  getAlipayPublicKeyPem() {
    return normalizePem(this.config.alipayPublicKey, 'PUBLIC KEY');
  }

  buildSignContent(params, excludeKeys = ['sign']) {
    return Object.keys(params)
      .filter((k) => !excludeKeys.includes(k) && params[k] !== undefined && params[k] !== null && params[k] !== '')
      .sort()
      .map((k) => `${k}=${typeof params[k] === 'object' ? JSON.stringify(params[k]) : String(params[k])}`)
      .join('&');
  }

  signParams(params) {
    const content = this.buildSignContent(params, ['sign']);
    const signer = createSign('RSA-SHA256');
    signer.update(content, 'utf8');
    signer.end();
    return signer.sign(this.getPrivateKeyPem(), 'base64');
  }

  verifyContent(content, signature) {
    if (!signature) return false;
    try {
      const verifier = createVerify('RSA-SHA256');
      verifier.update(content, 'utf8');
      verifier.end();
      return verifier.verify(this.getAlipayPublicKeyPem(), signature, 'base64');
    } catch {
      return false;
    }
  }

  buildCommonParams(method, bizContent, { notifyUrl, returnUrl } = {}) {
    const params = {
      app_id: this.config.appId,
      method,
      format: 'JSON',
      charset: 'utf-8',
      sign_type: 'RSA2',
      timestamp: formatAlipayTimestamp(),
      version: '1.0',
      biz_content: JSON.stringify(bizContent),
    };
    if (notifyUrl) params.notify_url = notifyUrl;
    if (returnUrl) params.return_url = returnUrl;
    params.sign = this.signParams(params);
    return params;
  }

  /**
   * 服务端同步调用支付宝网关接口（如当面付、查单、关单、退款）
   */
  async callApi(method, bizContent, { notifyUrl } = {}) {
    this.assertConfigured();
    const params = this.buildCommonParams(method, bizContent, { notifyUrl });
    const body = new URLSearchParams(params);

    const response = await fetch(this.gateway, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
      },
      body: body.toString(),
    });

    if (!response.ok) {
      throw new PaymentProviderError('ALIPAY_HTTP_ERROR', `支付宝网关 HTTP 异常: ${response.status}`, 502);
    }

    const rawText = await response.text();
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new PaymentProviderError('ALIPAY_INVALID_RESPONSE', '支付宝返回非 JSON 响应', 502, rawText);
    }

    const responseKey = `${method.replace(/\./g, '_')}_response`;
    const result = parsed[responseKey];
    if (!result) {
      throw new PaymentProviderError('ALIPAY_INVALID_RESPONSE', '支付宝响应结构缺失', 502, parsed);
    }

    if (result.code !== '10000') {
      throw new PaymentProviderError(
        result.sub_code || result.code || 'ALIPAY_API_ERROR',
        result.sub_msg || result.msg || '支付宝接口调用失败',
        400,
        result
      );
    }

    return result;
  }

  async createPayment({ order, notifyUrl, returnUrl }) {
    this.assertConfigured();
    const scene = order.scene || PAYMENT_SCENES.ALIPAY_QR;
    const totalAmount = fenToYuan(order.amount);
    const timeExpire = formatAlipayTimestamp(new Date(order.expiresAt));

    if (scene === PAYMENT_SCENES.ALIPAY_QR) {
      const result = await this.callApi(
        'alipay.trade.precreate',
        {
          out_trade_no: order.orderNo,
          total_amount: totalAmount,
          subject: order.subject,
          time_expire: timeExpire,
        },
        { notifyUrl }
      );
      return {
        type: 'qr',
        qrCode: result.qr_code,
        raw: result,
      };
    }

    if (scene === PAYMENT_SCENES.ALIPAY_PAGE) {
      const params = this.buildCommonParams(
        'alipay.trade.page.pay',
        {
          out_trade_no: order.orderNo,
          product_code: 'FAST_INSTANT_TRADE_PAY',
          total_amount: totalAmount,
          subject: order.subject,
          time_expire: timeExpire,
        },
        { notifyUrl, returnUrl }
      );
      const redirectUrl = `${this.gateway}?${new URLSearchParams(params).toString()}`;
      return {
        type: 'url',
        redirectUrl,
        raw: { method: 'alipay.trade.page.pay' },
      };
    }

    if (scene === PAYMENT_SCENES.ALIPAY_WAP) {
      const params = this.buildCommonParams(
        'alipay.trade.wap.pay',
        {
          out_trade_no: order.orderNo,
          product_code: 'QUICK_WAP_WAY',
          total_amount: totalAmount,
          subject: order.subject,
          time_expire: timeExpire,
        },
        { notifyUrl, returnUrl }
      );
      const redirectUrl = `${this.gateway}?${new URLSearchParams(params).toString()}`;
      return {
        type: 'url',
        redirectUrl,
        raw: { method: 'alipay.trade.wap.pay' },
      };
    }

    throw new PaymentProviderError('UNSUPPORTED_SCENE', `支付宝不支持支付场景: ${scene}`, 400);
  }

  async queryPayment({ orderNo }) {
    try {
      const result = await this.callApi('alipay.trade.query', {
        out_trade_no: orderNo,
      });

      let status = 'pending';
      if (result.trade_status === 'TRADE_SUCCESS' || result.trade_status === 'TRADE_FINISHED') {
        status = 'paid';
      } else if (result.trade_status === 'TRADE_CLOSED') {
        status = 'closed';
      }

      return {
        status,
        providerTradeNo: result.trade_no || null,
        paidAmount: result.total_amount ? yuanToFen(result.total_amount) : null,
        paidAt: result.send_pay_date ? new Date(`${result.send_pay_date.replace(' ', 'T')}+08:00`) : null,
        raw: result,
      };
    } catch (error) {
      // 用户尚未扫码进入支付宝时，alipay.trade.query 会返回 ACQ.TRADE_NOT_EXIST，视为 pending
      if (error?.code === 'ACQ.TRADE_NOT_EXIST') {
        return {
          status: 'pending',
          providerTradeNo: null,
          paidAmount: null,
          paidAt: null,
          raw: error.raw,
        };
      }
      throw error;
    }
  }

  async closePayment({ orderNo }) {
    try {
      const result = await this.callApi('alipay.trade.close', {
        out_trade_no: orderNo,
      });
      return { closed: true, raw: result };
    } catch (error) {
      // 交易未创建或已关闭时按关单成功处理
      if (error?.code === 'ACQ.TRADE_NOT_EXIST' || error?.code === 'ACQ.TRADE_STATUS_ERROR') {
        return { closed: true, raw: error.raw };
      }
      throw error;
    }
  }

  async createRefund({ order, refund }) {
    const result = await this.callApi('alipay.trade.refund', {
      out_trade_no: order.orderNo,
      trade_no: order.providerTradeNo || undefined,
      refund_amount: fenToYuan(refund.amount),
      out_request_no: refund.refundNo,
      refund_reason: refund.reason || '管理员发起退款',
    });

    return {
      status: result.fund_change === 'Y' ? 'succeeded' : 'pending',
      providerRefundNo: result.trade_no || refund.refundNo,
      raw: result,
    };
  }

  async queryRefund({ order, refund }) {
    const result = await this.callApi('alipay.trade.fastpay.refund.query', {
      out_trade_no: order.orderNo,
      trade_no: order.providerTradeNo || undefined,
      out_request_no: refund.refundNo,
    });

    const isSuccess =
      result.refund_status === 'REFUND_SUCCESS' ||
      (result.out_request_no === refund.refundNo && Boolean(result.refund_amount));

    return {
      status: isSuccess ? 'succeeded' : 'pending',
      providerRefundNo: result.trade_no || refund.providerRefundNo || refund.refundNo,
      raw: result,
    };
  }

  async verifyAndParseWebhook({ parsedBody }) {
    this.assertConfigured();
    const params = parsedBody || {};
    const sign = params.sign;
    const signContent = this.buildSignContent(params, ['sign', 'sign_type']);
    const verified = this.verifyContent(signContent, sign);

    if (!verified) {
      throw new PaymentProviderError('INVALID_SIGNATURE', '支付宝异步通知验签失败', 400);
    }
    if (params.app_id !== this.config.appId) {
      throw new PaymentProviderError('APP_ID_MISMATCH', '支付宝通知 app_id 不匹配', 400);
    }

    const tradeStatus = params.trade_status;
    let status = 'ignored';
    if (tradeStatus === 'TRADE_SUCCESS' || tradeStatus === 'TRADE_FINISHED') {
      status = 'paid';
    } else if (tradeStatus === 'TRADE_CLOSED') {
      status = 'closed';
    }

    return {
      eventId: params.notify_id || `${params.out_trade_no}_${tradeStatus}_${params.notify_time || Date.now()}`,
      eventType: tradeStatus || 'UNKNOWN',
      kind: 'payment',
      orderNo: params.out_trade_no,
      providerTradeNo: params.trade_no || null,
      amount: params.total_amount ? yuanToFen(params.total_amount) : 0,
      status,
      paidAt: params.gmt_payment ? new Date(`${params.gmt_payment.replace(' ', 'T')}+08:00`) : new Date(),
      raw: params,
    };
  }

  formatWebhookResponse(ok) {
    return {
      statusCode: ok ? 200 : 400,
      contentType: 'text/plain; charset=utf-8',
      body: ok ? 'success' : 'failure',
    };
  }
}
