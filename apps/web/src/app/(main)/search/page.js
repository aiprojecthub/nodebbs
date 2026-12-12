import { Suspense } from 'react';
import { SearchView } from '@/modules/forum/ui';
import { Loading } from '@/components/common/Loading';

export const metadata = {
  title: '搜索',
  description: '搜索社区话题、回复与用户',
  robots: {
    index: false,
    follow: true,
  },
};

/**
 * 搜索页面入口
 * 使用 Suspense 包裹客户端组件以支持 useSearchParams
 */
export default function SearchPage() {

  return (
    <Suspense fallback={<Loading text='加载中...' />}>
      <SearchView />
    </Suspense>
  );
}
