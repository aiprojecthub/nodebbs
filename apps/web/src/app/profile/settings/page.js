'use client';

import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader } from '@/components/common/PageHeader';
import { User, Lock, Shield } from 'lucide-react';

import { ProfileTab } from './components/ProfileTab';
import { PrivacyTab } from './components/PrivacyTab';
import { SecurityTab } from './components/SecurityTab';

const ALLOWED_TABS = new Set(['profile', 'privacy', 'security']);

function SettingsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawTab = searchParams.get('tab');
  const activeTab = ALLOWED_TABS.has(rawTab) ? rawTab : 'profile';

  const handleTabChange = (nextTab) => {
    if (!ALLOWED_TABS.has(nextTab)) return;
    const params = new URLSearchParams(searchParams.toString());
    if (nextTab === 'profile') {
      params.delete('tab');
    } else {
      params.set('tab', nextTab);
    }
    const query = params.toString();
    router.replace(query ? `/profile/settings?${query}` : '/profile/settings', { scroll: false });
  };

  return (
    <div className="w-full">
      <PageHeader
        title="个人设置"
        description="管理你的账户信息和偏好设置"
      />

      <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full space-y-5">
        <TabsList className="inline-flex w-fit">
          <TabsTrigger value="profile" className="gap-1.5 px-3">
            <User className="h-4 w-4 hidden sm:inline" />
            个人资料
          </TabsTrigger>
          <TabsTrigger value="privacy" className="gap-1.5 px-3">
            <Shield className="h-4 w-4 hidden sm:inline" />
            隐私设置
          </TabsTrigger>
          <TabsTrigger value="security" className="gap-1.5 px-3">
            <Lock className="h-4 w-4 hidden sm:inline" />
            安全设置
          </TabsTrigger>
        </TabsList>

        <TabsContent value="profile">
          <ProfileTab onGoToSecurity={() => handleTabChange('security')} />
        </TabsContent>

        <TabsContent value="privacy">
          <PrivacyTab />
        </TabsContent>

        <TabsContent value="security">
          <SecurityTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={null}>
      <SettingsContent />
    </Suspense>
  );
}
