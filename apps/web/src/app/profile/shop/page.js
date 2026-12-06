import { ExtensionGate } from '@/extensions/ExtensionGate';
import UserShopPage from '@/extensions/shop/pages/user/UserShopPage';

export default function ProfileShopPage() {
  return (
    <ExtensionGate id="shop">
      <UserShopPage />
    </ExtensionGate>
  );
}
