'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Mail } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { FormDialog } from '@/components/common/FormDialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import UserAvatar from '@/components/user/UserAvatar';
import { conversationApi, blockedUsersApi } from '@/lib/api';
import { isExtensionEnabled } from '@/extensions';
import { useAuth } from '@/contexts/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import { useConversations } from '@/extensions/conversations/contexts/ConversationsContext';

const MAX_MESSAGE_LENGTH = 2000;

export default function SendMessageButton({
  recipientId,
  recipientName,
  recipientUsername,
  recipientAvatar,
  recipientAvatarFrame = null,
  recipientMessagePermission = 'everyone',
  variant = 'outline',
  className = 'w-full',
  externalBlockStatus = null,
}) {
  const router = useRouter();
  const { isAuthenticated, user, openLoginDialog, isBanned } = useAuth();
  const { hasPermission } = usePermission();
  const { enabled: conversationsEnabled } = useConversations();
  const hasBypass = hasPermission('conversation.bypass_privacy');
  const canInitiate = hasBypass || hasPermission('conversation.initiate');
  const [isOpen, setIsOpen] = useState(false);
  const [content, setContent] = useState('');
  const [sending, setSending] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);
  const [checkingBlock, setCheckingBlock] = useState(!externalBlockStatus);

  // 检查拉黑状态（仅当 social 扩展启用时调用，若父组件已传入合并结果则跳过重复请求）
  useEffect(() => {
    if (externalBlockStatus) {
      setIsBlocked(Boolean(externalBlockStatus.isBlocked));
      setCheckingBlock(!externalBlockStatus.checked);
      return;
    }
    if (!isExtensionEnabled('social')) {
      setCheckingBlock(false);
      return;
    }
    if (isAuthenticated && user && recipientId) {
      checkBlockStatus();
    } else {
      setCheckingBlock(false);
    }
  }, [isAuthenticated, user, recipientId, externalBlockStatus]);

  const checkBlockStatus = async () => {
    try {
      const result = await blockedUsersApi.check(recipientId);
      setIsBlocked(result.isBlocked || false);
    } catch (err) {
      console.error('检查拉黑状态失败:', err);
    } finally {
      setCheckingBlock(false);
    }
  };

  // 如果是自己，不显示按钮（不能给自己发消息）
  if (user && user.id === recipientId) {
    return null;
  }

  // 已登录用户若当前角色没有「发起新站内信」权限，隐藏陌生人主页发信按钮
  if (isAuthenticated && !canInitiate) {
    return null;
  }

  // 若无穿透权限，按全站开关、对方与自己的隐私设置及拉黑关系隐藏按钮
  if (!hasBypass) {
    if (conversationsEnabled === false) {
      return null;
    }

    if (
      recipientMessagePermission &&
      recipientMessagePermission !== 'everyone' &&
      recipientMessagePermission !== 'existing_only'
    ) {
      return null;
    }

    if (user && user.messagePermission === 'disabled') {
      return null;
    }

    if (!checkingBlock && isBlocked) {
      return null;
    }
  }

  const canSend = !sending && content.trim().length > 0;

  const handleSend = async () => {
    if (!content.trim()) {
      toast.error('请输入站内信内容');
      return;
    }

    setSending(true);

    try {
      const { conversation } = await conversationApi.openDirect(recipientId);
      if (!conversation?.id) {
        throw new Error('无法创建会话');
      }
      if (conversation.canSend === false) {
        throw new Error(conversation.disableReason || '当前无法向该用户发送站内信');
      }

      await conversationApi.sendMessage(conversation.id, {
        content: content.trim(),
      });

      toast.success('站内信发送成功', {
        action: {
          label: '查看对话',
          onClick: () => router.push(`/messages/${conversation.id}`),
        },
      });
      setIsOpen(false);
      setContent('');
    } catch (err) {
      console.error('发送站内信失败:', err);
      toast.error(err.message || '发送失败');
    } finally {
      setSending(false);
    }
  };

  const handleOpenChange = (open) => {
    if (!isAuthenticated && open) {
      openLoginDialog();
      return;
    }
    if (isBanned && open) {
      toast.error('账号已被封禁，无法发送站内信');
      return;
    }
    if (!open) {
      setContent('');
    }
    setIsOpen(open);
  };

  const handleKeyDown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (canSend) {
        handleSend();
      }
    }
  };

  const showSecondaryUsername =
    recipientUsername && recipientUsername !== recipientName;

  return (
    <>
      <Button
        className={className}
        variant={variant}
        onClick={() => handleOpenChange(true)}
        disabled={isBanned}
        title={isBanned ? '账号已被封禁，无法发送站内信' : undefined}
      >
        <Mail className="h-4 w-4" />
        发送站内信
      </Button>

      <FormDialog
        open={isOpen}
        onOpenChange={handleOpenChange}
        title={
          <span className="inline-flex items-center gap-2">
            <Mail className="h-4.5 w-4.5 text-muted-foreground shrink-0" />
            <span>发送站内信</span>
          </span>
        }
        description="对方将在站内信收件箱中收到此消息"
        submitText="发送"
        onSubmit={handleSend}
        loading={sending}
        disabled={!canSend}
        maxWidth="sm:max-w-125"
      >
        <div className="space-y-4">
          {/* 收件人上下文条 */}
          <div className="flex items-center gap-2.5 rounded-lg border border-border/70 bg-muted/40 px-3 py-2">
            <UserAvatar
              url={recipientAvatar}
              name={recipientName}
              size="xs"
              frameMetadata={recipientAvatarFrame}
            />
            <div className="min-w-0 flex-1 flex items-baseline gap-1.5">
              <span className="text-xs text-muted-foreground shrink-0">发送给</span>
              <span className="text-sm font-medium text-foreground truncate">
                {recipientName}
              </span>
              {showSecondaryUsername && (
                <span className="text-xs text-muted-foreground truncate">
                  @{recipientUsername}
                </span>
              )}
            </div>
          </div>

          {/* 消息内容 */}
          <div className="space-y-2">
            <Label htmlFor="message-content" className="text-sm font-medium">
              消息内容
            </Label>
            <Textarea
              id="message-content"
              placeholder={`写点什么给 ${recipientName}...`}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={sending}
              className="min-h-28 max-h-56 resize-none overflow-y-auto"
              maxLength={MAX_MESSAGE_LENGTH}
              autoFocus
            />
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>按 Ctrl/⌘ + Enter 快速发送</span>
              <span className="tabular-nums shrink-0">
                {content.length}/{MAX_MESSAGE_LENGTH}
              </span>
            </div>
          </div>
        </div>
      </FormDialog>
    </>
  );
}
