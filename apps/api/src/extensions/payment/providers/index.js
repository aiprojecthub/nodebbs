import { PAYMENT_PROVIDERS } from '../constants.js';
import { AlipayProvider } from './alipay.js';
import { WechatPayProvider } from './wechat.js';
import { PaymentProviderError } from './base.js';

/**
 * 创建支付渠道适配器实例
 * @param {string} provider
 * @param {object} config
 * @param {{ isSandbox?: boolean }} [options]
 */
export function createPaymentProvider(provider, config = {}, options = {}) {
  switch (provider) {
    case PAYMENT_PROVIDERS.ALIPAY:
      return new AlipayProvider(config, options);
    case PAYMENT_PROVIDERS.WECHAT:
      return new WechatPayProvider(config, options);
    default:
      throw new PaymentProviderError('UNKNOWN_PROVIDER', `不支持的支付渠道: ${provider}`, 400);
  }
}
