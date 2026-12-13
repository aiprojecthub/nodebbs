'use client';

import { MessageSquare, Eye, Clock, ThumbsUp } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import Link from '@/components/common/Link';
import Time from '@/components/common/Time';
import { Loading } from '@/components/common/Loading';
import { Pager } from '@/components/common/Pagination';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useUserActivity } from '@/modules/forum/hooks/useUserActivity';
import { getPostHref } from '@/utils/topicHref';

/**
 * 用户活动 Tab 组件
 * 显示用户发布的话题和回复
 */
export default function UserActivityTabs({
  userId,
  username,
  userTopicCount,
  userPostCount,
  initialTab,
  initialTopics,
  initialPosts,
  topicsTotal,
  postsTotal,
  currentPage,
  limit,
}) {
  const {
    activeTab,
    topics,
    posts,
    isLoadingTopics,
    isLoadingPosts,
    topicsPageTotal,
    postsPageTotal,
    handleTabChange,
    handleTopicsPageChange,
    handlePostsPageChange,
  } = useUserActivity({
    userId,
    initialTab,
    initialTopics,
    initialPosts,
    topicsTotal,
    postsTotal,
    currentPage,
    limit,
  });

  const displayTopicsCount = topicsPageTotal || userTopicCount || 0;
  const displayPostsCount = postsPageTotal || userPostCount || 0;

  return (
    <Tabs value={activeTab} className='w-full' onValueChange={handleTabChange}>
      <TabsList>
        <TabsTrigger value='topics' className='gap-1.5 tabular-nums'>
          <span>发布的话题</span>
          {displayTopicsCount > 0 && (
            <span className='text-xs text-muted-foreground'>({displayTopicsCount})</span>
          )}
        </TabsTrigger>
        <TabsTrigger value='posts' className='gap-1.5 tabular-nums'>
          <span>参与的回复</span>
          {displayPostsCount > 0 && (
            <span className='text-xs text-muted-foreground'>({displayPostsCount})</span>
          )}
        </TabsTrigger>
      </TabsList>

      <TabsContent value='topics' className='mt-4'>
        <TopicsList
          username={username}
          topics={topics}
          isLoading={isLoadingTopics}
          total={topicsPageTotal}
          currentPage={currentPage}
          pageSize={limit}
          onPageChange={handleTopicsPageChange}
        />
      </TabsContent>

      <TabsContent value='posts' className='mt-4'>
        <PostsList
          username={username}
          posts={posts}
          isLoading={isLoadingPosts}
          total={postsPageTotal}
          currentPage={currentPage}
          pageSize={limit}
          onPageChange={handlePostsPageChange}
        />
      </TabsContent>
    </Tabs>
  );
}

// ===== 内部子组件 =====

function EmptyState({ type }) {
  const config = {
    topics: { title: '暂无发布的话题', description: '该用户还没有发布任何话题' },
    posts: { title: '暂无回复', description: '该用户还没有发布任何回复' },
  };
  const { title, description } = config[type] || config.topics;

  return (
    <div className='card-base p-12 text-center'>
      <MessageSquare className='h-12 w-12 text-muted-foreground mx-auto mb-4 opacity-50' />
      <h3 className='text-base font-semibold mb-2'>{title}</h3>
      <p className='text-sm text-muted-foreground'>{description}</p>
    </div>
  );
}

