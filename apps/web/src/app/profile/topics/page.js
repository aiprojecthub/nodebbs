'use client';

import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Plus } from 'lucide-react';
import Link from '@/components/common/Link';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader } from '@/components/common/PageHeader';
import { CreatedTopics } from './components/CreatedTopics';
import { FavoriteTopics } from './components/FavoriteTopics';

function MyTopicsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const rawTab = searchParams.get('tab');
  const currentTab = rawTab === 'favorites' ? 'favorites' : 'created';

  const handleTabChange = (value) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value === 'created') {
      params.delete('tab');
    } else {
      params.set('tab', value);
    }
    const query = params.toString();
    router.push(query ? `/profile/topics?${query}` : '/profile/topics');
  };

  return (
    <div>
      <PageHeader
        title="我的话题"
        description="查看发布和收藏的话题"
        actions={
          <Link href="/create">
            <Button size="sm" className="gap-1.5">
              <Plus className="h-4 w-4" />
              发布新话题
            </Button>
          </Link>
        }
      />
      <Tabs value={currentTab} onValueChange={handleTabChange}>
        <TabsList className="mb-4">
          <TabsTrigger value="created">我的发布</TabsTrigger>
          <TabsTrigger value="favorites">我的收藏</TabsTrigger>
        </TabsList>

        <TabsContent value="created" className="mt-0">
          <CreatedTopics />
        </TabsContent>

        <TabsContent value="favorites" className="mt-0">
          <FavoriteTopics />
        </TabsContent>
      </Tabs>
    </div>
  );
}

export default function MyTopicsPage() {
  return (
    <Suspense fallback={null}>
      <MyTopicsContent />
    </Suspense>
  );
}
