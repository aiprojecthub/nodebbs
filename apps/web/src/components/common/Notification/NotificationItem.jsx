'use client';

import { Check, CheckCheck, Trash2, Loader2 } from 'lucide-react';
import Link from '@/components/common/Link';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import UserAvatar from '@/components/user/UserAvatar';
import Time from '@/components/common/Time';
import { cn } from '@/lib/utils';
import {
  renderNotificationIcon,
  getNotificationTone,
} from '@/components/common/Notification/iconMap';

/**
 * 校验通知跳转 URL 协议白名单：仅放行单 '/' 站内相对路径与 http(s) 绝对链接
 * @param {unknown} raw
 * @returns {string|null}
 */
export function sanitizeNotificationUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  if (trimmed.startsWith('/')) {
    return trimmed.startsWith('//') ? null : trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * 解析通知标准化展示契约（兼容无 display 的兜底对象）
 */
export function resolveNotificationDisplay(notification) {
  const display = notification?.display;
  if (display && typeof display === 'object') {
    return display;
  }
  const hasActor = Boolean(
    notification?.triggeredByUserId &&
      (notification?.triggeredByName || notification?.triggeredByUsername)
  );
  return {
    category: notification?.category || 'system',
    icon: 'bell',
    tone: 'muted',
    actorMode: hasActor ? 'user' : 'system',
    actor: hasActor
      ? {
          name: notification.triggeredByName || notification.triggeredByUsername,
          avatar: notification.triggeredByAvatar || null,
          href: notification.triggeredByUsername
            ? `/users/${notification.triggeredByUsername}`
            : null,
        }
      : null,
    text: notification?.message || '发送了一条通知',
    targetTitle: null,
    actionUrl: notification?.actionUrl || null,
    actionLabel: null,
  };
}

/**
 * 共享头像块：用户触发展示用户头像，系统通知展示语义圆形图标徽标
 */
function NotificationAvatar({
  showUserActor,
  actorName,
  actorHref,
  avatarUrl,
  icon,
  tone,
  size = 'sm',
  linkActor = false,
}) {
  if (showUserActor) {
    const avatar = (
      <UserAvatar url={avatarUrl} name={actorName} size={size} />
    );
    if (linkActor && actorHref) {
      return (
        <Link href={actorHref} className="block rounded-full">
          {avatar}
        </Link>
      );
    }
    return avatar;
  }

  const toneStyle = getNotificationTone(tone);
  const sizeClass = size === 'md' ? 'h-10 w-10' : 'h-8 w-8';
  const iconSizeClass = size === 'md' ? 'h-4.5 w-4.5' : 'h-4 w-4';
  return (
    <div
      className={cn(
        'rounded-full flex items-center justify-center shrink-0',
        sizeClass,
        toneStyle.badgeBg
      )}
    >
      {renderNotificationIcon(icon, tone, iconSizeClass)}
    </div>
  );
}

/**
 * 共享通知标题行：图标 + 触发者昵称（user 模式）+ 标准化动作文案
 */
function NotificationSummaryLine({
  showUserActor,
  actorName,
  actorHref,
  display,
  linkActor = false,
  compact = false,
  unread = false,
}) {
  return (
    <div
      className={cn(
        'flex gap-1.5 flex-wrap text-sm',
        compact ? 'items-start mb-1' : 'items-center'
      )}
    >
      {showUserActor && (
        <span
          className={cn(
            'inline-flex items-center shrink-0',
            compact && 'mt-0.5'
          )}
        >
          {renderNotificationIcon(
            display.icon,
            display.tone,
            compact ? 'h-3.5 w-3.5' : 'h-4 w-4'
          )}
        </span>
      )}
      {showUserActor &&
        (linkActor && actorHref ? (
          <Link
            href={actorHref}
            className={cn(
              'text-foreground hover:text-primary transition-colors',
              unread ? 'font-semibold' : 'font-medium'
            )}
          >
            {actorName}
          </Link>
        ) : (
          <span className={cn('text-foreground', unread ? 'font-semibold' : 'font-medium')}>
            {actorName}
          </span>
        ))}
      <span
        className={cn(
          'break-words',
          unread ? 'text-foreground/90 font-medium' : 'text-muted-foreground'
        )}
      >
        {display.text}
      </span>
    </div>
  );
}

/**
 * 通用站内通知单条渲染组件（零业务硬编码，完全由服务端 display 契约驱动）
 *
 * - variant="compact"：顶栏 NotificationPopover 紧凑样式（采用 stretched link 保证外链、修饰键与按钮互不穿透）
 * - variant="card"：通知中心 /profile/notifications 卡片样式
 */
export default function NotificationItem({
  notification,
  variant = 'card',
  onMarkAsRead,
  onDelete,
  onNavigate,
  isReadLoading = false,
  isDeleteLoading = false,
}) {
  const display = resolveNotificationDisplay(notification);
  const resolvedActor = display.actor ?? null;

  const actorName = resolvedActor?.name || null;
  const actorAvatar = resolvedActor?.avatar || null;
  const actorHref = sanitizeNotificationUrl(resolvedActor?.href);
  const showUserActor = display.actorMode === 'user' && Boolean(actorName);
  const actionUrl = sanitizeNotificationUrl(display.actionUrl);

  const handleOpenLink = () => {
    if (!notification.isRead && onMarkAsRead) {
      onMarkAsRead(notification.id, { silentToast: true });
    }
    onNavigate?.(notification);
  };

  if (variant === 'compact') {
    const linkLabel =
      display.targetTitle || display.actionLabel || display.text || '查看通知详情';

    return (
      <div
        className={cn(
          'relative px-4 py-3 hover:bg-accent transition-colors',
          !notification.isRead && 'bg-accent/50'
        )}
      >
        <div className="flex items-start gap-3">
          {/* 未读指示器（固定占位，保证已读/未读头像纵向对齐） */}
          <div className="w-2 shrink-0 pt-2 flex justify-center">
            {!notification.isRead && (
              <div
                aria-label="未读"
                className="w-2 h-2 bg-primary rounded-full ring-2 ring-primary/20"
              />
            )}
          </div>

          <NotificationAvatar
            showUserActor={showUserActor}
            actorName={actorName}
            avatarUrl={actorAvatar}
            icon={display.icon}
            tone={display.tone}
            size="sm"
          />

          <div className="flex-1 min-w-0">
            {actionUrl ? (
              <Link
                href={actionUrl}
                onClick={handleOpenLink}
                aria-label={linkLabel}
                className="block rounded-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring after:absolute after:inset-0"
              >
                <NotificationSummaryLine
                  showUserActor={showUserActor}
                  actorName={actorName}
                  display={display}
                  compact
                />
                {display.targetTitle && (
                  <p className="text-xs text-primary/90 truncate mb-1">
                    {display.targetTitle}
                  </p>
                )}
              </Link>
            ) : (
              <>
                <NotificationSummaryLine
                  showUserActor={showUserActor}
                  actorName={actorName}
                  display={display}
                  compact
                />
                {display.targetTitle && (
                  <p className="text-xs text-primary/90 truncate mb-1">
                    {display.targetTitle}
                  </p>
                )}
              </>
            )}

            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">
                <Time date={notification.createdAt} fromNow />
              </span>
              {!notification.isRead && (
                <Badge
                  variant="secondary"
                  className="h-4 px-1.5 text-xs font-semibold text-primary"
                >
                  新
                </Badge>
              )}
            </div>
          </div>

          <div
            className="relative z-10 flex items-center gap-1 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            {!notification.isRead && onMarkAsRead && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                onClick={() => onMarkAsRead(notification.id)}
                disabled={isReadLoading || isDeleteLoading}
                aria-label="标记为已读"
                title="标记为已读"
              >
                {isReadLoading ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Check className="h-3 w-3" />
                )}
              </Button>
            )}
            {onDelete && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6 hover:text-destructive"
                onClick={() => onDelete(notification.id)}
                disabled={isDeleteLoading || isReadLoading}
                aria-label="删除通知"
                title="删除"
              >
                {isDeleteLoading ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Trash2 className="h-3 w-3" />
                )}
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // variant === 'card'（通知中心页：统一中性卡片，仅靠小圆点与字体层级区分未读态）
  const linkLabel = display.targetTitle || display.actionLabel || '查看详情';
  const isUnread = !notification.isRead;

  return (
    <div className="card-base group p-3.5 sm:p-4 hover:border-border/80 transition-colors">
      <div className="flex items-start gap-3">
        <div className="relative shrink-0 mt-0.5">
          <NotificationAvatar
            showUserActor={showUserActor}
            actorName={actorName}
            actorHref={actorHref}
            avatarUrl={actorAvatar}
            icon={display.icon}
            tone={display.tone}
            size="md"
            linkActor
          />
          {isUnread && (
            <span
              aria-label="未读"
              className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 bg-primary rounded-full ring-2 ring-card"
            />
          )}
        </div>

        <div className="flex-1 min-w-0 space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1 pt-0.5">
              <NotificationSummaryLine
                showUserActor={showUserActor}
                actorName={actorName}
                actorHref={actorHref}
                display={display}
                linkActor
                unread={isUnread}
              />
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <span className="text-xs text-muted-foreground whitespace-nowrap tabular-nums mr-1">
                <Time date={notification.createdAt} fromNow />
              </span>
              {isUnread && onMarkAsRead && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => onMarkAsRead(notification.id)}
                  disabled={isReadLoading || isDeleteLoading}
                  aria-label="标记为已读"
                  title="标记为已读"
                  className="h-7 w-7 text-muted-foreground hover:text-primary hover:bg-primary/10"
                >
                  {isReadLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCheck className="h-3.5 w-3.5" />
                  )}
                </Button>
              )}
              {onDelete && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => onDelete(notification.id)}
                  disabled={isDeleteLoading || isReadLoading}
                  aria-label="删除通知"
                  title="删除"
                  className="h-7 w-7 text-muted-foreground/75 hover:text-destructive hover:bg-destructive/10"
                >
                  {isDeleteLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                </Button>
              )}
            </div>
          </div>

          {actionUrl ? (
            <Link
              href={actionUrl}
              onClick={handleOpenLink}
              className={cn(
                'text-sm hover:text-primary hover:underline block line-clamp-2 break-words leading-snug transition-colors',
                isUnread ? 'font-medium text-primary' : 'text-muted-foreground'
              )}
            >
              {linkLabel}
            </Link>
          ) : display.targetTitle ? (
            <p
              className={cn(
                'text-sm line-clamp-2 break-words leading-snug',
                isUnread ? 'font-medium text-foreground/85' : 'text-muted-foreground'
              )}
            >
              {display.targetTitle}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
