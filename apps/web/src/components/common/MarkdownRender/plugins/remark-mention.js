import { visit, SKIP } from 'unist-util-visit';

// 跳过这些节点子树，避免破坏代码块、行内代码、已有链接（含邮箱/URL 自动链接）及嵌套提及
const SKIP_NODE_TYPES = new Set([
  'code',
  'inlineCode',
  'link',
  'linkReference',
  'definition',
  'html',
  'mention',
]);

// @ 之前允许的前导边界字符（空白、括号、常见中英文标点与引号）
const PREFIX_CHAR_RE = /[\s(>\[（【,，。!！?？;；:：、"'“‘「『]/;

// 匹配行首或前导边界后的 @username（2~32 位，首尾为字母/数字/下划线）
// 兼容紧跟中文/引号（@alice你好、“@alice”），同时排除邮箱与 npm scoped 包名（@radix-ui/react-dialog）
const MENTION_REGEX =
  /(^|[\s(>\[（【,，。!！?？;；:：、"'“‘「『])@([a-zA-Z0-9_][a-zA-Z0-9_.-]{0,30}[a-zA-Z0-9_])(?![a-zA-Z0-9_/@]|[.-][a-zA-Z0-9_/@-])/g;

/**
 * 合并容器内相邻的 text 节点，避免前置插件（如 remarkRestoreDirectives）
 * 拆出的碎片节点把 email:foo@bar.com 切成两段从而误命中行首 ^
 */
function mergeAdjacentTextNodes(children) {
  if (!Array.isArray(children) || children.length < 2) return;
  let writeIdx = 0;
  for (let readIdx = 0; readIdx < children.length; readIdx++) {
    const current = children[readIdx];
    if (
      writeIdx > 0 &&
      current.type === 'text' &&
      children[writeIdx - 1].type === 'text'
    ) {
      children[writeIdx - 1] = {
        ...children[writeIdx - 1],
        value: `${children[writeIdx - 1].value}${current.value}`,
      };
    } else {
      children[writeIdx] = current;
      writeIdx += 1;
    }
  }
  children.length = writeIdx;
}

/**
 * 提取节点末尾的最后一个字符，用于判断紧贴非文本节点（如 **foo**@bar.com）时的前导边界
 */
function getTrailingChar(node) {
  if (!node) return '';
  if (node.type === 'break') return '\n';
  if (typeof node.value === 'string') {
    return node.value.slice(-1);
  }
  if (Array.isArray(node.children) && node.children.length > 0) {
    return getTrailingChar(node.children[node.children.length - 1]);
  }
  return '';
}

/**
 * 将 Markdown 普通文本中的 @username 转换为自定义 mention 节点
 */
export default function remarkMention() {
  return (tree) => {
    visit(tree, (node, index, parent) => {
      if (SKIP_NODE_TYPES.has(node.type)) {
        return SKIP;
      }

      if (Array.isArray(node.children) && node.children.length > 1) {
        mergeAdjacentTextNodes(node.children);
      }

      if (node.type !== 'text' || !parent || index == null || !node.value || !node.value.includes('@')) {
        return;
      }

      const text = node.value;
      MENTION_REGEX.lastIndex = 0;

      const nodes = [];
      let lastIndex = 0;
      let match;

      while ((match = MENTION_REGEX.exec(text)) !== null) {
        const prefix = match[1];
        const username = match[2];
        const mentionStart = match.index + prefix.length;
        const mentionEnd = mentionStart + 1 + username.length;

        // 若 @ 位于当前 text 节点开头且前面存在同级节点（如 **foo**@bar.com），需校验前一个节点的尾字符
        if (mentionStart === 0 && index > 0) {
          const prevChar = getTrailingChar(parent.children[index - 1]);
          if (prevChar && !PREFIX_CHAR_RE.test(prevChar)) {
            continue;
          }
        }

        if (mentionStart > lastIndex) {
          nodes.push({
            type: 'text',
            value: text.slice(lastIndex, mentionStart),
          });
        }

        nodes.push({
          type: 'mention',
          data: {
            hName: 'mention',
            hProperties: {
              'data-username': username,
            },
          },
          children: [{ type: 'text', value: `@${username}` }],
        });

        lastIndex = mentionEnd;
      }

      if (nodes.length === 0) {
        return;
      }

      if (lastIndex < text.length) {
        nodes.push({
          type: 'text',
          value: text.slice(lastIndex),
        });
      }

      parent.children.splice(index, 1, ...nodes);
      return index + nodes.length;
    });
  };
}
