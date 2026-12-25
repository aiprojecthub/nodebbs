import { and, eq, or, sql } from 'drizzle-orm';
import db from '#core/db/index.js';
import { generateSlug } from '#core/utils/slug.js';
import { truncateText } from '#core/utils/normalization.js';
import {
  MAX_SNAPSHOT_CONTENT_LENGTH,
  MAX_SNAPSHOT_EXCERPT_LENGTH,
  MODERATION_ITEM_MODES,
  MODERATION_MODES,
  normalizeSnapshot,
} from '#core/services/moderation/constants.js';
import { topics, posts, categories, tags, topicTags } from '#modules/forum/db/schema.js';
import { getPostHref } from '../utils/postHelpers.js';
import { bindPollsToTopic } from './pollService.js';
import { bindLotteriesToTopic } from './lotteryService.js';
import { bindAttachmentsToTopic } from './attachmentService.js';
import { insertRevisionInTx } from './revisionService.js';
import {
  applyApprovedPostCountersInTx,
  incrementTopicTagCountsInTx,
  publishApprovedPostEffects,
  publishApprovedTopicEffects,
  refundPendingReplyCredit,
} from './publishEffects.js';
import {
  batchGetPostLiveStatus,
  batchGetTopicLiveStatus,
  syncTopicModerationScope,
} from './forumMutationHelpers.js';

/**
 * 论坛内容审核适配器（话题 / 回复）
 *
 * 支持双轨生命周期：
 * - gate（新建 / 被拒重提）：审核通过时原子更新 approvalStatus + 公开计数，并补发通知/SSE/领域事件；
 *   驳回时支持可选联动「驳回并删除」，待审回复驳回/取消时自动退还预扣积分。
 * - stage（已过审话题/回复编辑或版本恢复）：待审期间线上保留已过审旧版可见；
 *   审核通过时在事务内写回新内容并记录 post_revisions；驳回时直接丢弃暂存修订。
 */

