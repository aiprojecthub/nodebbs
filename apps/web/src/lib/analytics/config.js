/**
 * 前端站点统计共享配置、默认值、归一化与路径守卫（通用底座版）
 */

export const DEFAULT_PLAUSIBLE_SCRIPT_URL = 'https://plausible.io/js/script.js';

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
  enabled: true,
  providers: DEFAULT_ANALYTICS_PROVIDERS,
  customScriptsEnabled: false,
};

function toTrimmedString(val) {
  return typeof val === 'string' ? val.trim() : '';
}

/**
 * 归一化 6 个主流统计渠道配置
 * @param {object|null|undefined} rawProviders
 */
export function normalizeAnalyticsProviders(rawProviders) {
  const providers =
    rawProviders && typeof rawProviders === 'object' && !Array.isArray(rawProviders)
      ? rawProviders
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
 * 归一化站点统计配置，补全缺失字段
 * @param {object|null|undefined} raw
 */
export function normalizeAnalyticsConfig(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};

  return {
    enabled: src.enabled !== undefined ? Boolean(src.enabled) : true,
    providers: normalizeAnalyticsProviders(src.providers),
    customScriptsEnabled: Boolean(src.customScriptsEnabled),
  };
}

// 管理后台始终强制排除（防数据污染、防后台上下文暴露、防脚本写错自锁）
const ALWAYS_EXCLUDED_PREFIXES = ['/dashboard'];

function matchesPrefix(pathname, prefix) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * 判断当前路由是否允许注入并上报站点统计（fail-closed：空路径返回 false）
 * @param {string} pathname
 * @returns {boolean}
 */
export function isTrackablePathname(pathname) {
  if (!pathname || typeof pathname !== 'string') return false;

  if (ALWAYS_EXCLUDED_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix))) {
    return false;
  }

  return true;
}

/**
 * 6 个主流统计服务表单元信息
 */
export const ANALYTICS_PROVIDER_META = [
  {
    key: 'ga4',
    name: 'Google Analytics 4',
    tag: 'SPA 路由上报',
    description: 'Google 官方新版统计，已内置路由切换 PV 上报与多 ID 精准定向',
    fields: [
      {
        name: 'measurementId',
        label: 'Measurement ID',
        placeholder: 'G-XXXXXXXXXX',
        required: true,
        hint: '在 GA4 媒体资源 → 数据流中获取，以 G- 开头',
      },
    ],
  },
  {
    key: 'umami',
    name: 'Umami',
    tag: '隐私友好 · 开源',
    description: '轻量免 Cookie 开源统计（支持官方云与自托管实例），自动跟踪 SPA 路由',
    fields: [
      {
        name: 'scriptUrl',
        label: '脚本地址',
        placeholder: 'https://cloud.umami.is/script.js',
        required: true,
        hint: '支持官方云或自建实例的 https://.../script.js 完整地址',
      },
      {
        name: 'websiteId',
        label: 'Website ID',
        placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
        required: true,
        hint: 'Umami 后台网站详情中的标准 UUID',
      },
      {
        name: 'domains',
        label: '限定统计域名（可选）',
        placeholder: 'example.com,www.example.com',
        required: false,
        hint: '对应 data-domains 属性，多个域名用英文逗号分隔，留空不限制',
      },
    ],
  },
  {
    key: 'plausible',
    name: 'Plausible Analytics',
    tag: '隐私友好',
    description: '极简无 Cookie 流量统计，兼容官方云与自托管社区版',
    fields: [
      {
        name: 'domain',
        label: '统计域名',
        placeholder: 'example.com',
        required: true,
        hint: '对应 data-domain 属性，多个域名可用英文逗号分隔',
      },
      {
        name: 'scriptUrl',
        label: '脚本地址',
        placeholder: DEFAULT_PLAUSIBLE_SCRIPT_URL,
        required: false,
        hint: `留空默认使用 ${DEFAULT_PLAUSIBLE_SCRIPT_URL}，自托管用户可替换为自有地址`,
      },
    ],
  },
  {
    key: 'cloudflare',
    name: 'Cloudflare Web Analytics',
    tag: '免费 · 免 Cookie',
    description: 'Cloudflare 提供的轻量级页面性能与访问量分析（Beacon）',
    fields: [
      {
        name: 'token',
        label: 'Site Token',
        placeholder: '32 位十六进制字符',
        required: true,
        hint: '在 Cloudflare Dashboard → Web Analytics 接入代码中的 token 字段',
      },
    ],
  },
  {
    key: 'clarity',
    name: 'Microsoft Clarity',
    tag: '热力图 · 录屏',
    description: '微软免费用户行为分析（点击热力图与会话回放）',
    fields: [
      {
        name: 'projectId',
        label: 'Project ID',
        placeholder: '例如 abc123def4',
        required: true,
        hint: '在 Clarity 项目设置 → Overview 中获取',
      },
    ],
  },
  {
    key: 'baidu',
    name: '百度统计',
    tag: 'SPA 路由上报',
    description: '国内常用访问统计，已自动适配客户端路由切换 PV 上报',
    fields: [
      {
        name: 'siteId',
        label: '站点 ID',
        placeholder: 'hm.js? 后的 32 位字符',
        required: true,
        hint: '从百度统计安装代码中提取 hm.js? 后面的 32 位十六进制字符串',
      },
    ],
  },
];
