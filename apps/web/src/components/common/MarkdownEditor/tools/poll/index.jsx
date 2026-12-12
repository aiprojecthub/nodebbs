'use client';

import { useRef } from 'react';
import { BarChart3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useControllableOpen } from '@/components/common/MarkdownEditor/hooks/useControllableOpen';
import PollDialog from '@/modules/forum/components/topic/PollDialog';
import { usePermission } from '@/hooks/usePermission';

export const POLL_TOOL_PERMISSION = 'topic.poll.create';

export function PollTool({ editor, disabled, config, open: controlledOpen, onOpenChange: controlledOnOpenChange }) {
  const { hasPermission } = usePermission();
  const { open, setOpen, isControlled } = useControllableOpen(controlledOpen, controlledOnOpenChange);
  const pendingIdRef = useRef(null);

  // 无创建投票权限时不显示按钮
  if (!hasPermission(POLL_TOOL_PERMISSION)) {
    return null;
  }

  // PollDialog 是先回调 onCreated、后关闭弹窗，此刻焦点仍被 Dialog trap，
  // 直接插入会让 execCommand 落空并清空撤销历史，故只暂存 id
  const handleCreated = (pollId) => {
    pendingIdRef.current = pollId;
  };

  // 焦点锁解除后再插入，并阻止焦点回到触发按钮，让光标落回编辑器
  const handleCloseAutoFocus = (e) => {
    const pollId = pendingIdRef.current;
    if (pollId == null) return;
    pendingIdRef.current = null;
    e.preventDefault();
    editor.insertBlock(`::poll{id="${pollId}"}\n`);
  };

  return (
    <>
      {!isControlled && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          onClick={() => setOpen(true)}
          disabled={disabled}
          title="插入投票"
        >
          <BarChart3 className="h-4 w-4" />
        </Button>
      )}
      <PollDialog
        open={open}
        onOpenChange={setOpen}
        onCreated={handleCreated}
        onCloseAutoFocus={handleCloseAutoFocus}
        topicId={config?.topicId}
      />
    </>
  );
}
