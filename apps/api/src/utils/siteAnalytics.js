/**
 * 站点统计配置（结构化渠道 + 受控自定义脚本）的默认值、归一化与安全校验工具
 */

export const MAX_CUSTOM_ANALYTICS_SCRIPT_LENGTH = 16384;

export const DEFAULT_PLAUSIBLE_SCRIPT_URL = 'https://plausible.io/js/script.js';

/**
 * 主流第三方统计服务的白名单默认结构
 */
export const DEFAULT_ANALYTICS_PROVIDERS = {
  ga4: {
    enabled: false,
    measurementId: '',
  },
  umami: {
    enabled: false,
    scriptUrl: '',
    websiteId: '',
    domains: '',
  },
  plausible: {
    enabled: false,
    domain: '',
    scriptUrl: DEFAULT_PLAUSIBLE_SCRIPT_URL,
  },
  cloudflare: {
    enabled: false,
    token: '',
  },
  clarity: {
    enabled: false,
    projectId: '',
  },
  baidu: {
    enabled: false,
    siteId: '',
  },
};

export const DEFAULT_SITE_ANALYTICS_CONFIG = {
  // 总开关：一键启停全部统计（结构化渠道 + 高级自定义脚本）
  enabled: true,
  // 轨道 A：主流统计服务结构化配置
  providers: DEFAULT_ANALYTICS_PROVIDERS,
  // 轨道 B：高级自定义脚本独立开关（内容存于 site_analytics_scripts）
  customScriptsEnabled: false,
};

const GA4_ID_RE = /^G-[A-Z0-9]{4,20}$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX32_RE = /^[a-f0-9]{32}$/i;
const CLARITY_ID_RE = /^[a-z0-9]{5,24}$/i;
const DOMAIN_SEGMENT_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const UNSAFE_PROTOCOL_RE = /^(?:javascript|data|vbscript):/i;
const DISALLOWED_META_HTTP_EQUIV_RE = /^(?:refresh|set-cookie|content-security-policy)$/i;

function toTrimmedString(val) {
  return typeof val === 'string' ? val.trim() : '';
}

/**
 * 校验外部脚本 URL（仅允许 https://，本地开发放行 http://localhost / 127.0.0.1）
 */
