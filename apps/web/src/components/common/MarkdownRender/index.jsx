import React from 'react';
import Link from '@/components/common/Link';

import Markdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import remarkDirective from 'remark-directive';
import remarkMedia from './plugins/remark-media';
import remarkSticker from './plugins/remark-sticker';
import remarkPoll from './plugins/remark-poll';
import remarkLottery from './plugins/remark-lottery';
import remarkAttachment from './plugins/remark-attachment';
import remarkProtected from './plugins/remark-protected';
import remarkRestoreDirectives from './plugins/remark-restore-directives';
import remarkMention from '@/components/common/MarkdownRender/plugins/remark-mention';
import CodeBlock from './CodeBlock';
import PollWidget from './components/PollWidget';
import LotteryWidget from './components/LotteryWidget';
import AttachmentWidget from './components/AttachmentWidget';
import AudioPlayer from './components/AudioPlayer';
import VideoPlayer from './components/VideoPlayer';
import ContentImage from './components/ContentImage';
import { Emoji } from '@/components/common/Emoji';
import ProtectedContentBlock from './components/ProtectedContentBlock';
import ProtectedHiddenBlock from './components/ProtectedHiddenBlock';
import { ImagePreviewProvider } from '@/components/common/ImagePreview/ImagePreviewContext';
import remarkEmoji from './plugins/remark-emoji';

import { cn } from '@/lib/utils';

// 允许的额外协议
const ALLOWED_PROTOCOLS = ['magnet:', 'thunder:', 'ed2k:'];

// 自定义 URL 转换函数，允许更多协议
function customUrlTransform(url) {
  if (ALLOWED_PROTOCOLS.some(protocol => url.startsWith(protocol))) {
    return url;
  }
  return defaultUrlTransform(url);
}

// 插件列表（模块级常量，避免每次渲染重建导致 react-markdown 重新初始化插件管线）
const REMARK_PLUGINS = [
  [remarkGfm, { singleTilde: false }],
  remarkDirective,
  remarkMedia,
  remarkSticker,
  remarkPoll,
  remarkLottery,
  remarkAttachment,
  remarkEmoji,
  remarkProtected,
  remarkRestoreDirectives,
  remarkMention,
];

// 社区讨论场景默认开启单回车换行；置于管线末尾，确保 directive 还原与 @mention 合并先完成
const REMARK_PLUGINS_WITH_BREAKS = [
  ...REMARK_PLUGINS,
  remarkBreaks,
];

// 自定义组件映射（模块级常量，所有组件函数均为纯函数，不捕获外部变量）
const COMPONENTS = {
  a: ({ node, href, ...props }) => {
    const safeHref = href || '#';
    // magnet/thunder/ed2k/mailto 等非 http(s) 且非站内路径走原生 <a>，避免 NextLink 客户端路由处理
    const isSpecialProtocol =
      typeof safeHref === 'string' &&
      /^(?:magnet:|thunder:|ed2k:|mailto:)/i.test(safeHref);
    if (isSpecialProtocol) {
      return <a href={safeHref} {...props} />;
    }
    const isExternal = typeof safeHref === 'string' && /^https?:\/\//i.test(safeHref);
    return <Link href={safeHref} external={isExternal} {...props} />;
  },
  table: ({ node, children, ...props }) => (
    <div className="my-4 w-full overflow-x-auto rounded-lg border border-border">
      <table {...props}>{children}</table>
    </div>
  ),
  img: ({ node, src, alt, className, ...props }) => (
    <ContentImage src={src} alt={alt} className={className} {...props} />
  ),
  sticker: ({ node, src, alt, className, ...props }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt || ''}
      className={cn('not-prose inline-sticker', className)}
      {...props}
    />
  ),
  audio: ({ node, src, ...props }) => (
    <AudioPlayer src={src} {...props} />
  ),
  video: ({ node, src, title, ...props }) => (
    <VideoPlayer src={src} title={title} {...props} />
  ),
  code({ children, className, node, ...rest }) {
    // 仅处理行内代码，代码块由 pre 标签处理
    return (
      <code
        {...rest}
        className={cn(
          'not-prose font-mono text-[0.85em] font-medium bg-muted/80 text-foreground border border-border/60 px-1.5 py-0.5 rounded-sm wrap-break-word',
          className,
        )}
      >
        {children}
      </code>
    );
  },
  pre({ node, ...props }) {
    const codeNode = node.children && node.children[0];

    if (codeNode && codeNode.tagName === 'code') {
      const className = codeNode.properties?.className || [];
      const rawClass = Array.isArray(className) ? className.join(' ') : String(className || '');
      const match = /language-([a-zA-Z0-9_+#.-]+)/.exec(rawClass);
      const language = match ? match[1].toLowerCase() : 'text';
      const code = codeNode.children[0]?.value || '';

      return <CodeBlock language={language} code={code} />;
    }

    return (
      <pre
        {...props}
        className={cn(
          'not-prose my-4 overflow-x-auto rounded-lg border border-border bg-muted/60 p-4 font-mono text-sm leading-relaxed text-foreground',
          props.className,
        )}
      />
    );
  },
  // 投票组件
  poll({ node, ...props }) {
    const pollId = props['data-poll-id'];
    return <PollWidget pollId={pollId} />;
  },
  // 抽奖组件
  lottery({ node, ...props }) {
    const lotteryId = props['data-lottery-id'];
    return <LotteryWidget lotteryId={lotteryId} />;
  },
  // 附件组件
  attachment({ node, ...props }) {
    const attachmentId = props['data-attachment-id'];
    return <AttachmentWidget attachmentId={attachmentId} />;
  },
  // 表情组件
  emoji({ node, ...props }) {
    return <Emoji code={props.code} size={props.size} className={props.className} />;
  },
  // 受保护内容组件
  'protected-content': ({ node, children, ...props }) => (
    <ProtectedContentBlock type={props['data-type']}>{children}</ProtectedContentBlock>
  ),
  'protected-hidden': ({ node, ...props }) => (
    <ProtectedHiddenBlock type={props['data-type']} />
  ),
  // @mention 用户提及链接
  mention: ({ node, ...props }) => {
    const username = props['data-username'];
    if (!username) return null;
    return (
      <Link
        href={`/users/${encodeURIComponent(username)}`}
        prefetch={false}
        rel="nofollow"
        className="not-prose inline-block mx-0.5 font-medium text-primary bg-primary/10 hover:bg-primary/15 px-1.5 py-px rounded-sm no-underline transition-colors"
      >
        @{username}
      </Link>
    );
  },
};

function MarkdownRender({ content, breaks = true }) {
  return (
    <MarkdownErrorBoundary fallbackContent={content}>
      <ImagePreviewProvider>
        <Markdown
          urlTransform={customUrlTransform}
          remarkPlugins={breaks ? REMARK_PLUGINS_WITH_BREAKS : REMARK_PLUGINS}
          components={COMPONENTS}
        >
          {content}
        </Markdown>
      </ImagePreviewProvider>
    </MarkdownErrorBoundary>
  );
}

export default React.memo(MarkdownRender);

// 错误边界组件，处理 Markdown 解析失败的情况
class MarkdownErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, errorInfo) {
    console.error('MarkdownRender error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      // 回退：显示原始内容
      return (
        <div className="whitespace-pre-wrap break-words">
          {this.props.fallbackContent}
        </div>
      );
    }
    return this.props.children;
  }
}
