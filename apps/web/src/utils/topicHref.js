const TOPIC_PATH_RE = /^\/topic\/([^/]+)(?:\/([1-9]\d*))?$/;

/**
 * 生成话题/楼层链接：1 楼主楼指向 /topic/:id，回复楼层指向 /topic/:id/:postNumber
 *
 * @param {number|string|null|undefined} topicId - 话题 ID
 * @param {number|null|undefined} [postNumber] - 楼层号
 * @returns {string|null}
 */
export function getPostHref(topicId, postNumber) {
  if (!topicId) return null;
  return postNumber > 1 ? `/topic/${topicId}/${postNumber}` : `/topic/${topicId}`;
}

/**
 * 解析话题路径（/topic/:id 或 /topic/:id/:postNumber）
 *
 * @param {string|null|undefined} pathname - 路由 pathname
 * @returns {{ topicId: string, postNumber: number | null } | null}
 */
export function parseTopicPath(pathname) {
  if (!pathname) return null;
  const match = TOPIC_PATH_RE.exec(pathname);
  if (!match) return null;
  return {
    topicId: match[1],
    postNumber: match[2] ? Number(match[2]) : null,
  };
}

/**
 * 判断路径是否为话题非首楼直达路由（/topic/:id/:postNumber，postNumber > 1）
 *
 * @param {string|null|undefined} pathname - 路由 pathname
 * @returns {boolean}
 */
export function isTopicFloorPath(pathname) {
  const parsed = parseTopicPath(pathname);
  return Boolean(parsed?.postNumber && parsed.postNumber > 1);
}

/**
 * 判断两个路径是否指向同一话题（如 /topic/259/4 与 /topic/259）
 *
 * @param {string|null|undefined} pathname - 当前路径
 * @param {string|null|undefined} prevPathname - 上一路径
 * @returns {boolean}
 */
export function isSameTopicPath(pathname, prevPathname) {
  const current = parseTopicPath(pathname);
  const prev = parseTopicPath(prevPathname);
  return Boolean(current && prev && current.topicId === prev.topicId);
}
