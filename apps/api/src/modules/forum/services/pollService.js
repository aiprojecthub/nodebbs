import db from '#core/db/index.js';
import { polls, pollOptions, pollVotes, topics } from '#modules/forum/db/schema.js';
import { users } from '#core/db/schema.js';
import { and, asc, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { extractPollIds, stripPollDirectives } from '../utils/extractPollIds.js';
import { checkTopicVisibility } from './visibilityService.js';

/**
 * 校验 poll 表单数据。createPoll 与 updateDraft 共用。
 * @param {object} data
 * @throws {Error & {statusCode: 400}}
 */
function validatePollData(data) {
  const { question, options, selectionType, maxChoices } = data;

  if (!question || !question.trim()) {
    throw Object.assign(new Error('问题不能为空'), { statusCode: 400 });
  }
  if (!Array.isArray(options) || options.length < 2 || options.length > 20) {
    throw Object.assign(new Error('选项数量应在 2-20 之间'), { statusCode: 400 });
  }
  if (!['single', 'multiple'].includes(selectionType)) {
    throw Object.assign(new Error('selectionType 必须为 single 或 multiple'), { statusCode: 400 });
  }
  if (selectionType === 'multiple' && maxChoices != null) {
    if (maxChoices < 1 || maxChoices > options.length) {
      throw Object.assign(new Error('maxChoices 必须在 1 到选项数之间'), { statusCode: 400 });
    }
  }
}

/**
 * 创建投票（不绑定 topic）
 *
 * @param {object} data - 投票数据
 * @param {string} data.question
 * @param {Array<string>} data.options - 至少 2、至多 20 项
 * @param {'single'|'multiple'} data.selectionType
 * @param {number|null} data.maxChoices - 仅 multiple 时有意义；null = 不限（最多等于选项数）
 * @param {boolean} data.isAnonymous
 * @param {Date|null} data.closedAt
 * @param {number} userId - 创建者
 * @returns {Promise<{id:number}>}
 */
export async function createPoll(data, userId) {
  validatePollData(data);
  const { question, options, selectionType, maxChoices, isAnonymous, closedAt } = data;

  return await db.transaction(async (tx) => {
    const [poll] = await tx
      .insert(polls)
      .values({
        topicId: null,
        userId,
        question: question.trim(),
        selectionType,
        maxChoices: selectionType === 'multiple' ? maxChoices ?? null : null,
        isAnonymous: !!isAnonymous,
        closedAt: closedAt ?? null,
      })
      .returning({ id: polls.id });

    const rows = options.map((text, idx) => ({
      pollId: poll.id,
      text: String(text).slice(0, 500),
      displayOrder: idx,
      voteCount: 0,
    }));
    await tx.insert(pollOptions).values(rows);

    return { id: poll.id };
  });
}

/**
 * 获取投票详情（含选项 + 当前用户已投选项 + 是否过期）
 *
 * @param {number} pollId
 * @param {object|number|null} userOrId - request.user 或 userId，未登录传 null
 * @param {object|null} [permission] - fastify.permission（提供时强制校验草稿归属与话题可见性）
 * @returns {Promise<object|null>} 不存在或无权查看返回 null
 */
export async function getPoll(pollId, userOrId, permission = null) {
  const user = userOrId && typeof userOrId === 'object' ? userOrId : (userOrId ? { id: userOrId } : null);
  const userId = user?.id ?? null;

  const [poll] = await db
    .select()
    .from(polls)
    .where(eq(polls.id, pollId))
    .limit(1);

  if (!poll) return null;

  if (poll.topicId == null) {
    // 草稿仅创建者或具备 dashboard.polls 权限者可见
    if (permission) {
      const isOwner = userId !== null && userId === poll.userId;
      const canManage = userId ? await permission.hasPermission(userId, 'dashboard.polls') : false;
      if (!isOwner && !canManage) return null;
    }
  } else if (permission) {
    const { visible } = await checkTopicVisibility({
      topicId: poll.topicId,
      user,
      permission,
    });
    if (!visible) return null;
  } else {
    // 兼容内部调用：至少校验话题未软删
    const [topic] = await db
      .select({ isDeleted: topics.isDeleted })
      .from(topics)
      .where(eq(topics.id, poll.topicId))
      .limit(1);
    if (!topic || topic.isDeleted) return null;
  }

  const options = await db
    .select({
      id: pollOptions.id,
      text: pollOptions.text,
      displayOrder: pollOptions.displayOrder,
      voteCount: pollOptions.voteCount,
    })
    .from(pollOptions)
    .where(eq(pollOptions.pollId, pollId))
    .orderBy(asc(pollOptions.displayOrder));

  let myVotedOptionIds = [];
  if (userId) {
    const myVotes = await db
      .select({ optionId: pollVotes.optionId })
      .from(pollVotes)
      .where(and(eq(pollVotes.pollId, pollId), eq(pollVotes.userId, userId)));
    myVotedOptionIds = myVotes.map((v) => v.optionId);
  }

  const isClosed = !!poll.closedAt && new Date(poll.closedAt).getTime() <= Date.now();

  return {
    id: poll.id,
    topicId: poll.topicId,
    question: poll.question,
    selectionType: poll.selectionType,
    maxChoices: poll.maxChoices,
    isAnonymous: poll.isAnonymous,
    closedAt: poll.closedAt,
    isClosed,
    totalVoters: poll.totalVoters,
    options,
    myVotedOptionIds,
    createdAt: poll.createdAt,
    userId: poll.userId,
  };
}

/**
 * 投票（事务 + 咨询锁防并发多次投票 + UNIQUE 兜底）
 *
 * @param {number} pollId
 * @param {object|number} userOrId - request.user 或 userId
 * @param {number[]} optionIds
 * @param {object|null} [permission] - fastify.permission
 * @returns {Promise<{success:true}>}
 * @throws {Error & {statusCode: number}} 400 / 403 / 404 / 409
 */
export async function castVote(pollId, userOrId, optionIds, permission = null) {
  const user = userOrId && typeof userOrId === 'object' ? userOrId : { id: userOrId };
  const userId = user.id;

  if (!Array.isArray(optionIds) || optionIds.length === 0) {
    throw Object.assign(new Error('请至少选择一项'), { statusCode: 400 });
  }
  const uniqueOptionIds = [...new Set(optionIds.map(Number))];
  if (uniqueOptionIds.some((id) => !Number.isInteger(id) || id <= 0)) {
    throw Object.assign(new Error('optionIds 必须为正整数'), { statusCode: 400 });
  }

  const [poll] = await db.select().from(polls).where(eq(polls.id, pollId)).limit(1);
  if (!poll) {
    throw Object.assign(new Error('投票不存在'), { statusCode: 404 });
  }
  if (poll.topicId == null) {
    throw Object.assign(new Error('草稿投票不能参与投票'), { statusCode: 400 });
  }

  if (permission) {
    const { visible, topic } = await checkTopicVisibility({
      topicId: poll.topicId,
      user,
      permission,
    });
    if (!visible) {
      throw Object.assign(new Error('投票不存在'), { statusCode: 404 });
    }
    if (topic.isClosed) {
      throw Object.assign(new Error('话题已关闭，无法投票'), { statusCode: 403 });
    }
    if (topic.approvalStatus !== 'approved') {
      throw Object.assign(new Error('话题正在审核中，暂时无法投票'), { statusCode: 403 });
    }
  }

  if (poll.closedAt && new Date(poll.closedAt).getTime() <= Date.now()) {
    throw Object.assign(new Error('投票已结束'), { statusCode: 400 });
  }

  if (poll.selectionType === 'single' && uniqueOptionIds.length !== 1) {
    throw Object.assign(new Error('单选投票只能选择一项'), { statusCode: 400 });
  }
  if (poll.selectionType === 'multiple' && poll.maxChoices != null && uniqueOptionIds.length > poll.maxChoices) {
    throw Object.assign(new Error(`最多可选 ${poll.maxChoices} 项`), { statusCode: 400 });
  }

  // 校验所有 optionId 都属于该 poll
  const validOptions = await db
    .select({ id: pollOptions.id })
    .from(pollOptions)
    .where(eq(pollOptions.pollId, pollId));
  const validIdSet = new Set(validOptions.map((o) => o.id));
  if (uniqueOptionIds.some((id) => !validIdSet.has(id))) {
    throw Object.assign(new Error('选项不属于该投票'), { statusCode: 400 });
  }

  try {
    await db.transaction(async (tx) => {
      // 对 (pollId, userId) 加事务级咨询锁，串行化同一用户在同投票下的并发提交，彻底堵死单选/多选分次刷票
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${pollId}::int, ${userId}::int)`);

      const existingVotes = await tx
        .select({ id: pollVotes.id })
        .from(pollVotes)
        .where(and(eq(pollVotes.pollId, pollId), eq(pollVotes.userId, userId)))
        .limit(1);

      if (existingVotes.length > 0) {
        throw Object.assign(new Error('您已投过票'), { statusCode: 409 });
      }

      const voteRows = uniqueOptionIds.map((optionId) => ({
        pollId,
        optionId,
        userId,
      }));
      await tx.insert(pollVotes).values(voteRows);

      // 增加每个选项的 voteCount
      for (const optionId of uniqueOptionIds) {
        await tx
          .update(pollOptions)
          .set({ voteCount: sql`${pollOptions.voteCount} + 1` })
          .where(eq(pollOptions.id, optionId));
      }

      // totalVoters +1（去重的人头数）
      await tx
        .update(polls)
        .set({ totalVoters: sql`${polls.totalVoters} + 1` })
        .where(eq(polls.id, pollId));
    });
    return { success: true };
  } catch (err) {
    if (err.statusCode) {
      throw err;
    }
    // PG UNIQUE violation (drizzle wraps the underlying error in err.cause)
    if (err.code === '23505' || err.cause?.code === '23505') {
      throw Object.assign(new Error('您已投过票'), { statusCode: 409 });
    }
    throw err;
  }
}

/**
 * 列出某选项的投票者（仅非匿名投票）
 *
 * @param {number} pollId
 * @param {number} optionId
 * @param {{page?: number, limit?: number}} pagination
 * @param {object|null} [user]
 * @param {object|null} [permission]
 * @returns {Promise<{voters: Array, total: number}>}
 * @throws {Error & {statusCode: number}} 403 / 404
 */
export async function listVoters(pollId, optionId, { page = 1, limit = 20 } = {}, user = null, permission = null) {
  const [poll] = await db
    .select({
      isAnonymous: polls.isAnonymous,
      topicId: polls.topicId,
      userId: polls.userId,
    })
    .from(polls)
    .where(eq(polls.id, pollId))
    .limit(1);

  if (!poll) {
    throw Object.assign(new Error('投票不存在'), { statusCode: 404 });
  }

  if (permission) {
    if (poll.topicId == null) {
      const isOwner = user && user.id === poll.userId;
      const canManage = user ? await permission.hasPermission(user.id, 'dashboard.polls') : false;
      if (!isOwner && !canManage) {
        throw Object.assign(new Error('投票不存在'), { statusCode: 404 });
      }
    } else {
      const { visible } = await checkTopicVisibility({
        topicId: poll.topicId,
        user,
        permission,
      });
      if (!visible) {
        throw Object.assign(new Error('投票不存在'), { statusCode: 404 });
      }
    }
  }

  if (poll.isAnonymous) {
    throw Object.assign(new Error('该投票为匿名，无法查看投票者'), { statusCode: 403 });
  }

  const offset = (Math.max(1, page) - 1) * limit;

  const rows = await db
    .select({
      userId: pollVotes.userId,
      username: users.username,
      name: users.name,
      avatar: users.avatar,
      votedAt: pollVotes.createdAt,
    })
    .from(pollVotes)
    .innerJoin(users, eq(users.id, pollVotes.userId))
    .where(and(eq(pollVotes.pollId, pollId), eq(pollVotes.optionId, optionId)))
    .orderBy(asc(pollVotes.createdAt))
    .limit(limit)
    .offset(offset);

  const [{ count }] = await db
    .select({ count: sql`count(*)::int` })
    .from(pollVotes)
    .where(and(eq(pollVotes.pollId, pollId), eq(pollVotes.optionId, optionId)));

  return { voters: rows, total: count };
}

/**
 * 把 markdown 正文里所有 ::poll{id="..."} 指令绑定到 topic。
 * 规则：
 *   - 只允许绑定 poll.userId === userId 的 poll
 *   - 若 poll.topicId 已是当前 topicId → 跳过（编辑话题幂等）
 *   - 若 poll.topicId 为 null → UPDATE 为当前 topicId
 *   - 若 poll.topicId 是别的 → 视为盗用，删除该指令并不绑定
 *   - 校验失败的指令从 content 里剥离
 *
 * @param {number} topicId
 * @param {string} content - 原始 markdown
 * @param {number} userId - 话题作者 ID
 * @returns {Promise<string>} 清洗后的 content
 */
export async function bindPollsToTopic(topicId, content, userId, dbx = db) {
  const ids = extractPollIds(content);
  if (ids.length === 0) return content;

  // 字符串 id（前端传过来的）转 number；非法 id 直接进 invalid
  const numericIds = ids
    .map((s) => Number(s))
    .filter((n) => Number.isInteger(n) && n > 0);

  if (numericIds.length === 0) {
    return stripPollDirectives(content, ids);
  }

  const rows = await dbx
    .select({
      id: polls.id,
      topicId: polls.topicId,
      userId: polls.userId,
    })
    .from(polls)
    .where(inArray(polls.id, numericIds));

  const rowsById = new Map(rows.map((r) => [r.id, r]));
  const invalidIds = [];
  const toBindIds = [];

  for (const idStr of ids) {
    const idNum = Number(idStr);
    const row = rowsById.get(idNum);
    if (!row) {
      invalidIds.push(idStr);
      continue;
    }
    if (row.userId !== userId) {
      invalidIds.push(idStr);
      continue;
    }
    if (row.topicId == null) {
      toBindIds.push(idNum);
    } else if (row.topicId !== topicId) {
      invalidIds.push(idStr);
    }
    // else: 已绑定到本 topic，幂等跳过
  }

  if (toBindIds.length > 0) {
    await dbx
      .update(polls)
      .set({ topicId })
      .where(inArray(polls.id, toBindIds));
  }

  return invalidIds.length > 0 ? stripPollDirectives(content, invalidIds) : content;
}

/**
 * 删除投票（CASCADE 自动清掉 options 与 votes）
 *
 * 业务规则：
 *  - 调用方传 isAdmin=true 时跳过 bound 校验（admin 走特权路径）
 *  - 否则若 poll 已绑话题（topicId 非空）→ 抛 400，要求先移除话题正文里的引用
 *
 * @param {number} pollId
 * @param {{isAdmin?: boolean}} options
 * @throws {Error & {statusCode}} 404 / 400
 */
export async function deletePoll(pollId, { isAdmin = false } = {}) {
  const [poll] = await db
    .select({ id: polls.id, topicId: polls.topicId })
    .from(polls)
    .where(eq(polls.id, pollId))
    .limit(1);

  if (!poll) {
    throw Object.assign(new Error('投票不存在'), { statusCode: 404 });
  }
  if (!isAdmin && poll.topicId !== null) {
    throw Object.assign(
      new Error('已发布的投票不允许删除，请先从话题正文中移除引用'),
      { statusCode: 400 }
    );
  }
  await db.delete(polls).where(eq(polls.id, pollId));
}

/**
 * 清理过期草稿：未绑定 topic 且创建超过 7 天的 poll
 * 由 plugins/cleanup.js 调度
 *
 * @returns {Promise<number>} 清理的记录数
 */
export async function cleanupExpiredDraftPolls() {
  const threshold = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const result = await db
    .delete(polls)
    .where(and(isNull(polls.topicId), lt(polls.createdAt, threshold)));
  return result.rowCount ?? 0;
}

/**
 * 列出当前用户的草稿（topicId IS NULL）
 *
 * @param {number} userId
 * @param {{page?: number, limit?: number}} pagination
 * @returns {Promise<{drafts: Array, total: number}>}
 */
export async function listDrafts(userId, { page = 1, limit = 20 } = {}) {
  const safeLimit = Math.min(Math.max(1, limit), 100);
  const offset = (Math.max(1, page) - 1) * safeLimit;

  const drafts = await db
    .select({
      id: polls.id,
      question: polls.question,
      selectionType: polls.selectionType,
      maxChoices: polls.maxChoices,
      isAnonymous: polls.isAnonymous,
      closedAt: polls.closedAt,
      createdAt: polls.createdAt,
      optionsCount: sql`(SELECT COUNT(*)::int FROM poll_options WHERE poll_options.poll_id = polls.id)`.as('options_count'),
    })
    .from(polls)
    .where(and(eq(polls.userId, userId), isNull(polls.topicId)))
    .orderBy(desc(polls.createdAt))
    .limit(safeLimit)
    .offset(offset);

  const [{ count }] = await db
    .select({ count: sql`count(*)::int` })
    .from(polls)
    .where(and(eq(polls.userId, userId), isNull(polls.topicId)));

  return { drafts, total: count };
}

/**
 * 列出某话题已绑的所有 polls（含完整 options/voteCount，不含 myVotedOptionIds）
 *
 * @param {number} topicId
 * @returns {Promise<{polls: Array}>}
 */
export async function listByTopic(topicId) {
  const rows = await db
    .select({ id: polls.id })
    .from(polls)
    .where(eq(polls.topicId, topicId))
    .orderBy(asc(polls.createdAt));

  // 复用 getPoll 拼装详情（不传 userId → myVotedOptionIds 为空）
  const detailed = await Promise.all(rows.map((r) => getPoll(r.id, null)));
  // getPoll 在 topic 软删时返回 null；此处 topic 应存在但并发删除时过滤
  return { polls: detailed.filter(Boolean) };
}

/**
 * 编辑草稿（仅 owner，仅未绑）。
 * 事务：DELETE 旧 options → INSERT 新 options → UPDATE polls 元数据。
 *
 * @param {number} pollId
 * @param {object} data - 与 createPoll 一致字段
 * @param {number} userId - 必须是 poll.userId
 * @returns {Promise<{success: true}>}
 * @throws {Error & {statusCode}} 400 / 403 / 404
 */
export async function updateDraft(pollId, data, userId) {
  validatePollData(data);

  return await db.transaction(async (tx) => {
    const [poll] = await tx
      .select({ id: polls.id, topicId: polls.topicId, userId: polls.userId })
      .from(polls)
      .where(eq(polls.id, pollId))
      .for('update')
      .limit(1);

    if (!poll) {
      throw Object.assign(new Error('投票不存在'), { statusCode: 404 });
    }
    if (poll.topicId !== null) {
      throw Object.assign(new Error('已发布的投票不允许修改'), { statusCode: 400 });
    }
    if (poll.userId !== userId) {
      throw Object.assign(new Error('没有权限修改此投票'), { statusCode: 403 });
    }

    const { question, options, selectionType, maxChoices, isAnonymous, closedAt } = data;

    await tx.delete(pollOptions).where(eq(pollOptions.pollId, pollId));
    await tx.insert(pollOptions).values(
      options.map((text, idx) => ({
        pollId,
        text: String(text).slice(0, 500),
        displayOrder: idx,
        voteCount: 0,
      }))
    );

    await tx
      .update(polls)
      .set({
        question: question.trim(),
        selectionType,
        maxChoices: selectionType === 'multiple' ? maxChoices ?? null : null,
        isAnonymous: !!isAnonymous,
        closedAt: closedAt ?? null,
      })
      .where(eq(polls.id, pollId));

    return { success: true };
  });
}
