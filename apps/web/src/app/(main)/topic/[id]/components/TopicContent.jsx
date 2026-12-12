'use client';

import { CheckCircle2, ArrowDownRight } from 'lucide-react';
import Link from '@/components/common/Link';
import UserAvatar from '@/components/user/UserAvatar';
import { UserRoleBadge } from '@/components/user/UserIdentityBadges';
import TopicAlerts from '@/modules/forum/components/topic/TopicDetail/TopicAlerts';
import TopicHeader from '@/modules/forum/components/topic/TopicDetail/TopicHeader';
import TopicMetaLine from '@/modules/forum/components/topic/TopicDetail/TopicMetaLine';
import TopicBody from '@/modules/forum/components/topic/TopicDetail/TopicBody';
import TopicTags from '@/modules/forum/components/topic/TopicDetail/TopicTags';
import FirstPostActions from '@/modules/forum/components/topic/TopicDetail/FirstPostActions';
import TopicActions from '@/app/(main)/topic/[id]/components/TopicActions';
import { useTopicContext } from '@/modules/forum/contexts/TopicContext';

/**
 * 话题内容组件（首帖展示）
 * 桌面端由右侧 TopicSidebar 承载作者卡片/操作/标签；
 * 移动端（<1024px）内联展示作者头像、标签与核心操作栏，避免藏在悬浮球内。
 */
export default function TopicContent() {
  const { topic } = useTopicContext();

  return (
    <>
      {/* 提示信息（无异常时不占高度） */}
      <TopicAlerts />

      {/* 话题标题 + 元信息 */}
      <div className="mb-5 space-y-3">
        <TopicHeader />
        <div className="flex items-center gap-2.5 flex-wrap">
          {/* <xl 屏内联作者头像与身份徽章 */}
          <Link href={`/users/${topic.username}`} className="xl:hidden shrink-0">
            <UserAvatar
              url={topic.userAvatar}
              name={topic.userName || topic.username}
              size="xs"
              frameMetadata={topic.userAvatarFrame?.itemMetadata}
            />
          </Link>
          <TopicMetaLine />
          {(topic.userDisplayRoles?.length || topic.userDisplayRole) && (
            <div className="xl:hidden">
              <UserRoleBadge
                user={{ displayRoles: topic.userDisplayRoles, displayRole: topic.userDisplayRole }}
                max={2}
                badgeClassName="px-1.5 h-5 text-xs font-normal rounded"
              />
            </div>
          )}
        </div>
      </div>

      {/* 话题内容 - 首帖 */}
      <div
        id={topic.firstPostId ? `post-${topic.firstPostId}` : undefined}
        className="card-base mb-5 scroll-mt-32"
        data-post-number="1"
      >
        <div className="px-4 sm:px-6 py-4 sm:py-5">
          <TopicBody content={topic.content} />

          {/* <xl 屏内联标签 */}
          {topic.tags?.length > 0 && (
            <div className="xl:hidden mt-4 pt-3 border-t border-border/40">
              <TopicTags variant="inline" />
            </div>
          )}

          <div className="pt-4 mt-4 border-t border-border/50">
            <FirstPostActions />
          </div>

          {/* <xl 屏内联主题操作条（关注/收藏/编辑/置顶/慢速模式/合并/关闭/删除/举报） */}
          <div className="xl:hidden pt-3 mt-3 border-t border-dashed border-border/60">
            <TopicActions />
          </div>
        </div>
      </div>

      {/* Q&A 最佳答案摘要卡片 */}
      {topic.acceptedPost && (
        <div className="mb-5 rounded-lg border border-emerald-500/35 bg-emerald-500/[0.04] px-4 sm:px-6 py-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>已采纳的最佳答案</span>
              <span className="text-xs font-normal text-muted-foreground">
                由 {topic.acceptedPost.userName || topic.acceptedPost.username} 回复于 #{topic.acceptedPost.postNumber} 楼
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                const targetHash = `#post-${topic.acceptedPost.id}`;
                if (window.location.hash === targetHash) {
                  window.dispatchEvent(new HashChangeEvent('hashchange'));
                } else {
                  window.location.hash = targetHash;
                }
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              定位到 #{topic.acceptedPost.postNumber} 楼
              <ArrowDownRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-sm text-foreground/90 line-clamp-3 leading-relaxed wrap-break-word">
            {String(topic.acceptedPost.content || '')
              .replace(/:::protected-hidden(?:\{[^}]*\})?[\s\S]*?:::/g, '[隐藏内容]')
              .replace(/:::(?:video|audio)(?:\[[^\]]*\])?(?:\{[^}]*\})?[\s\S]*?:::/g, '')
              .replace(/:{1,2}(?:poll|lottery|attachment|video|audio)(?:\[[^\]]*\])?(?:\{[^}]*\})?/g, '')
              .replace(/:::protected(?:\{[^}]*\})?|:::/g, '')
              .replace(/:(?:emoji|sticker)\[([^\]]+)\](?:\{[^}]*\})?/g, '[$1]')
              .replace(/!\[([^\]]*)\]\([^)]+\)/g, (_, alt) => (alt ? `[图片:${alt}]` : '[图片]'))
              .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
              .replace(/[#>*_`~]+/g, '')
              .replace(/\s+/g, ' ')
              .trim()}
          </p>
        </div>
      )}
    </>
  );
}
