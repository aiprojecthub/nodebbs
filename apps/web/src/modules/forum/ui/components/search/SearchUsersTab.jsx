import Link from '@/components/common/Link';
import { User } from 'lucide-react';
import UserAvatar from '@/components/user/UserAvatar';
import { Pager } from '@/components/common/Pagination';
import { HighlightText } from '@/modules/forum/ui/components/search/HighlightText';

/**
 * 用户搜索结果 Tab 组件
 * 支持昵称、@用户名与个人简介的多词高亮
 */
export function SearchUsersTab({ loading, results, onLoadPage, searchQuery }) {
  const { items, total, page, limit } = results;

  if (loading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 animate-pulse" aria-busy="true">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="card-base p-4 flex items-center gap-3">
            <div className="h-12 w-12 rounded-full bg-muted shrink-0" />
            <div className="flex-1 space-y-2">
              <div className="h-4 w-32 rounded bg-muted" />
              <div className="h-3 w-24 rounded bg-muted" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (total === 0) {
    return (
      <div className="card-base text-center py-16 px-4">
        <User className="h-12 w-12 text-muted-foreground/40 mx-auto mb-3" />
        <div className="text-base font-semibold text-foreground mb-1">
          未找到相关用户
        </div>
        <p className="text-sm text-muted-foreground">
          尝试使用不同的关键词搜索
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="text-sm text-muted-foreground tabular-nums">
        搜索 <span className="font-medium text-foreground">{searchQuery}</span> 共 {total} 条结果
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {items.map((user) => (
          <Link
            key={user.id}
            href={`/users/${user.username}`}
            className="block card-base p-4 hover:bg-muted/40 hover:border-border/80 transition-colors"
          >
            <div className="flex items-center space-x-3">
              <UserAvatar
                url={user.avatar}
                name={user.name || user.username}
                size="lg"
                frameMetadata={user.avatarFrame?.itemMetadata}
              />
              <div className="flex-1 min-w-0">
                <div className="font-medium text-card-foreground truncate">
                  <HighlightText
                    text={user.name || user.username}
                    keyword={searchQuery}
                  />
                </div>
                <div className="text-xs text-muted-foreground truncate">
                  @<HighlightText text={user.username} keyword={searchQuery} />
                </div>
                {user.bio && (
                  <div className="text-xs text-muted-foreground line-clamp-1 mt-1">
                    <HighlightText text={user.bio} keyword={searchQuery} />
                  </div>
                )}
              </div>
            </div>
          </Link>
        ))}
      </div>

      {total > limit && (
        <Pager
          total={total}
          page={page}
          pageSize={limit}
          onPageChange={(p) => onLoadPage('users', p)}
        />
      )}
    </div>
  );
}
