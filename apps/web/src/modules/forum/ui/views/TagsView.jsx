import TagsGrid from '@/modules/forum/ui/components/TagsGrid';

/**
 * 标签列表页（右侧栏由 app/(main)/(sidebar)/layout.js 常驻承载）
 */
export default function TagsView({ tags = [] }) {
  return <TagsGrid tags={tags} />;
}
