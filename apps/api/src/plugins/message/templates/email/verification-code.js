import {
  MONO_FONT_STACK,
  escapeHtml,
  normalizeBrandName,
  renderEmailLayout,
} from './layout.js';

/**
 * 验证码邮件模板（通用）
 * 用于所有需要邮箱验证码的场景
 */
export default function verificationCodeTemplate({
  code,
  type,
  expiryMinutes,
  identifier,
  siteName = 'NodeBBS',
}) {
  const brand = normalizeBrandName(siteName);
  const actionLabel = String(type || '').trim() || '安全验证';
  const codeTitle = `${actionLabel.endsWith('验证') ? actionLabel.slice(0, -2) : actionLabel}验证码`;
  const safeCode = escapeHtml(code);
  const safeAction = escapeHtml(actionLabel);
  const safeExpiry = escapeHtml(expiryMinutes);
  const safeIdentifier = escapeHtml(identifier);

  const bodyHtml = `
    <p style="margin: 0 0 14px;">你好，</p>
    <p style="margin: 0 0 20px; color: #52525b;">
      你正在进行 <strong style="color: #09090b;">${safeAction}</strong> 操作，请使用以下验证码完成验证：
    </p>
    <div style="background-color: #fafafa; border: 1px solid #e4e4e7; border-radius: 10px; padding: 22px 16px; text-align: center;">
      <div style="font-family: ${MONO_FONT_STACK}; font-size: 32px; font-weight: 700; letter-spacing: 0.24em; padding-left: 0.24em; color: #09090b; line-height: 1.2;">
        ${safeCode}
      </div>
      <div style="margin: 10px 0 0; font-size: 12px; color: #71717a;">
        有效期 <strong style="color: #18181b;">${safeExpiry} 分钟</strong>
      </div>
    </div>
    <p style="margin: 20px 0 0; font-size: 13px; color: #71717a;">
      为了保障你的账号安全，请勿将此验证码泄露给任何人。
    </p>
  `.trim();

  const footerParts = ['如果这不是你的操作，请直接忽略本邮件。'];
  if (identifier) {
    footerParts.push(`此邮件发送至：${safeIdentifier}`);
  }

  const html = renderEmailLayout({
    title: codeTitle,
    preheader: `你的${codeTitle}是 ${code}，${expiryMinutes} 分钟内有效。`,
    brandName: brand,
    eyebrow: '安全验证',
    heading: codeTitle,
    bodyHtml,
    footerHtml: footerParts.join('<br>'),
  });

  const text = [
    codeTitle,
    '',
    '你好，',
    '',
    `你正在进行 ${actionLabel} 操作，请使用以下验证码完成验证：`,
    '',
    `验证码：${code}`,
    `有效期：${expiryMinutes} 分钟`,
    '',
    '为了保障你的账号安全，请勿将此验证码泄露给任何人。',
    '如果这不是你的操作，请直接忽略本邮件。',
    ...(identifier ? [`此邮件发送至：${identifier}`] : []),
  ].join('\n');

  return {
    subject: codeTitle,
    html,
    text,
  };
}