function isValidHttpsScriptUrl(raw) {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:') {
      return Boolean(parsed.hostname);
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * 校验逗号分隔的域名列表
 */
function normalizeDomainList(raw) {
  if (!raw) return { valid: true, value: '' };
  if (raw.length > 500) {
    return { valid: false, error: '域名列表长度不能超过 500 字符' };
  }
  const items = raw
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

  for (const domain of items) {
    if (!DOMAIN_SEGMENT_RE.test(domain)) {
      return { valid: false, error: `域名格式无效: ${domain}` };
    }
  }
  return { valid: true, value: items.join(',') };
}

/**
 * 归一化 6 个主流统计服务结构
 * @param {unknown} rawProvidersInput
 */
export function normalizeAnalyticsProviders(rawProvidersInput) {
  const providers =
    rawProvidersInput && typeof rawProvidersInput === 'object' && !Array.isArray(rawProvidersInput)
      ? rawProvidersInput
      : {};

  return {
    ga4: {
      enabled: Boolean(providers.ga4?.enabled),
      measurementId: toTrimmedString(providers.ga4?.measurementId),
    },
    umami: {
      enabled: Boolean(providers.umami?.enabled),
      scriptUrl: toTrimmedString(providers.umami?.scriptUrl),
      websiteId: toTrimmedString(providers.umami?.websiteId),
      domains: toTrimmedString(providers.umami?.domains),
    },
    plausible: {
      enabled: Boolean(providers.plausible?.enabled),
      domain: toTrimmedString(providers.plausible?.domain),
      scriptUrl: toTrimmedString(providers.plausible?.scriptUrl) || DEFAULT_PLAUSIBLE_SCRIPT_URL,
    },
    cloudflare: {
      enabled: Boolean(providers.cloudflare?.enabled),
      token: toTrimmedString(providers.cloudflare?.token),
    },
    clarity: {
      enabled: Boolean(providers.clarity?.enabled),
      projectId: toTrimmedString(providers.clarity?.projectId),
    },
    baidu: {
      enabled: Boolean(providers.baidu?.enabled),
      siteId: toTrimmedString(providers.baidu?.siteId),
    },
  };
}

/**
 * 校验并归一化 6 个白名单主流统计服务配置
 * @param {unknown} rawProvidersInput
 * @returns {{ valid: boolean, value?: object, error?: string }}
 */
export function validateAnalyticsProviders(rawProvidersInput) {
  const rawProviders =
    rawProvidersInput && typeof rawProvidersInput === 'object' && !Array.isArray(rawProvidersInput)
      ? rawProvidersInput
      : {};

  // ---- GA4 ----
  const rawGa4 = rawProviders.ga4 || {};
  const ga4Enabled = Boolean(rawGa4.enabled);
  const ga4Id = toTrimmedString(rawGa4.measurementId).toUpperCase();
  if (ga4Enabled && !ga4Id) {
    return { valid: false, error: '启用 Google Analytics 4 时必须填写 Measurement ID（如 G-XXXXXXXXXX）' };
  }
  if (ga4Id && !GA4_ID_RE.test(ga4Id)) {
    return { valid: false, error: 'Google Analytics 4 Measurement ID 格式无效，应以 G- 开头（如 G-XXXXXXXXXX）' };
  }

  // ---- Umami ----
  const rawUmami = rawProviders.umami || {};
  const umamiEnabled = Boolean(rawUmami.enabled);
  const umamiScriptUrl = toTrimmedString(rawUmami.scriptUrl);
  const umamiWebsiteId = toTrimmedString(rawUmami.websiteId);
  const umamiDomainsCheck = normalizeDomainList(toTrimmedString(rawUmami.domains));
  if (!umamiDomainsCheck.valid) {
    return { valid: false, error: `Umami ${umamiDomainsCheck.error}` };
  }
  if (umamiEnabled && (!umamiScriptUrl || !umamiWebsiteId)) {
    return { valid: false, error: '启用 Umami 时必须填写脚本地址与 Website ID' };
  }
  if (umamiScriptUrl && !isValidHttpsScriptUrl(umamiScriptUrl)) {
    return { valid: false, error: 'Umami 脚本地址必须为有效的 https:// URL' };
  }
  if (umamiWebsiteId && !UUID_RE.test(umamiWebsiteId)) {
    return { valid: false, error: 'Umami Website ID 格式无效，应为标准 UUID' };
  }

  // ---- Plausible ----
  const rawPlausible = rawProviders.plausible || {};
  const plausibleEnabled = Boolean(rawPlausible.enabled);
  const plausibleDomainCheck = normalizeDomainList(toTrimmedString(rawPlausible.domain));
  if (!plausibleDomainCheck.valid) {
    return { valid: false, error: `Plausible ${plausibleDomainCheck.error}` };
  }
  const plausibleScriptUrl = toTrimmedString(rawPlausible.scriptUrl) || DEFAULT_PLAUSIBLE_SCRIPT_URL;
  if (plausibleEnabled && !plausibleDomainCheck.value) {
    return { valid: false, error: '启用 Plausible 时必须填写统计域名（如 example.com）' };
  }
  if (!isValidHttpsScriptUrl(plausibleScriptUrl)) {
    return { valid: false, error: 'Plausible 脚本地址必须为有效的 https:// URL' };
  }

  // ---- Cloudflare Web Analytics ----
  const rawCf = rawProviders.cloudflare || {};
  const cfEnabled = Boolean(rawCf.enabled);
  const cfToken = toTrimmedString(rawCf.token);
  if (cfEnabled && !cfToken) {
    return { valid: false, error: '启用 Cloudflare Web Analytics 时必须填写 Site Token' };
  }
  if (cfToken && !HEX32_RE.test(cfToken)) {
    return { valid: false, error: 'Cloudflare Web Analytics Token 格式无效，应为 32 位十六进制字符' };
  }

  // ---- Microsoft Clarity ----
  const rawClarity = rawProviders.clarity || {};
  const clarityEnabled = Boolean(rawClarity.enabled);
  const clarityProjectId = toTrimmedString(rawClarity.projectId);
  if (clarityEnabled && !clarityProjectId) {
    return { valid: false, error: '启用 Microsoft Clarity 时必须填写 Project ID' };
  }
  if (clarityProjectId && !CLARITY_ID_RE.test(clarityProjectId)) {
    return { valid: false, error: 'Microsoft Clarity Project ID 格式无效（5-24 位字母或数字）' };
  }

  // ---- 百度统计 ----
  const rawBaidu = rawProviders.baidu || {};
  const baiduEnabled = Boolean(rawBaidu.enabled);
  const baiduSiteId = toTrimmedString(rawBaidu.siteId);
  if (baiduEnabled && !baiduSiteId) {
    return { valid: false, error: '启用百度统计时必须填写站点 ID（hm.js? 后的 32 位字符）' };
  }
  if (baiduSiteId && !HEX32_RE.test(baiduSiteId)) {
    return { valid: false, error: '百度统计站点 ID 格式无效，应为 32 位十六进制字符' };
  }

  return {
    valid: true,
    value: {
      ga4: {
        enabled: ga4Enabled,
        measurementId: ga4Id,
      },
      umami: {
        enabled: umamiEnabled,
        scriptUrl: umamiScriptUrl,
        websiteId: umamiWebsiteId,
        domains: umamiDomainsCheck.value,
      },
      plausible: {
        enabled: plausibleEnabled,
        domain: plausibleDomainCheck.value,
        scriptUrl: plausibleScriptUrl,
      },
      cloudflare: {
        enabled: cfEnabled,
        token: cfToken,
      },
      clarity: {
        enabled: clarityEnabled,
        projectId: clarityProjectId,
      },
      baidu: {
        enabled: baiduEnabled,
        siteId: baiduSiteId,
      },
    },
  };
}

/**
 * 校验并归一化 site_analytics_config
 * @param {unknown} rawValue
 * @returns {{ valid: boolean, value?: object, error?: string }}
 */
export function validateSiteAnalyticsConfig(rawValue) {
  if (!rawValue || typeof rawValue !== 'object' || Array.isArray(rawValue)) {
    return { valid: false, error: '站点统计配置必须为 JSON 对象' };
  }

  const providersCheck = validateAnalyticsProviders(rawValue.providers);
  if (!providersCheck.valid) {
    return providersCheck;
  }

  return {
    valid: true,
    value: {
      enabled: rawValue.enabled !== undefined ? Boolean(rawValue.enabled) : true,
      providers: providersCheck.value,
      customScriptsEnabled: Boolean(rawValue.customScriptsEnabled),
    },
  };
}

function extractAttrValue(attrs, attrName) {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(attrs || '');
  if (!m) return '';
  return (m[1] ?? m[2] ?? m[3] ?? '').trim();
}

/**
 * 校验受控高级自定义脚本（site_analytics_scripts）
 * 仅允许成对闭合的 <script>...</script>、自闭合 <meta ...>、<link ...> 以及 <noscript>...</noscript>
 * 并拦截危险协议（javascript:/data:/vbscript:）与高危 <meta http-equiv> 指令
 *
 * @param {string} rawValue
 * @returns {{ valid: boolean, value?: string, error?: string }}
 */
export function validateSiteAnalyticsScripts(rawValue) {
  if (typeof rawValue !== 'string') {
    return { valid: false, error: '自定义统计脚本必须为字符串' };
  }

  const trimmed = rawValue.trim();
  if (!trimmed) {
    return { valid: true, value: '' };
  }

  if (trimmed.length > MAX_CUSTOM_ANALYTICS_SCRIPT_LENGTH) {
    return {
      valid: false,
      error: `自定义统计脚本长度不能超过 ${MAX_CUSTOM_ANALYTICS_SCRIPT_LENGTH} 字符`,
    };
  }

  let remaining = trimmed.replace(/<!--[\s\S]*?-->/g, '');

  // 1. 校验并消耗 <script>...</script>
  const scriptBlockRe = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  let match;
  while ((match = scriptBlockRe.exec(remaining)) !== null) {
    const attrs = match[1] || '';
    const inner = match[2] || '';

    if (/<script\b/i.test(inner)) {
      return {
        valid: false,
        error: '检测到未正确闭合的 <script> 标签，请检查所有 <script> 与 </script> 是否成对出现',
      };
    }

    const srcVal = extractAttrValue(attrs, 'src');
    if (srcVal && UNSAFE_PROTOCOL_RE.test(srcVal)) {
      return {
        valid: false,
        error: '不允许在 <script src> 中使用 javascript:、data: 或 vbscript: 协议',
      };
    }
  }
  remaining = remaining.replace(scriptBlockRe, '');

  if (/<\/?script\b/i.test(remaining)) {
    return {
      valid: false,
      error: '检测到未闭合或孤立的 <script> 标签，请确保所有 <script> 与 </script> 成对闭合',
    };
  }

  // 2. 校验并消耗 <noscript>...</noscript>
  const noscriptBlockRe = /<noscript\b[^>]*>[\s\S]*?<\/noscript\s*>/gi;
  remaining = remaining.replace(noscriptBlockRe, '');
  if (/<\/?noscript\b/i.test(remaining)) {
    return {
      valid: false,
      error: '检测到未闭合或孤立的 <noscript> 标签',
    };
  }

  // 3. 校验并消耗 <meta ...>
  const metaTagRe = /<meta\b([^>]*?)\/?\s*>/gi;
  while ((match = metaTagRe.exec(remaining)) !== null) {
    const attrs = match[1] || '';
    const httpEquiv = extractAttrValue(attrs, 'http-equiv');
    if (httpEquiv && DISALLOWED_META_HTTP_EQUIV_RE.test(httpEquiv)) {
      return {
        valid: false,
        error: `不允许在 <meta> 标签中使用 http-equiv="${httpEquiv}"`,
      };
    }
    const contentVal = extractAttrValue(attrs, 'content');
    if (httpEquiv && contentVal && /(?:javascript|data|vbscript):/i.test(contentVal)) {
      return {
        valid: false,
        error: '<meta> 标签 content 属性中包含不允许的协议',
      };
    }
  }
  remaining = remaining.replace(metaTagRe, '');

  // 4. 校验并消耗 <link ...>
  const linkTagRe = /<link\b([^>]*?)\/?\s*>/gi;
  while ((match = linkTagRe.exec(remaining)) !== null) {
    const attrs = match[1] || '';
    const hrefVal = extractAttrValue(attrs, 'href');
    if (hrefVal && UNSAFE_PROTOCOL_RE.test(hrefVal)) {
      return {
        valid: false,
        error: '不允许在 <link href> 中使用 javascript:、data: 或 vbscript: 协议',
      };
    }
  }
  remaining = remaining.replace(linkTagRe, '');

  // 5. 拒绝裸露文本或其他 HTML 标签
  if (remaining.trim().length > 0) {
    if (/<[a-z!/?]/i.test(remaining)) {
      return {
        valid: false,
        error: '高级注入仅允许 <script>、<meta>、<link> 与 <noscript> 标签，请勿粘贴普通页面 HTML',
      };
    }
    return {
      valid: false,
      error: '检测到未包裹在标签中的纯文本或纯 JS 代码，请使用 <script>...</script> 包裹后再保存',
    };
  }

  return { valid: true, value: trimmed };
}