function parseCategoryIdFromScopeKey(scopeKey) {
  if (typeof scopeKey !== 'string' || !scopeKey.startsWith('category:')) return null;
  const id = Number(scopeKey.slice('category:'.length));
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * 话题适配器。
 */
export function createTopicAdapter(fastify) {
  const setStatus = async (dbx, targetId, status) => {
    await dbx.update(topics).set({ approvalStatus: status }).where(eq(topics.id, targetId));
    await dbx
      .update(posts)
      .set({ approvalStatus: status })
      .where(and(eq(posts.topicId, targetId), eq(posts.postNumber, 1)));
  };

  return {
    type: 'topic',
    label: '话题',
    kind: MODERATION_ITEM_MODES.GATE,
    badgeVariant: 'default',
    defaultMode: MODERATION_MODES.MANUAL,
    supportsCategoryScope: true,

    resolveScope(ctx) {
      return ctx?.categoryId ? `category:${ctx.categoryId}` : null;
    },

    async getPermissionContext(item) {
      const fromScope = parseCategoryIdFromScopeKey(item?.scopeKey);
      if (fromScope) return { categoryId: fromScope };
      const [row] = await db
        .select({ categoryId: topics.categoryId })
        .from(topics)
        .where(eq(topics.id, item.targetId))
        .limit(1);
      return row?.categoryId ? { categoryId: row.categoryId } : {};
    },

    getRejectActions(item) {
      // 仅 gate（未公开话题）支持驳回并删除；stage（已过审话题编辑暂存）驳回仅丢弃修订
      if (item?.mode !== MODERATION_ITEM_MODES.GATE) return [];
      return [
        {
          key: 'delete_target',
          label: '驳回并删除话题',
          description: '将该待审话题标记为已删除，作者将无法再次重提',
          permission: 'dashboard.topics',
          destructive: true,
        },
      ];
    },

    setStatus,

    async settle(tx, item, action, { targetAction = null } = {}) {
      // 1. 已过审话题的编辑/恢复暂存（stage 模式）
      if (item.mode === MODERATION_ITEM_MODES.STAGE) {
        if (action !== 'approve') return;

        const payload = item.payload || {};
        const [topic] = await tx
          .select()
          .from(topics)
          .where(eq(topics.id, item.targetId))
          .for('update');
        if (!topic || topic.isDeleted) {
          throw Object.assign(new Error('目标话题不存在或已被删除，无法应用修订'), { statusCode: 400 });
        }

        const [firstPost] = await tx
          .select()
          .from(posts)
          .where(and(eq(posts.topicId, topic.id), eq(posts.postNumber, 1)))
          .limit(1);

        const nextTitle = payload.title || topic.title;
        let nextContent = payload.content !== undefined ? payload.content : firstPost?.content;

        if (payload.content !== undefined && firstPost) {
          const afterPolls = await bindPollsToTopic(topic.id, payload.content, topic.userId, tx);
          const afterLotteries = await bindLotteriesToTopic(topic.id, afterPolls, topic.userId, tx);
          nextContent = await bindAttachmentsToTopic(topic.id, afterLotteries, topic.userId, tx);
        }

        if (firstPost) {
          await insertRevisionInTx(tx, {
            postId: firstPost.id,
            topicId: topic.id,
            editorId: payload.editorId || item.submittedBy || topic.userId,
            previousTitle: topic.title,
            newTitle: nextTitle,
            previousContent: firstPost.content,
            newContent: nextContent ?? firstPost.content,
            reason: payload.editReason || '编辑审核通过生效',
          });
        }

        const topicPatch = {};
        if (payload.title && payload.title !== topic.title) {
          topicPatch.title = payload.title;
          topicPatch.slug = generateSlug(payload.title, { suffix: topic.id, maxLength: 100 });
        }
        if (payload.categoryId !== undefined && Number(payload.categoryId) !== topic.categoryId) {
          const [nextCategory] = await tx
            .select({ id: categories.id })
            .from(categories)
            .where(eq(categories.id, Number(payload.categoryId)))
            .limit(1);
          if (nextCategory) {
            topicPatch.categoryId = nextCategory.id;
          }
        }
        if (Object.keys(topicPatch).length > 0) {
          await tx.update(topics).set(topicPatch).where(eq(topics.id, topic.id));
        }

        // 应用暂存的标签变更（原话题已过审，严格维护 tags.topicCount）
        if (Array.isArray(payload.tags)) {
          const currentTags = await tx
            .select({ tagId: topicTags.tagId })
            .from(topicTags)
            .where(eq(topicTags.topicId, topic.id));
          const currentTagIds = currentTags.map((t) => t.tagId);
          if (currentTagIds.length > 0) {
            await tx.delete(topicTags).where(eq(topicTags.topicId, topic.id));
            for (const tagId of currentTagIds) {
              await tx
                .update(tags)
                .set({ topicCount: sql`GREATEST(${tags.topicCount} - 1, 0)` })
                .where(eq(tags.id, tagId));
            }
          }

          const uniqueTagNames = [
            ...new Set(payload.tags.map((t) => String(t).trim()).filter(Boolean)),
          ];
          const canCreateTags = Boolean(payload.canCreateTags);
          const boundTagIds = new Set();
          for (const tagName of uniqueTagNames) {
            const tagSlug = generateSlug(tagName, { maxLength: 50 });
            let [tag] = await tx
              .select()
              .from(tags)
              .where(or(eq(tags.slug, tagSlug), eq(tags.name, tagName)))
              .limit(1);

            if (!tag) {
              if (!canCreateTags) continue;
              [tag] = await tx
                .insert(tags)
                .values({
                  name: tagName,
                  slug: tagSlug,
                  topicCount: 1,
                })
                .returning();
            } else if (!boundTagIds.has(tag.id)) {
              await tx
                .update(tags)
                .set({
                  ...(tag.slug !== tagSlug ? { slug: tagSlug } : {}),
                  topicCount: sql`${tags.topicCount} + 1`,
                })
                .where(eq(tags.id, tag.id));
            }

            if (!boundTagIds.has(tag.id)) {
              boundTagIds.add(tag.id);
              await tx
                .insert(topicTags)
                .values({ topicId: topic.id, tagId: tag.id })
                .onConflictDoNothing();
            }
          }
        }

        if (firstPost && payload.content !== undefined) {
          await tx
            .update(posts)
            .set({
              content: nextContent,
              rawContent: nextContent,
              editedAt: new Date(),
              editCount: sql`${posts.editCount} + 1`,
            })
            .where(eq(posts.id, firstPost.id));
        }
        return;
      }

      // 2. 新建或被拒重提（gate 模式）
      const [topic] = await tx
        .select({ id: topics.id, approvalStatus: topics.approvalStatus, isDeleted: topics.isDeleted })
        .from(topics)
        .where(eq(topics.id, item.targetId))
        .for('update');

      if (!topic || topic.isDeleted) {
        if (action === 'approve') {
          throw Object.assign(new Error('话题已被删除，无法批准发布'), { statusCode: 400 });
        }
        return;
      }

      if (action === 'approve') {
        const wasNotApproved = topic.approvalStatus !== 'approved';
        await setStatus(tx, item.targetId, 'approved');
        if (wasNotApproved) {
          await incrementTopicTagCountsInTx(tx, item.targetId);
        }
        return;
      }

      await setStatus(tx, item.targetId, 'rejected');
      if (targetAction === 'delete_target') {
        await tx
          .update(topics)
          .set({ isDeleted: true })
          .where(eq(topics.id, item.targetId));
        return { detail: '话题已逻辑删除' };
      }
    },

    async onApproved(item) {
      // stage 编辑若变更了分类，事务提交后同步该话题下属待审回复的 scopeKey
      if (item?.mode === MODERATION_ITEM_MODES.STAGE) {
        const nextCategoryId = item?.payload?.categoryId;
        if (nextCategoryId) {
          await syncTopicModerationScope(fastify, {
            topicId: item.targetId,
            categoryId: Number(nextCategoryId),
            includeTopic: false,
          });
        }
        return;
      }
      // 仅首次发布的 gate 话题触发 TOPIC_CREATED 与 @mention 补发
      if (item?.mode !== MODERATION_ITEM_MODES.GATE) return;
      await publishApprovedTopicEffects(fastify, item.targetId);
    },

    batchGetLiveStatus: batchGetTopicLiveStatus,

    describe(item) {
      const s = item.snapshot || {};
      if (s.diff || Array.isArray(s.meta)) {
        return normalizeSnapshot({
          ...s,
          href: s.href ?? `/topic/${item.targetId}`,
          hrefLabel: s.hrefLabel ?? '查看话题',
        });
      }
      // 兼容存量旧格式快照
      return normalizeSnapshot({
        title: s.title || `话题 #${item.targetId}`,
        excerpt: truncateText(s.preview || '', MAX_SNAPSHOT_EXCERPT_LENGTH) || null,
        content: truncateText(s.content || s.preview || '', MAX_SNAPSHOT_CONTENT_LENGTH) || null,
        href: `/topic/${item.targetId}`,
        hrefLabel: '查看话题',
        meta: [],
      });
    },
  };
}

/**
 * 回复适配器。
 */
export function createPostAdapter(fastify) {
  const setStatus = async (dbx, targetId, status) => {
    await dbx.update(posts).set({ approvalStatus: status }).where(eq(posts.id, targetId));
  };

  return {
    type: 'post',
    label: '回复',
    kind: MODERATION_ITEM_MODES.GATE,
    badgeVariant: 'secondary',
    defaultMode: MODERATION_MODES.MANUAL,
    supportsCategoryScope: true,

    resolveScope(ctx) {
      return ctx?.categoryId ? `category:${ctx.categoryId}` : null;
    },

    async getPermissionContext(item) {
      const fromScope = parseCategoryIdFromScopeKey(item?.scopeKey);
      if (fromScope) return { categoryId: fromScope };
      const [row] = await db
        .select({ categoryId: topics.categoryId })
        .from(posts)
        .innerJoin(topics, eq(posts.topicId, topics.id))
        .where(eq(posts.id, item.targetId))
        .limit(1);
      return row?.categoryId ? { categoryId: row.categoryId } : {};
    },

    getRejectActions(item) {
      if (item?.mode !== MODERATION_ITEM_MODES.GATE) return [];
      return [
        {
          key: 'delete_target',
          label: '驳回并删除回复',
          description: '将该待审回复标记为已删除，作者将无法再次重提',
          permission: 'dashboard.posts',
          destructive: true,
        },
      ];
    },

    setStatus,

    async settle(tx, item, action, { targetAction = null, reviewerId = null } = {}) {
      // 1. 已过审回复的编辑/恢复暂存（stage 模式）
      if (item.mode === MODERATION_ITEM_MODES.STAGE) {
        if (action !== 'approve') return;

        const payload = item.payload || {};
        const [post] = await tx
          .select()
          .from(posts)
          .where(eq(posts.id, item.targetId))
          .for('update');
        if (!post || post.isDeleted) {
          throw Object.assign(new Error('目标回复不存在或已被删除，无法应用修订'), { statusCode: 400 });
        }

        const nextContent = payload.content ?? post.content;

        await insertRevisionInTx(tx, {
          postId: post.id,
          topicId: post.topicId,
          editorId: payload.editorId || item.submittedBy || post.userId,
          previousContent: post.content,
          newContent: nextContent,
          reason: payload.editReason || '回复编辑审核通过生效',
        });

        await tx
          .update(posts)
          .set({
            content: nextContent,
            rawContent: nextContent,
            editedAt: new Date(),
            editCount: sql`${posts.editCount} + 1`,
          })
          .where(eq(posts.id, post.id));
        return;
      }

      // 2. 新建或被拒重提（gate 模式）
      const [post] = await tx
        .select()
        .from(posts)
        .where(eq(posts.id, item.targetId))
        .for('update');

      if (!post || post.isDeleted) {
        if (action === 'approve') {
          throw Object.assign(new Error('回复已被删除，无法批准发布'), { statusCode: 400 });
        }
        return;
      }

      if (action === 'approve') {
        const wasNotApproved = post.approvalStatus !== 'approved';
        await setStatus(tx, item.targetId, 'approved');
        if (wasNotApproved) {
          await applyApprovedPostCountersInTx(tx, post);
        }
        return;
      }

      await setStatus(tx, item.targetId, 'rejected');
      if (targetAction === 'delete_target') {
        await tx
          .update(posts)
          .set({
            isDeleted: true,
            deletedAt: new Date(),
            deletedBy: reviewerId,
          })
          .where(eq(posts.id, item.targetId));
        return { detail: '回复已逻辑删除' };
      }
    },

    async onApproved(item) {
      if (item?.mode !== MODERATION_ITEM_MODES.GATE) return;
      await publishApprovedPostEffects(fastify, item.targetId);
    },

    async onRejected(item) {
      if (item?.mode !== MODERATION_ITEM_MODES.GATE) return;
      await refundPendingReplyCredit(fastify, item, '回复审核未通过自动退还积分');
    },

    async onCancelled(item) {
      if (item?.mode !== MODERATION_ITEM_MODES.GATE) return;
      await refundPendingReplyCredit(fastify, item, '待审回复已取消自动退还积分');
    },

    batchGetLiveStatus: batchGetPostLiveStatus,

    describe(item) {
      const s = item.snapshot || {};
      if (s.diff || Array.isArray(s.meta)) {
        return normalizeSnapshot({
          ...s,
          href: s.href ?? (s.topicId ? getPostHref(s.topicId, s.postNumber) : null),
          hrefLabel: s.hrefLabel ?? '查看回复',
        });
      }
      // 兼容存量旧格式快照
      const meta = [];
      if (s.topicTitle) meta.push({ label: '所属话题', value: s.topicTitle });
      if (s.postNumber) meta.push({ label: '楼层', value: `#${s.postNumber}` });
      return normalizeSnapshot({
        title: s.topicTitle ? `回复：${s.topicTitle}` : `回复 #${item.targetId}`,
        excerpt: truncateText(s.preview || '', MAX_SNAPSHOT_EXCERPT_LENGTH) || null,
        content: truncateText(s.content || s.preview || '', MAX_SNAPSHOT_CONTENT_LENGTH) || null,
        href: s.topicId ? getPostHref(s.topicId, s.postNumber) : null,
        hrefLabel: '查看回复',
        meta,
      });
    },
  };
}
