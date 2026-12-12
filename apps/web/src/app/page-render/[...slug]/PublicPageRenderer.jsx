'use client';

import MarkdownRender from '@/components/common/MarkdownRender';

export default function PublicPageRenderer({ type, content }) {
  if (type === 'html') {
    return <div dangerouslySetInnerHTML={{ __html: content }} />;
  }

  return (
    <article className="prose max-w-none markdown-body wrap-break-word">
      <MarkdownRender content={content} />
    </article>
  );
}
