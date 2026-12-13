/**
 * 支付扩展数据初始化
 * 初始化默认支付渠道记录（支付宝 / 微信支付，默认禁用等待后台配置密钥）
 */

import { paymentProviders } from '../../extensions/payment/schema.js';
import {
  PAYMENT_PROVIDERS,
  PROVIDER_DEFAULT_SCENES,
} from '../../extensions/payment/constants.js';
import { eq } from 'drizzle-orm';
import { BaseSeeder } from './base.js';
import chalk from 'chalk';

export const DEFAULT_PAYMENT_PROVIDERS = [
  {
    provider: PAYMENT_PROVIDERS.ALIPAY,
    displayName: '支付宝',
    isEnabled: false,
    isSandbox: false,
    supportedScenes: JSON.stringify(PROVIDER_DEFAULT_SCENES[PAYMENT_PROVIDERS.ALIPAY]),
    publicConfig: JSON.stringify({}),
    displayOrder: 1,
  },
  {
    provider: PAYMENT_PROVIDERS.WECHAT,
    displayName: '微信支付',
    isEnabled: false,
    isSandbox: false,
    supportedScenes: JSON.stringify(PROVIDER_DEFAULT_SCENES[PAYMENT_PROVIDERS.WECHAT]),
    publicConfig: JSON.stringify({}),
    displayOrder: 2,
  },
];

export class PaymentSeeder extends BaseSeeder {
  constructor() {
    super('payment');
  }

  async init(db, reset = false) {
    this.logger.header('初始化支付扩展 (渠道配置)');

    let addedCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    const skipped = [];

    for (const item of DEFAULT_PAYMENT_PROVIDERS) {
      try {
        const [existing] = await db
          .select()
          .from(paymentProviders)
          .where(eq(paymentProviders.provider, item.provider))
          .limit(1);

        if (existing) {
          if (reset) {
            await db
              .update(paymentProviders)
              .set({
                displayName: item.displayName,
                supportedScenes: item.supportedScenes,
                displayOrder: item.displayOrder,
              })
              .where(eq(paymentProviders.id, existing.id));
            updatedCount++;
            this.logger.success(`重置: ${item.displayName} (${item.provider})`);
          } else {
            skippedCount++;
            skipped.push(`${item.displayName} (${item.provider})`);
          }
        } else {
          await db.insert(paymentProviders).values(item);
          addedCount++;
          this.logger.success(`新增: ${item.displayName} (${item.provider})`);
        }
      } catch (error) {
        this.logger.error(`失败: ${item.displayName}`, error);
      }
    }

    if (skipped.length > 0) {
      this.logger.info(`跳过: ${skipped.join(', ')} (已存在)`);
    }

    this.logger.summary({
      total: DEFAULT_PAYMENT_PROVIDERS.length,
      addedCount,
      updatedCount,
      skippedCount,
    });
    return {
      total: DEFAULT_PAYMENT_PROVIDERS.length,
      addedCount,
      updatedCount,
      skippedCount,
    };
  }

  async list() {
    this.logger.header('支付渠道列表');
    DEFAULT_PAYMENT_PROVIDERS.forEach((p) => {
      this.logger.item(`${chalk.bold(p.displayName)} (${p.provider}):`, '💳');
      this.logger.detail(`支持场景: ${p.supportedScenes}`);
    });
    this.logger.divider();
    this.logger.result(`Total: ${DEFAULT_PAYMENT_PROVIDERS.length} payment providers`);
  }

  async clean(db) {
    this.logger.warn('正在清空支付渠道配置...');
    await db.delete(paymentProviders);
    this.logger.success('已清空支付渠道配置 (paymentProviders)');
  }
}
