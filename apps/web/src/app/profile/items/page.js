import { ExtensionGate } from '@/extensions/ExtensionGate';
import UserItemsPage from '@/extensions/shop/pages/user/UserItemsPage';

export default function ProfileItemsPage() {
  return (
    <ExtensionGate id="shop">
      <UserItemsPage />
    </ExtensionGate>
  );
}
