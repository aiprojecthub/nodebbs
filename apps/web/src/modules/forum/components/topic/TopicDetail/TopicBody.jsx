import MarkdownRender from '@/components/common/MarkdownRender';

/**
 * 话题正文内容渲染
 * 原子组件，纯展示
 *
 * @param {Object} props
 * @param {string} props.content - Markdown 内容
 */
export default function TopicBody({ content }) {
  return (
    <article className="prose max-w-none markdown-body text-[0.9375rem] sm:text-base wrap-break-word">
      <MarkdownRender content={content} />
    </article>
  );
}
