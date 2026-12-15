import {
  buildSiteLink,
  escapeHtml,
  normalizeBrandName,
  renderEmailButton,
  renderEmailLayout,
  sanitizeHttpUrl,
} from './layout.js';

/**
 * 通用欢迎邮件模板（底座默认实现，业务模块可通过 registerTemplate('email', 'welcome', ...) 覆写）
 */
export default function welcomeTemplate({
  username,
  siteName = 'NodeBBS',
  siteUrl = '',
  actionUrl = '',
  actionLabel = '立即访问 →',
  highlights = [],
}) {
  const brand = normalizeBrandName(siteName);
  const displayName = String(username || '').trim() || '新成员';
  const safeUsername = escapeHtml(displayName);
  const ctaUrl = sanitizeHttpUrl(actionUrl) || buildSiteLink(siteUrl);

  const featureList =
    Array.isArray(highlights) && highlights.length > 0
      ? highlights.map((item) => String(item)).filter(Boolean)
      : [];

  const featureBlockHtml =
    featureList.length > 0
      ? `<div style="background-color: #fafafa; border: 1px solid #e4e4e7; border-radius: 10px; padding: 16px 18px;">
          <div style="font-size: 12px; font-weight: 600; color: #18181b; margin: 0 0 10px;">
            接下来你可以：
          </div>
          <ul style="margin: 0; padding: 0 0 0 18px;">
            ${featureList
              .map(
                (item, idx) =>
                  `<li style="margin: ${idx === 0 ? '0' : '6px'} 0 0; color: #3f3f46; font-size: 13px; line-height: 1.65;">${escapeHtml(item)}</li>`
              )
              .join('')}
          </ul>
        </div>`
      : '';

  const bodyHtml = `
    <p style="margin: 0 0 14px;">你好，<strong style="color: #09090b;">${safeUsername}</strong></p>
    <p style="margin: 0 0 20px; color: #52525b;">
      感谢注册 ${escapeHtml(brand)}！你的账号已准备就绪，现在即可开始使用。
    </p>
    ${featureBlockHtml}
    ${renderEmailButton(actionLabel, ctaUrl)}
    <p style="margin: 22px 0 0; font-size: 13px; color: #71717a;">
      如果你有任何问题或建议，欢迎随时联系我们。
    </p>
  `.trim();

  const html = renderEmailLayout({
    title: `欢迎加入 ${brand}`,
    preheader: `账号已就绪，欢迎开始使用 ${brand}。`,
    brandName: brand,
    eyebrow: '账号已就绪',
    heading: `欢迎加入 ${brand}`,
    bodyHtml,
    footerHtml: '如果你没有注册此账号，请直接忽略本邮件。',
  });

  const text = [
    `欢迎加入 ${brand}！`,
    '',
    `你好 ${displayName}，`,
    '',
    `感谢注册 ${brand}！你的账号已准备就绪，现在即可开始使用。`,
    ...(featureList.length > 0
      ? ['', '接下来你可以：', ...featureList.map((item) => `- ${item}`)]
      : []),
    ...(ctaUrl ? ['', `立即访问：${ctaUrl}`] : []),
    '',
    '如果你有任何问题或建议，欢迎随时联系我们。',
    '',
    '如果你没有注册此账号，请直接忽略本邮件。',
  ].join('\n');

  return {
    subject: `欢迎加入 ${brand}`,
    html,
    text,
  };
}
