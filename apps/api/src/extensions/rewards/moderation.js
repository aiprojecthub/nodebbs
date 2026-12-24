import { eq, inArray } from 'drizzle-orm';
import db from '../../db/index.js';
import { createFieldAdapter } from '../../services/moderation/adapters.js';
import { truncateText } from '../../utils/normalization.js';
import {
  MAX_SNAPSHOT_CONTENT_LENGTH,
  MAX_SNAPSHOT_EXCERPT_LENGTH,
  normalizeSnapshot,
} from '../../services/moderation/constants.js';
import { postRewards } from './schema.js';

/**
 * 打赏留言审核适配器（kind = 'stage'）。
 *
 * 审核开启时：转账照常、通知与账本描述用中性文案，留言不落 post_rewards.message，
 * 而是暂存于审核队列；通过后由 apply() 写回 message，公开打赏列表随即显示。
 * 由奖励扩展在其插件初始化时自注册（依赖 moderation 插件）。
 */
export function createRewardMessageAdapter() {
  return createFieldAdapter({
    type: 'reward_message',
    label: '打赏留言',
    field: 'message',
    diffKind: 'text',
    badgeVariant: 'secondary',
    applyValue: async (dbx, rewardId, value) => {
      await dbx.update(postRewards).set({ message: value }).where(eq(postRewards.id, rewardId));
    },
    describe: (item) => {
      const s = item.snapshot || {};
      if (Array.isArray(s.meta)) {
        return normalizeSnapshot(s);
      }
      const text = s.new ?? item.payload?.value ?? '';
      const meta = [];
      if (s.meta?.amount != null) {
        meta.push({ label: '打赏金额', value: String(s.meta.amount) });
      }
      return normalizeSnapshot({
        title: '打赏留言',
        excerpt: truncateText(text, MAX_SNAPSHOT_EXCERPT_LENGTH) || null,
        content: truncateText(text, MAX_SNAPSHOT_CONTENT_LENGTH) || null,
        href: s.href ?? null,
        hrefLabel: s.href ? '查看目标内容' : null,
        meta,
      });
    },
    batchGetLiveStatus: async (rewardIds) => {
      const map = new Map();
      if (!rewardIds || rewardIds.length === 0) return map;
      const rows = await db
        .select({ id: postRewards.id })
        .from(postRewards)
        .where(inArray(postRewards.id, rewardIds));
      const existing = new Set(rows.map((r) => r.id));
      for (const id of rewardIds) {
        map.set(
          id,
          existing.has(id)
            ? { exists: true, label: '正常', variant: 'default' }
            : { exists: false, isDeleted: true, label: '打赏记录不存在', variant: 'destructive' }
        );
      }
      return map;
    },
    oplogTarget: (item) => ({
      targetType: item.meta?.targetType || item.snapshot?.meta?.targetType || 'post',
      targetId: item.meta?.targetId ?? item.snapshot?.meta?.targetId ?? item.snapshot?.meta?.postId ?? item.targetId,
      targetLabel: '打赏留言审核',
    }),
  });
}