function TopicItem({ topic }) {
  return (
    <div className='card-base hover:border-muted-foreground/50 transition-colors'>
      <div className='p-4'>
        <div className='flex items-start gap-3'>
          <div className='shrink-0 mt-1'>
            {topic.isClosed ? (
              <div className='w-5 h-5 rounded-full bg-muted-foreground/10 flex items-center justify-center'>
                <div className='w-2 h-2 rounded-full bg-muted-foreground' />
              </div>
            ) : (
              <div className='w-5 h-5 rounded-full bg-chart-2/10 flex items-center justify-center'>
                <div className='w-2 h-2 rounded-full bg-chart-2' />
              </div>
            )}
          </div>
          <div className='flex-1 min-w-0'>
            <Link href={`/topic/${topic.id}`} className='text-base font-semibold hover:text-primary transition-colors line-clamp-2 block mb-2 wrap-break-word'>
              {topic.title}
            </Link>
            <div className='flex flex-wrap items-center gap-3 text-xs text-muted-foreground tabular-nums'>
              {(topic.categoryName || topic.category?.name) && (
                <Badge variant='secondary' className='text-xs'>
                  {topic.categoryName || topic.category?.name}
                </Badge>
              )}
              <span className='flex items-center gap-1'><Clock className='h-3 w-3' /><Time date={topic.createdAt} fromNow /></span>
              <span className='flex items-center gap-1'><MessageSquare className='h-3 w-3' />{(topic.postCount || 1) - 1}</span>
              <span className='flex items-center gap-1'><Eye className='h-3 w-3' />{topic.viewCount || 0}</span>
            </div>
            {topic.tags && topic.tags.length > 0 && (
              <div className='flex flex-wrap gap-1.5 mt-2'>
                {topic.tags.map((tag, idx) => {
                  const name = typeof tag === 'string' ? tag : tag.name;
                  const slug = typeof tag === 'string' ? tag : tag.slug;
                  return slug ? (
                    <Link key={slug || idx} href={`/tags/${slug}`}>
                      <Badge variant='outline' className='text-xs hover:bg-muted transition-colors'>
                        #{name}
                      </Badge>
                    </Link>
                  ) : (
                    <Badge key={idx} variant='outline' className='text-xs'>
                      #{name}
                    </Badge>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function stripMarkdownPreview(text) {
  if (!text) return '';
  return String(text)
    .replace(/:::protected\{[^}]*\}[\s\S]*?:::/g, '[受保护内容]')
    .replace(/::[a-zA-Z][\w-]*\{[^}]*\}/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '[图片]')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[#>*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function PostItem({ post }) {
  const previewText = stripMarkdownPreview(post.content);

  return (
    <Link
      href={getPostHref(post.topicId, post.postNumber)}
      className='block card-base hover:bg-muted/40 hover:border-border/80 transition-colors p-4'
    >
      {post.topicTitle && (
        <div className='mb-2 text-sm text-muted-foreground truncate'>
          <span className='font-medium'>回复于：</span>
          <span className='text-foreground/85'>{post.topicTitle}</span>
        </div>
      )}
      <p className='line-clamp-3 text-sm text-foreground/90 leading-relaxed mb-3 wrap-break-word'>
        {previewText || '（无文本内容）'}
      </p>
      <div className='flex flex-wrap items-center gap-3 text-xs text-muted-foreground tabular-nums'>
        <span className='flex items-center gap-1'><Clock className='h-3 w-3' /><Time date={post.createdAt} fromNow /></span>
        <span className='flex items-center gap-1'><ThumbsUp className='h-3 w-3' />{post.likeCount || 0} 赞</span>
      </div>
    </Link>
  );
}

function TopicsList({ username, topics, isLoading, total, currentPage, pageSize, onPageChange }) {
  if (isLoading) return <Loading text='加载中' className='card-base p-12' />;
  if (topics.length === 0) return <EmptyState type='topics' />;
  return (
    <div className='space-y-4'>
      <div className='space-y-2.5'>
        {topics.map((topic) => <TopicItem key={topic.id} topic={topic} />)}
      </div>
      {total > pageSize && (
        <Pager
          total={total}
          page={currentPage}
          pageSize={pageSize}
          onPageChange={onPageChange}
          getPageHref={username ? (p) => `/users/${username}?tab=topics&page=${p}` : undefined}
        />
      )}
    </div>
  );
}

function PostsList({ username, posts, isLoading, total, currentPage, pageSize, onPageChange }) {
  if (isLoading) return <Loading text='加载中' className='card-base p-12' />;
  if (posts.length === 0) return <EmptyState type='posts' />;
  return (
    <div className='space-y-4'>
      <div className='space-y-2.5'>
        {posts.map((post) => <PostItem key={post.id} post={post} />)}
      </div>
      {total > pageSize && (
        <Pager
          total={total}
          page={currentPage}
          pageSize={pageSize}
          onPageChange={onPageChange}
          getPageHref={username ? (p) => `/users/${username}?tab=posts&page=${p}` : undefined}
        />
      )}
    </div>
  );
}
