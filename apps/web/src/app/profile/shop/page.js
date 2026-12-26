import { Suspense } from 'react';
import { ExtensionGate } from '@/extensions/ExtensionGate';
import UserShopPage from '@/extensions/shop/pages/user/UserShopPage';

export default function ProfileShopPage() {
  return (
    <ExtensionGate id="shop">
      <Suspense fallback={null}>
        <UserShopPage />
      </Suspense>
    </ExtensionGate>
  );
}
