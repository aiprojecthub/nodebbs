'use client';

import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { FormDialog } from '@/components/common/FormDialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Mail, Loader2 } from 'lucide-react';
import { conversationApi, blockedUsersApi } from '@/lib/api';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';

export default function SendMessageButton({
  recipientId,
  recipientName,
  recipientMessagePermission = 'everyone',
  variant = 'outline',
  className = 'w-full',
  externalBlockStatus = null,
}) {
  const { isAuthenticated, user, openLoginDialog, isBanned } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [content, setContent] = useState('');
  const [sending, setSending] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);
  const [checkingBlock, setCheckingBlock] = useState(!externalBlockStatus);

  // 检查拉黑状态（若父组件已传入合并结果则跳过重复请求）
  useEffect(() => {
    if (externalBlockStatus) {
      setIsBlocked(Boolean(externalBlockStatus.isBlocked));
      setCheckingBlock(!externalBlockStatus.checked);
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

  // 如果接收者禁用了站内信（历史存量 followers 同样保守视为禁用），不显示按钮
  if (recipientMessagePermission && recipientMessagePermission !== 'everyone') {
    return null;
  }

  // 如果当前用户禁用了站内信，不显示按钮
  if (user && user.messagePermission === 'disabled') {
    return null;
  }

  // 如果存在拉黑关系，不显示按钮
  if (!checkingBlock && isBlocked) {
    return null;
  }

  const handleSend = async () => {
    if (!content.trim()) {
      toast.error('请输入消息内容');
      return;
    }

    setSending(true);

    try {
      await conversationApi.send(recipientId, {
        content: content.trim()
      });

      toast.success('消息发送成功');
      setIsOpen(false);
      setContent('');
    } catch (err) {
      console.error('发送消息失败:', err);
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
    setIsOpen(open);
  };

  return (
    <>
      <Button
        className={className}
        variant={variant}
        onClick={() => handleOpenChange(true)}
        disabled={isBanned}
        title={isBanned ? '账号已被封禁，无法发送站内信' : undefined}
      >
        <Mail className='h-4 w-4' />
        发送消息
      </Button>

      <FormDialog
        open={isOpen}
        onOpenChange={handleOpenChange}
        title="发送站内信"
        description={`发送私信给 ${recipientName}`}
        submitText="发送"
        onSubmit={handleSend}
        loading={sending}
        disabled={sending || !content.trim()}
        maxWidth="sm:max-w-125"
      >
          <div className='space-y-4 py-4'>
            <div className='space-y-2'>
              <Label htmlFor='content'>内容 *</Label>
              <Textarea
                id='content'
                placeholder='请输入消息内容'
                value={content}
                onChange={(e) => setContent(e.target.value)}
                disabled={sending}
                className='resize-none min-h-24'
                autoFocus
              />
            </div>
          </div>
      </FormDialog>
    </>
  );
}
