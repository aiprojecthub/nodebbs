/**
 * 搜索关键词高亮组件
 * 支持多词分词匹配（按空白拆分，长词优先），用 <mark> 高亮展示
 */
export function HighlightText({ text, keyword }) {
  if (!text || !keyword) return text || null;

  const tokens = Array.from(
    new Set(
      String(keyword)
        .trim()
        .split(/\s+/)
        .map((t) => t.trim())
        .filter(Boolean)
    )
  ).sort((a, b) => b.length - a.length);

  if (tokens.length === 0) return text;

  const escaped = tokens
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = String(text).split(regex);

  if (parts.length === 1) return text;

  const tokenSet = new Set(tokens.map((t) => t.toLowerCase()));

  return (
    <>
      {parts.map((part, i) =>
        tokenSet.has(part.toLowerCase()) ? (
          <mark
            key={i}
            className="bg-primary/20 text-inherit rounded-sm px-0.5"
          >
            {part}
          </mark>
        ) : (
          part
        )
      )}
    </>
  );
}
