'use client';

import { useState } from 'react';
import { useRegisterForm } from '@/hooks/auth/useRegisterForm';
import { useOAuthProviders } from '@/hooks/auth/useOAuthProviders';
import { RegisterForm } from '@/components/auth/LoginDialog/RegisterForm';
import { OAuthSection } from '@/components/auth/LoginDialog/OAuthSection';

export function RegisterSection({ initialInvitationCode = '', onSuccess }) {
  const registerForm = useRegisterForm({ initialInvitationCode, onSuccess });
  const canUseOAuthRegister =
    !registerForm.settingsLoading && registerForm.registrationMode === 'open';
  const { oauthProviders } = useOAuthProviders({ enabled: canUseOAuthRegister });
  const [oauthLoading, setOauthLoading] = useState(false);

  if (registerForm.registrationMode === 'closed') {
    return (
      <p className="text-center text-muted-foreground text-sm py-4">
        系统当前已关闭用户注册
      </p>
    );
  }

  return (
    <>
      <RegisterForm
        formData={registerForm.formData}
        error={registerForm.error}
        isLoading={registerForm.isLoading || oauthLoading}
        registrationMode={registerForm.registrationMode}
        requireUsername={registerForm.requireUsername}
        invitationCodeStatus={registerForm.invitationCodeStatus}
        onSubmit={registerForm.handleSubmit}
        onChange={registerForm.handleChange}
        onInvitationCodeBlur={() => registerForm.validateInvitationCode()}
        onCaptchaVerify={registerForm.setCaptchaToken}
      />
      {canUseOAuthRegister && (
        <OAuthSection
          providers={oauthProviders}
          isLogin={false}
          isLoading={registerForm.isLoading || oauthLoading}
          setIsLoading={setOauthLoading}
          setError={registerForm.setError}
        />
      )}
    </>
  );
}
