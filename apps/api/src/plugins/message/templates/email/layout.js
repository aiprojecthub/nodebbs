/**
 * 现代邮件模板公共布局与安全转义工具
 *
 * 采用纯 div 单栏流式布局 + 内联样式（不依赖 <table>、flex/grid 或外部 CSS），
 * 在 Apple Mail、Gmail、QQ/163 邮箱及新版 Outlook 中呈现一致克制的现代卡片观感。
 */

const FONT_STACK =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif";

export const MONO_FONT_STACK =
  "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace";

// 收件箱摘要填充串，防止短 preheader 后紧跟的正文内容串入列表预览
const PREHEADER_PADDING = '&zwnj;&nbsp;'.repeat(60);

/**
 * 规范化品牌/站点名称，空值或纯空白时回退默认值
 */
export function normalizeBrandName(siteName, fallback = 'NodeBBS') {
  const trimmed = String(siteName ?? '').trim();
  return trimmed || fallback;
}

/**
 * 转义 HTML 特殊字符，防止动态字段注入破坏邮件排版
 */
export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 仅放行 http / https 绝对地址，保留目标路径原始语义（不篡改尾斜杠或查询参数）
 */
export function sanitizeHttpUrl(rawUrl) {
  const value = String(rawUrl || '').trim();
  if (!value) return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

/**
 * 基于站点根地址安全拼接站内链接，忽略站点配置中可能误填的 query/hash
 */
export function buildSiteLink(siteUrl, targetPath = '') {
  const safeBase = sanitizeHttpUrl(siteUrl);
  if (!safeBase) return '';

  const parsed = new URL(safeBase);
  const cleanBasePath = parsed.pathname.replace(/\/+$/, '');
  const cleanTarget = String(targetPath || '').trim().replace(/^\/+/, '');

  if (!cleanTarget) {
    return `${parsed.origin}${cleanBasePath}`;
  }

  return new URL(cleanTarget, `${parsed.origin}${cleanBasePath}/`).toString();
}

/**
 * 渲染主行动按钮（内联块级元素，各邮件客户端稳定显示）
 */
export function renderEmailButton(label, href) {
  const safeHref = sanitizeHttpUrl(href);
  if (!safeHref) return '';
  return `<div style="margin: 24px 0 0;"><a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer" style="display: inline-block; background-color: #18181b; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: 600; line-height: 1; padding: 11px 18px; border-radius: 8px;">${escapeHtml(label)}</a></div>`;
}

/**
 * 渲染统一平台邮件外框
 *
 * @param {object} options
 * @param {string} options.title - HTML <title>
 * @param {string} [options.preheader] - 收件箱列表预览摘要（正文不可见）
 * @param {string} [options.brandName='NodeBBS'] - 顶部展示的平台/品牌名称
 * @param {string} [options.eyebrow] - 卡片主标题上方小标签
 * @param {string} options.heading - 卡片主标题
 * @param {string} options.bodyHtml - 卡片正文 HTML（调用方须确保动态字段已转义）
 * @param {string} [options.footerHtml] - 卡片外部底部提示 HTML
 * @returns {string}
 */
export function renderEmailLayout({
  title,
  preheader = '',
  brandName = 'NodeBBS',
  eyebrow = '',
  heading,
  bodyHtml,
  footerHtml = '',
}) {
  const rawBrand = normalizeBrandName(brandName);
  const safeBrand = escapeHtml(rawBrand);
  const safeTitle = escapeHtml(title || heading || rawBrand);
  const safePreheader = preheader ? escapeHtml(preheader) : '';

  const preheaderBlock = safePreheader
    ? `<div style="display: none; max-height: 0; max-width: 0; overflow: hidden; opacity: 0; font-size: 1px; line-height: 1px; color: #f4f4f5;">${safePreheader}${PREHEADER_PADDING}</div>`
    : '';

  const eyebrowBlock = eyebrow
    ? `<div style="font-size: 12px; font-weight: 500; color: #71717a; margin: 0 0 6px;">${escapeHtml(eyebrow)}</div>`
    : '';

  const footerBlock = footerHtml
    ? `<div style="padding: 18px 8px 0; text-align: center; font-size: 12px; line-height: 1.65; color: #a1a1aa;">${footerHtml}</div>`
    : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f4f4f5; color: #18181b; font-family: ${FONT_STACK}; -webkit-font-smoothing: antialiased;">
  ${preheaderBlock}
  <div style="background-color: #f4f4f5; padding: 32px 16px;">
    <div style="max-width: 560px; margin: 0 auto;">
      <div style="padding: 0 4px 14px; font-size: 14px; font-weight: 700; letter-spacing: -0.02em; color: #18181b;">
        ${safeBrand}
      </div>

      <div style="background-color: #ffffff; border: 1px solid #e4e4e7; border-radius: 12px; overflow: hidden;">
        <div style="padding: 24px 28px 18px; border-bottom: 1px solid #f4f4f5;">
          ${eyebrowBlock}
          <h1 style="margin: 0; font-size: 20px; font-weight: 600; letter-spacing: -0.02em; line-height: 1.35; color: #09090b;">
            ${escapeHtml(heading)}
          </h1>
        </div>

        <div style="padding: 22px 28px 28px; font-size: 14px; line-height: 1.7; color: #3f3f46;">
          ${bodyHtml}
        </div>
      </div>

      ${footerBlock}
    </div>
  </div>
</body>
</html>`.trim();
}
