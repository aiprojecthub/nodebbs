'use client';

import { Fragment } from 'react';
import { Emoji } from '@/components/common/Emoji';
import { isExtensionEnabled } from '@/extensions';

// 匹配 :emoji[group/code] 或安全 http(s):// 链接（纯 React 渲染，无任何 dangerouslySetInnerHTML）
const TOKEN_REGEX = /(:emoji\[([a-zA-Z0-9_/-]+)\])|(https?:\/\/[^\s<>"'`]+)/g;
const TRAILING_PUNCT_REGEX = /[.,!?;:)\]}，。！？；：）】》]+$/;

/**
 * 将消息文本转换为会话列表单行摘要（将表情短码转为可读占位符）
 * @param {string} content
 * @returns {string}
 */
export function formatMessagePreview(content) {
  if (!content) return '';
  return String(content)
    .replace(/:emoji\[[a-zA-Z0-9_/-]+\]/g, '[表情]')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 安全渲染站内信正文：
 * - 保留换行
 * - 自动识别 http(s) 安全外链（过滤尾随标点）
 * - emojis 扩展启用时内联渲染自定义表情包
 */
export function MessageContent({ content, isSentByMe = false }) {
  const emojisEnabled = isExtensionEnabled('emojis');
  if (!content) return null;

  const nodes = [];
  let lastIndex = 0;
  let match;
  let keyIdx = 0;

  TOKEN_REGEX.lastIndex = 0;
  while ((match = TOKEN_REGEX.exec(content)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(
        <Fragment key={`t-${keyIdx++}`}>
          {content.slice(lastIndex, match.index)}
        </Fragment>
      );
    }

    const [, emojiFull, emojiCode, rawUrl] = match;

    if (emojiFull && emojiCode) {
      if (emojisEnabled) {
        nodes.push(
          <Emoji
            key={`e-${keyIdx++}`}
            code={emojiCode}
            size={22}
            className="mx-0.5 align-text-bottom"
          />
        );
      } else {
        nodes.push(<Fragment key={`et-${keyIdx++}`}>{emojiFull}</Fragment>);
      }
    } else if (rawUrl) {
      const trailingMatch = rawUrl.match(TRAILING_PUNCT_REGEX);
      const cleanUrl = trailingMatch
        ? rawUrl.slice(0, rawUrl.length - trailingMatch[0].length)
        : rawUrl;
      const trailingText = trailingMatch ? trailingMatch[0] : '';

      nodes.push(
        <a
          key={`u-${keyIdx++}`}
          href={cleanUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={
            isSentByMe
              ? 'underline underline-offset-2 decoration-primary-foreground/60 hover:decoration-primary-foreground break-all'
              : 'text-primary underline underline-offset-2 hover:opacity-80 break-all'
          }
        >
          {cleanUrl}
        </a>
      );
      if (trailingText) {
        nodes.push(<Fragment key={`p-${keyIdx++}`}>{trailingText}</Fragment>);
      }
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < content.length) {
    nodes.push(<Fragment key={`t-${keyIdx++}`}>{content.slice(lastIndex)}</Fragment>);
  }

  return (
    <p className="leading-relaxed whitespace-pre-wrap break-words">{nodes}</p>
  );
}
