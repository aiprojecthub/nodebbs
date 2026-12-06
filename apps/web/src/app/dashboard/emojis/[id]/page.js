import { ExtensionGate } from '@/extensions/ExtensionGate';
import EmojiGroupDetailPage from '@/extensions/emojis/pages/admin/EmojiGroupDetailPage';

export default function DashboardEmojiDetailPage() {
  return (
    <ExtensionGate id="emojis">
      <EmojiGroupDetailPage />
    </ExtensionGate>
  );
}
