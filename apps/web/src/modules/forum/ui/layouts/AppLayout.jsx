import Header from '@/modules/forum/ui/globals/Header';
import Footer from '@/modules/forum/ui/globals/Footer';
import AppShellFrame from '@/modules/forum/ui/layouts/AppShellFrame';
import BannedBanner from '@/components/auth/BannedBanner';
import EmailVerificationBanner from '@/components/auth/EmailVerificationBanner';

export default function AppLayout({ children, apiInfo }) {
  return (
    <AppShellFrame
      header={<Header />}
      banners={
        <>
          <BannedBanner />
          <EmailVerificationBanner />
        </>
      }
      footer={<Footer version={apiInfo?.version} />}
    >
      {children}
    </AppShellFrame>
  );
}
