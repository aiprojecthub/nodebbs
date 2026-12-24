'use client';

import Link from '@/components/common/Link';
import {
  ArrowLeft,
  Trash2,
  MoreVertical,
  Pin,
  PinOff,
  BellOff,
  Bell,
  Eraser,
  Flag,
  ShieldBan,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import UserAvatar from '@/components/user/UserAvatar';

/**
 * 聊天窗顶栏：对方信息展示与会话级操作菜单（置顶、免打扰、清空、举报、拉黑、删除）
 */
export function ChatHeader({
  detail,
  displayName,
  otherUser,
  socialEnabled,
  blockState,
  togglingBlock,
  onBack,
  onTogglePin,
  onToggleMute,
  onClearHistory,
  onReportConversation,
  onToggleBlockUser,
  onDeleteConversation,
}) {
  return (
    <header className="px-4 py-3 border-b border-border/60 bg-card/60 backdrop-blur-sm flex items-center justify-between gap-3 shrink-0">
      <div className="flex items-center gap-2.5 min-w-0">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onBack}
          aria-label="返回会话列表"
          className="md:hidden h-8 w-8 -ml-1.5 shrink-0"
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>

        <UserAvatar
          url={detail.avatar || otherUser?.avatar}
          name={displayName}
          size="sm"
        />

        <div className="min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            {otherUser?.username ? (
              <Link
                href={`/users/${otherUser.username}`}
                className="text-sm font-semibold text-foreground hover:text-primary transition-colors truncate"
              >
                {displayName}
              </Link>
            ) : (
              <span className="text-sm font-semibold text-foreground truncate">
                {displayName}
              </span>
            )}
            {detail.type === 'system' && (
              <Badge variant="secondary" className="text-[10px] h-4 px-1.5">
                系统
              </Badge>
            )}
            {detail.isMuted && (
              <BellOff className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            )}
          </div>
          {otherUser?.username && (
            <p className="text-xs text-muted-foreground truncate">
              @{otherUser.username}
            </p>
          )}
        </div>
      </div>

      {/* 右上角快捷操作菜单 */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="会话更多操作"
            className="h-8 w-8 text-muted-foreground hover:text-foreground shrink-0"
          >
            <MoreVertical className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem className="cursor-pointer" onClick={onTogglePin}>
            {detail.isPinned ? (
              <>
                <PinOff className="h-4 w-4" />
                取消置顶
              </>
            ) : (
              <>
                <Pin className="h-4 w-4" />
                置顶会话
              </>
            )}
          </DropdownMenuItem>
          <DropdownMenuItem className="cursor-pointer" onClick={onToggleMute}>
            {detail.isMuted ? (
              <>
                <Bell className="h-4 w-4" />
                取消免打扰
              </>
            ) : (
              <>
                <BellOff className="h-4 w-4" />
                开启免打扰
              </>
            )}
          </DropdownMenuItem>
          <DropdownMenuItem className="cursor-pointer" onClick={onClearHistory}>
            <Eraser className="h-4 w-4" />
            清空记录
          </DropdownMenuItem>

          {detail.type !== 'system' && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="cursor-pointer"
                onClick={onReportConversation}
              >
                <Flag className="h-4 w-4" />
                举报会话
              </DropdownMenuItem>

              {socialEnabled && otherUser?.id && (
                <DropdownMenuItem
                  className="cursor-pointer"
                  disabled={togglingBlock}
                  onClick={onToggleBlockUser}
                >
                  {blockState.blockedByMe ? (
                    <>
                      <ShieldCheck className="h-4 w-4" />
                      取消拉黑
                    </>
                  ) : (
                    <>
                      <ShieldBan className="h-4 w-4" />
                      拉黑该用户
                    </>
                  )}
                </DropdownMenuItem>
              )}
            </>
          )}

          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-destructive focus:text-destructive cursor-pointer"
            onClick={onDeleteConversation}
          >
            <Trash2 className="h-4 w-4" />
            删除会话
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}
