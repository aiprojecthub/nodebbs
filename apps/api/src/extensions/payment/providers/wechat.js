import { createDecipheriv, createSign, createVerify, randomBytes } from 'node:crypto';
import { BasePaymentProvider, PaymentProviderError } from './base.js';
import { normalizePem } from '../crypto.js';
import { PAYMENT_SCENES } from '../constants.js';

const WECHAT_API_ORIGIN = 'https://api.mch.weixin.qq.com';
const MAX_TIMESTAMP_DRIFT_SECONDS = 300; // ±5 分钟防重放窗口

/**
 * 微信支付 API v3 适配器（零第三方 SDK，纯 Node.js 原生 crypto + fetch）
 *
 * 所需配置 config：
 * - appId: 绑定商户号的 AppID（公众号 / 小程序 / 移动应用）
 * - mchId: 微信支付商户号
 * - mchSerialNo: 商户 API 证书序列号
 * - privateKey: 商户 API 私钥 (apiclient_key.pem)
 * - apiV3Key: 32 字节 APIv3 密钥（用于 AES-256-GCM 解密异步回调）
 * - publicKeyId: 可选，微信支付公钥 ID（如 PUB_KEY_ID_xxx，使用微信支付公钥模式时推荐填写）
 * - wechatPublicKey: 微信支付公钥或平台证书公钥 PEM（用于回调验签）
 */
export class WechatPayProvider extends BasePaymentProvider {
  constructor(config = {}, options = {}) {
    super('wechat', config, options);
  }

  assertConfigured() {
    const required = ['appId', 'mchId', 'mchSerialNo', 'privateKey', 'apiV3Key'];
    const missing = required.filter((k) => !this.config[k]);
    if (missing.length > 0) {
      throw new PaymentProviderError(
        'WECHAT_NOT_CONFIGURED',
        `微信支付渠道尚未完成配置（缺少: ${missing.join(', ')}）`,
        400
      );
    }
  }

  getPrivateKeyPem() {
    return normalizePem(this.config.privateKey, 'PRIVATE KEY');
  }

  getWechatPublicKeyPem() {
    return normalizePem(this.config.wechatPublicKey, 'PUBLIC KEY');
  }

  signMessage(message) {
    const signer = createSign('RSA-SHA256');
    signer.update(message, 'utf8');
    signer.end();
    return signer.sign(this.getPrivateKeyPem(), 'base64');
  }

  buildAuthorization(method, urlPath, bodyStr = '') {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonceStr = randomBytes(16).toString('hex');
    const message = `${method.toUpperCase()}\n${urlPath}\n${timestamp}\n${nonceStr}\n${bodyStr}\n`;
    const signature = this.signMessage(message);
    return (
      `WECHATPAY2-SHA256-RSA2048 ` +
      `mchid="${this.config.mchId}",` +
      `nonce_str="${nonceStr}",` +
      `signature="${signature}",` +
      `timestamp="${timestamp}",` +
      `serial_no="${this.config.mchSerialNo}"`
    );
  }

