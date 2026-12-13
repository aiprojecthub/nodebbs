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
