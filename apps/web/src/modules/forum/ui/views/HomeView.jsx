import { Rss, ArrowRight } from 'lucide-react';
import Link from '@/components/common/Link';
import { TopicList } from '@/modules/forum/components/topic/TopicList';
import { TopicSortTabs } from '@/modules/forum/components/topic/TopicSortTabs';
import { AdSlot } from '@/extensions/ads/components';
import TopicFeed from '@/modules/forum/ui/components/TopicFeed';
import ForumHeroBanner from '@/modules/forum/ui/components/ForumHeroBanner';
import HomeCategoriesShowcase from '@/modules/forum/ui/components/HomeCategoriesShowcase';

/**
 * 首页视图（右侧栏由 app/(main)/(sidebar)/layout.js 常驻承载）
 * - 紧凑单行过滤工具条（排序 Tabs + RSS 入口），抬升首屏首条话题位置
 * - 移动端/平板端（<lg）内联展示可横滑精选版块胶囊，无需唤起抽屉即可一键切换版块
 */
export default function HomeView({
  title,
  sort,
  data,
  featuredCategories = [],
  page,
  totalPages,
  limit,
}) {
  return (
    <div>
      <h1 className="sr-only">{title}</h1>

      {/* 可选首页欢迎横幅（由后台外观主题配置控制） */}
      <ForumHeroBanner />

      {/* 可选首页精选版块宫格速览（经典门户 / BBS 风格） */}
      <HomeCategoriesShowcase categories={featuredCategories} />

      {/* 移动端精选版块快捷胶囊（桌面端由左侧 NavSidebar 承载） */}
      {featuredCategories.length > 0 && (
        <nav
          aria-label="精选版块"
          data-nb="featured-categories-strip"
          className="lg:hidden flex items-center gap-2 overflow-x-auto pb-3 mb-2 -mx-1 px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          <Link
            href="/"
            aria-current="page"
            className="inline-flex items-center px-3 py-1.5 rounded-full text-xs font-semibold bg-primary text-primary-foreground shrink-0"
          >
            全部
          </Link>
          {featuredCategories.map((cat) => (
            <Link
              key={cat.id || cat.slug}
              href={`/categories/${cat.slug}`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-card border border-border text-foreground/80 hover:border-primary/40 hover:text-primary transition-colors shrink-0"
            >
              <span
                className="w-2 h-2 rounded-full shrink-0 bg-primary/60"
                style={cat.color ? { backgroundColor: cat.color } : undefined}
              />
              <span>{cat.name}</span>
            </Link>
          ))}
          <Link
            href="/categories"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs text-muted-foreground hover:text-foreground transition-colors shrink-0"
          >
            <span>更多版块</span>
            <ArrowRight className="w-3 h-3" />
          </Link>
        </nav>
      )}

      {/* 紧凑顶部工具条 */}
      <div className="flex items-center justify-between gap-3 mb-4">
        <TopicSortTabs defaultValue={sort} className="w-auto" />

        <div className="hidden sm:flex items-center text-xs text-muted-foreground shrink-0">
          <a
            href="/rss.xml"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="RSS 订阅"
            title="RSS 订阅最新公开话题"
            className="inline-flex items-center justify-center h-7 w-7 rounded-md hover:bg-muted hover:text-foreground transition-colors"
          >
            <Rss className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      <TopicList
        initialData={data.items}
        total={data.total}
        currentPage={page}
        totalPages={totalPages}
        limit={limit}
        showPagination={true}
        useUrlPagination={true}
        component={TopicFeed}
        itemInserts={{
          4: <AdSlot key="ad-topic-inline" slotCode="topic_list_inline" className="p-3" />,
        }}
      />
    </div>
  );
}
