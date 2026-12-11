import {
  buildSiteLink,
  escapeHtml,
  normalizeBrandName,
  renderEmailButton,
  renderEmailLayout,
  sanitizeHttpUrl,
} from './layout.js';

/**
 * 欢迎邮件模板（新用户注册成功）
 */
export default function welcomeTemplate({
  username,
  siteName = 'NodeBBS',
  siteUrl = '',
  actionUrl = '',
  actionLabel = '立即访问 →',
}) {
  const brand = normalizeBrandName(siteName);
  const displayName = String(username || '').trim() || '新成员';
  const safeUsername = escapeHtml(displayName);
  const ctaUrl = sanitizeHttpUrl(actionUrl) || buildSiteLink(siteUrl);

  const features = [
    '浏览和参与热门话题讨论',
    '发表你的想法和见解',
    '关注感兴趣的用户和话题',
    '收藏喜欢的内容',
    '自定义你的个人资料',
  ];

  const featureItemsHtml = features
    .map(
      (item, idx) =>
        `<li style="margin: ${idx === 0 ? '0' : '6px'} 0 0; color: #3f3f46; font-size: 13px; line-height: 1.65;">${escapeHtml(item)}</li>`
    )
    .join('');

  const bodyHtml = `
    <p style="margin: 0 0 14px;">你好，<strong style="color: #09090b;">${safeUsername}</strong></p>
    <p style="margin: 0 0 20px; color: #52525b;">
      感谢注册 ${escapeHtml(brand)}！你的账号已准备就绪，现在可以开始探索我们的社区了。
    </p>
    <div style="background-color: #fafafa; border: 1px solid #e4e4e7; border-radius: 10px; padding: 16px 18px;">
      <div style="font-size: 12px; font-weight: 600; color: #18181b; margin: 0 0 10px;">
        你可以做的事情：
      </div>
      <ul style="margin: 0; padding: 0 0 0 18px;">
        ${featureItemsHtml}
      </ul>
    </div>
    ${renderEmailButton(actionLabel, ctaUrl)}
    <p style="margin: 22px 0 0; font-size: 13px; color: #71717a;">
      如果你有任何问题或建议，欢迎随时与我们联系。祝你在这里度过愉快的时光！
    </p>
  `.trim();

  const html = renderEmailLayout({
    title: `欢迎加入 ${brand}`,
    preheader: `账号已就绪，欢迎开始探索 ${brand} 社区。`,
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
    `感谢注册 ${brand}！你的账号已准备就绪，现在可以开始探索我们的社区了。`,
    '',
    '你可以做的事情：',
    ...features.map((item) => `- ${item}`),
    ...(ctaUrl ? ['', `立即访问：${ctaUrl}`] : []),
    '',
    '如果你有任何问题或建议，欢迎随时与我们联系。祝你在这里度过愉快的时光！',
    '',
    '如果你没有注册此账号，请直接忽略本邮件。',
  ].join('\n');

  return {
    subject: `欢迎加入 ${brand}`,
    html,
    text,
  };
}