  async callApi(method, urlPath, bodyObj = null) {
    this.assertConfigured();
    const bodyStr = bodyObj ? JSON.stringify(bodyObj) : '';
    const authHeader = this.buildAuthorization(method, urlPath, bodyStr);

    const headers = {
      Authorization: authHeader,
      Accept: 'application/json',
      'User-Agent': 'NodeBBS-Payment/1.0',
    };
    if (bodyObj) {
      headers['Content-Type'] = 'application/json';
    }
    if (this.config.publicKeyId) {
      headers['Wechatpay-Serial'] = this.config.publicKeyId;
    }

    const response = await fetch(`${WECHAT_API_ORIGIN}${urlPath}`, {
      method: method.toUpperCase(),
      headers,
      ...(bodyObj ? { body: bodyStr } : {}),
    });

    const rawText = await response.text();
    let parsed = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = { rawText };
      }
    }

    if (!response.ok) {
      throw new PaymentProviderError(
        parsed?.code || `WECHAT_HTTP_${response.status}`,
        parsed?.message || `微信支付接口异常 (${response.status})`,
        response.status >= 500 ? 502 : 400,
        parsed
      );
    }

    return parsed || {};
  }

  async createPayment({ order, notifyUrl, clientIp, openid }) {
    this.assertConfigured();
    const scene = order.scene || PAYMENT_SCENES.WECHAT_NATIVE;
    const basePayload = {
      appid: this.config.appId,
      mchid: this.config.mchId,
      description: order.subject.slice(0, 127),
      out_trade_no: order.orderNo,
      time_expire: new Date(order.expiresAt).toISOString().replace(/\.\d{3}Z$/, '+00:00'),
      notify_url: notifyUrl,
      amount: {
        total: Number(order.amount),
        currency: order.fiatCurrency || 'CNY',
      },
    };

    if (scene === PAYMENT_SCENES.WECHAT_NATIVE) {
      const data = await this.callApi('POST', '/v3/pay/transactions/native', basePayload);
      return {
        type: 'qr',
        qrCode: data.code_url,
        raw: data,
      };
    }

    if (scene === PAYMENT_SCENES.WECHAT_H5) {
      const data = await this.callApi('POST', '/v3/pay/transactions/h5', {
        ...basePayload,
        scene_info: {
          payer_client_ip: clientIp || '127.0.0.1',
          h5_info: {
            type: 'Wap',
          },
        },
      });
      return {
        type: 'url',
        redirectUrl: data.h5_url,
        raw: data,
      };
    }

    if (scene === PAYMENT_SCENES.WECHAT_JSAPI) {
      if (!openid) {
        throw new PaymentProviderError('MISSING_OPENID', '微信 JSAPI 支付需要提供用户 openid', 400);
      }
      const data = await this.callApi('POST', '/v3/pay/transactions/jsapi', {
        ...basePayload,
        payer: { openid },
      });
      const timeStamp = String(Math.floor(Date.now() / 1000));
      const nonceStr = randomBytes(16).toString('hex');
      const pkg = `prepay_id=${data.prepay_id}`;
      const paySign = this.signMessage(`${this.config.appId}\n${timeStamp}\n${nonceStr}\n${pkg}\n`);
      return {
        type: 'jsapi',
        jsapiParams: {
          appId: this.config.appId,
          timeStamp,
          nonceStr,
          package: pkg,
          signType: 'RSA',
          paySign,
        },
        raw: data,
      };
    }

    throw new PaymentProviderError('UNSUPPORTED_SCENE', `微信支付不支持支付场景: ${scene}`, 400);
  }

  async queryPayment({ orderNo }) {
    this.assertConfigured();
    const urlPath = `/v3/pay/transactions/out-trade-no/${encodeURIComponent(orderNo)}?mchid=${encodeURIComponent(this.config.mchId)}`;
    try {
      const data = await this.callApi('GET', urlPath);
      let status = 'pending';
      if (data.trade_state === 'SUCCESS') {
        status = 'paid';
      } else if (['CLOSED', 'REVOKED', 'PAYERROR'].includes(data.trade_state)) {
        status = 'closed';
      }
      return {
        status,
        providerTradeNo: data.transaction_id || null,
        paidAmount: data.amount?.total != null ? Number(data.amount.total) : null,
        paidAt: data.success_time ? new Date(data.success_time) : null,
        raw: data,
      };
    } catch (error) {
      if (error?.code === 'ORDER_NOT_EXIST') {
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
    this.assertConfigured();
    const urlPath = `/v3/pay/transactions/out-trade-no/${encodeURIComponent(orderNo)}/close`;
    try {
      await this.callApi('POST', urlPath, { mchid: this.config.mchId });
      return { closed: true, raw: null };
    } catch (error) {
      if (error?.code === 'ORDER_CLOSED' || error?.code === 'ORDER_NOT_EXIST') {
        return { closed: true, raw: error.raw };
      }
      throw error;
    }
  }

  async createRefund({ order, refund, notifyUrl }) {
    this.assertConfigured();
    const data = await this.callApi('POST', '/v3/refund/domestic/refunds', {
      out_trade_no: order.orderNo,
      out_refund_no: refund.refundNo,
      reason: refund.reason || '管理员发起退款',
      ...(notifyUrl ? { notify_url: notifyUrl } : {}),
      amount: {
        refund: Number(refund.amount),
        total: Number(order.amount),
        currency: order.fiatCurrency || 'CNY',
      },
    });

    return {
      status: data.status === 'SUCCESS' ? 'succeeded' : 'pending',
      providerRefundNo: data.refund_id || null,
      raw: data,
    };
  }

  async queryRefund({ refund }) {
    this.assertConfigured();
    const urlPath = `/v3/refund/domestic/refunds/${encodeURIComponent(refund.refundNo)}`;
    const data = await this.callApi('GET', urlPath);

    let status = 'pending';
    if (data.status === 'SUCCESS') {
      status = 'succeeded';
    } else if (data.status === 'CLOSED' || data.status === 'ABNORMAL') {
      status = 'failed';
    }

    return {
      status,
      providerRefundNo: data.refund_id || refund.providerRefundNo || null,
      raw: data,
    };
  }

  decryptResource(resource) {
    const key = Buffer.from(this.config.apiV3Key, 'utf8');
    if (key.length !== 32) {
      throw new PaymentProviderError('INVALID_APIV3_KEY', '微信 APIv3 密钥长度必须为 32 字节', 500);
    }
    const ciphertextBuf = Buffer.from(resource.ciphertext, 'base64');
    const authTag = ciphertextBuf.subarray(ciphertextBuf.length - 16);
    const data = ciphertextBuf.subarray(0, ciphertextBuf.length - 16);

    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(resource.nonce, 'utf8'));
    decipher.setAuthTag(authTag);
    if (resource.associated_data) {
      decipher.setAAD(Buffer.from(resource.associated_data, 'utf8'));
    }
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    return JSON.parse(decrypted);
  }

  async verifyAndParseWebhook({ headers, rawBody, parsedBody }) {
    this.assertConfigured();
    if (!this.config.wechatPublicKey) {
      throw new PaymentProviderError('MISSING_WECHAT_PUBLIC_KEY', '未配置微信支付公钥，无法校验回调签名', 500);
    }

    const timestamp = headers['wechatpay-timestamp'];
    const nonce = headers['wechatpay-nonce'];
    const signature = headers['wechatpay-signature'];
    const serial = headers['wechatpay-serial'];

    if (!timestamp || !nonce || !signature || !rawBody) {
      throw new PaymentProviderError('MISSING_SIGNATURE_HEADERS', '缺少微信回调签名头或原始报文', 400);
    }

    // 防重放时间窗口校验（±5分钟）
    const drift = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
    if (!Number.isFinite(drift) || drift > MAX_TIMESTAMP_DRIFT_SECONDS) {
      throw new PaymentProviderError('TIMESTAMP_EXPIRED', '微信回调时间戳超出允许范围', 400);
    }

    // 若配置了 publicKeyId，核对回调头序列号
    if (this.config.publicKeyId && serial && serial !== this.config.publicKeyId) {
      throw new PaymentProviderError('SERIAL_MISMATCH', '微信回调公钥序列号不匹配', 400);
    }

    const verifyMessage = `${timestamp}\n${nonce}\n${rawBody}\n`;
    const verifier = createVerify('RSA-SHA256');
    verifier.update(verifyMessage, 'utf8');
    verifier.end();
    const ok = verifier.verify(this.getWechatPublicKeyPem(), signature, 'base64');
    if (!ok) {
      throw new PaymentProviderError('INVALID_SIGNATURE', '微信支付回调验签失败', 400);
    }

    const body = parsedBody || JSON.parse(rawBody);
    const decrypted = this.decryptResource(body.resource);

    if (decrypted.mchid && decrypted.mchid !== this.config.mchId) {
      throw new PaymentProviderError('MCHID_MISMATCH', '微信支付回调商户号不匹配', 400);
    }

    // 区分支付回调与退款回调
    if (body.event_type?.startsWith('REFUND.')) {
      let refundStatus = 'ignored';
      if (decrypted.refund_status === 'SUCCESS') {
        refundStatus = 'succeeded';
      } else if (['CLOSED', 'ABNORMAL'].includes(decrypted.refund_status)) {
        refundStatus = 'failed';
      }

      return {
        eventId: body.id,
        eventType: body.event_type,
        kind: 'refund',
        orderNo: decrypted.out_trade_no,
        refundNo: decrypted.out_refund_no,
        providerRefundNo: decrypted.refund_id || null,
        amount: decrypted.amount?.refund != null ? Number(decrypted.amount.refund) : 0,
        status: refundStatus,
        refundedAt: decrypted.success_time ? new Date(decrypted.success_time) : new Date(),
        raw: decrypted,
      };
    }

    let payStatus = 'ignored';
    if (body.event_type === 'TRANSACTION.SUCCESS' && decrypted.trade_state === 'SUCCESS') {
      payStatus = 'paid';
    }

    return {
      eventId: body.id,
      eventType: body.event_type || 'UNKNOWN',
      kind: 'payment',
      orderNo: decrypted.out_trade_no,
      providerTradeNo: decrypted.transaction_id || null,
      amount: decrypted.amount?.total != null ? Number(decrypted.amount.total) : 0,
      status: payStatus,
      paidAt: decrypted.success_time ? new Date(decrypted.success_time) : new Date(),
      raw: decrypted,
    };
  }

  formatWebhookResponse(ok, message = '') {
    return {
      statusCode: ok ? 200 : 500,
      contentType: 'application/json',
      body: ok
        ? { code: 'SUCCESS', message: '成功' }
        : { code: 'FAIL', message: message || '处理失败' },
    };
  }
}
