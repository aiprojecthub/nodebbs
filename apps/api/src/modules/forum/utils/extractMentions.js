/**
 * 从 Markdown 文本中提取 @username 提及列表。
 * 自动跳过围栏代码块、行内代码与邮箱地址，单次最多提取 10 个不重复用户名。
 *
 * @param {string|null|undefined} markdown
 * @param {number} [maxMentions=10]
 * @returns {string[]} 去重后的用户名数组
 */
export function extractMentions(markdown, maxMentions = 10) {
  if (!markdown) return [];

  // 1. 移除围栏代码块与行内代码，避免代码中的装饰器/注释误触通知
  const stripped = String(markdown)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/`[^`\n]+`/g, ' ');

  // 2. 匹配行首或空白/标点后的 @username（排除 foo@bar.com 邮箱）
  const mentionRe = /(?:^|[\s(>\[（【,，。!！?？;；:：])@([a-zA-Z0-9_.-]{2,32})\b/g;
  const result = [];
  const seen = new Set();

  let match;
  while ((match = mentionRe.exec(stripped)) !== null) {
    const username = match[1];
    const key = username.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(username);
      if (result.length >= maxMentions) break;
    }
  }

  return result;
}
