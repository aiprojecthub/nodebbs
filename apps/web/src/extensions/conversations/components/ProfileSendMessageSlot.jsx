'use client';

import SendMessageButton from './SendMessageButton';

/**
 * 用户主页操作区插槽：发送站内信按钮
 */
export function ProfileSendMessageSlot({ targetUser, blockStatus }) {
  if (!targetUser?.id) return null;

  return (
    <SendMessageButton
      recipientId={targetUser.id}
      recipientName={targetUser.name || targetUser.username}
      recipientUsername={targetUser.username}
      recipientAvatar={targetUser.avatar}
      recipientAvatarFrame={targetUser.avatarFrame?.itemMetadata}
      recipientMessagePermission={targetUser.messagePermission}
      availability={targetUser.conversationAvailability}
      variant="outline"
      className=""
      externalBlockStatus={blockStatus}
    />
  );
}
