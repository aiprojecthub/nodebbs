import { ExtensionGate } from '@/extensions/ExtensionGate';
import EmojiManagementPage from '@/extensions/emojis/pages/admin/EmojiManagementPage';

export default function DashboardEmojisPage() {
  return (
    <ExtensionGate id="emojis">
      <EmojiManagementPage />
    </ExtensionGate>
  );
}
