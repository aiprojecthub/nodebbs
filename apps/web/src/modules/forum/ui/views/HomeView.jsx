import { TopicList } from '@/modules/forum/components/topic/TopicList';
import { TopicSortTabs } from '@/modules/forum/components/topic/TopicSortTabs';
import { AdSlot } from '@/extensions/ads/components';
import TopicFeed from '../components/TopicFeed';

/**
 * 首页视图（右侧栏由 app/(main)/(sidebar)/layout.js 常驻承载）
 */
export default function HomeView({ title, description, sort, data, page, totalPages, limit }) {
  return (
    <div>
        {/* 顶部过滤条 */}
        <div className="flex flex-col sm:flex-row sm:justify-between sm:items-end gap-3 mb-5">
          <div>
            <h1 className="text-2xl font-bold text-foreground tracking-tight">{title}</h1>
            {description && (
              <p className="text-sm text-muted-foreground mt-1">{description}</p>
            )}
          </div>
          <TopicSortTabs defaultValue={sort} className="w-auto self-start sm:self-auto" />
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
            4: <AdSlot key='ad-topic-inline' slotCode='topic_list_inline' className='rounded-lg' />
          }}
        />
      </div>
  );
}
