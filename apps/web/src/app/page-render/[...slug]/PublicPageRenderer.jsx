'use client';

import MarkdownRender from '@/components/common/MarkdownRender';

export default function PublicPageRenderer({ type, content }) {
  if (type === 'html') {
    return <div dangerouslySetInnerHTML={{ __html: content }} />;
  }

  return (
    <article className="prose max-w-none markdown-body wrap-break-word">
      {/* 自定义页面按标准 GFM 文档规范渲染，与独立页面模式（app/[...slug]/route.js）保持一致 */}
      <MarkdownRender content={content} breaks={false} />
    </article>
  );
}
