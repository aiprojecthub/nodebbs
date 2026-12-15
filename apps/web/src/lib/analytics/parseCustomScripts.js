/**
 * 受控高级自定义统计脚本解析器
 *
 * 将管理员配置的自定义 HTML 片段安全解析为 <script> / <meta> / <link> / <noscript> 结构化描述：
 * - 避免使用 <div dangerouslySetInnerHTML> 破坏 React DOM 树与 Hydration
 * - 白名单过滤所有属性，拒绝 on* 事件处理器、危险 URL 协议及 http-equiv 跳转/安全策略指令
 */

const UNSAFE_PROTOCOL_RE = /^(?:javascript|data|vbscript):/i;

const SCRIPT_ATTR_MAP = {
  async: 'async',
  defer: 'defer',
  crossorigin: 'crossOrigin',
  integrity: 'integrity',
  referrerpolicy: 'referrerPolicy',
  nomodule: 'noModule',
  type: 'type',
  id: 'id',
};

// 刻意不包含 http-equiv，阻断 <meta http-equiv="refresh" content="0;url=javascript:...">
const META_ATTR_MAP = {
  name: 'name',
  content: 'content',
  property: 'property',
  charset: 'charSet',
};

const LINK_ATTR_MAP = {
  rel: 'rel',
  href: 'href',
  crossorigin: 'crossOrigin',
  as: 'as',
  type: 'type',
};

function parseHtmlAttributes(attrString) {
  const result = {};
  if (!attrString) return result;

  const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match;
  while ((match = attrRe.exec(attrString)) !== null) {
    const rawName = match[1].toLowerCase();
    const rawVal = match[2] ?? match[3] ?? match[4];
    result[rawName] = rawVal === undefined ? true : rawVal;
  }
  return result;
}

function pickSafeProps(rawAttrs, allowMap, { allowDataAttrs = false, urlAttrs = [] } = {}) {
  const safe = {};
  for (const [key, val] of Object.entries(rawAttrs)) {
    if (key.startsWith('on')) continue;

    if (allowDataAttrs && /^data-[a-z0-9-]+$/i.test(key)) {
      safe[key] = val === true ? '' : String(val);
      continue;
    }

    const mapped = allowMap[key];
    if (!mapped) continue;

    if (urlAttrs.includes(key)) {
      const strVal = typeof val === 'string' ? val.trim() : '';
      if (!strVal || UNSAFE_PROTOCOL_RE.test(strVal)) continue;
      safe[mapped] = strVal;
      continue;
    }

    safe[mapped] = val;
  }
  return safe;
}

/**
 * 将管理员配置的自定义统计代码解析为结构化安全集合
 * @param {string} rawHtml
 * @returns {{ scripts: Array<{ id: string, src: string, content: string, attrs: object }>, metas: Array<object>, links: Array<object>, noscripts: Array<string> }}
 */
export function parseCustomAnalyticsHtml(rawHtml) {
  const empty = { scripts: [], metas: [], links: [], noscripts: [] };
  if (!rawHtml || typeof rawHtml !== 'string') return empty;

  const cleaned = rawHtml.replace(/<!--[\s\S]*?-->/g, '').trim();
  if (!cleaned) return empty;

  const scripts = [];
  const metas = [];
  const links = [];
  const noscripts = [];

  // 1. 提取 <script>...</script>
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  let match;
  let scriptIndex = 0;
  while ((match = scriptRe.exec(cleaned)) !== null) {
    const rawAttrs = parseHtmlAttributes(match[1]);
    const content = (match[2] || '').trim();
    const rawSrc = typeof rawAttrs.src === 'string' ? rawAttrs.src.trim() : '';

    if (rawSrc && UNSAFE_PROTOCOL_RE.test(rawSrc)) {
      continue;
    }
    if (!rawSrc && !content) {
      continue;
    }

    const safeAttrs = pickSafeProps(rawAttrs, SCRIPT_ATTR_MAP, { allowDataAttrs: true });
    const id = typeof safeAttrs.id === 'string' && safeAttrs.id ? safeAttrs.id : `site-analytics-custom-${scriptIndex}`;
    delete safeAttrs.id;

    scripts.push({
      id,
      src: rawSrc,
      content,
      attrs: safeAttrs,
    });
    scriptIndex += 1;
  }

  const withoutScripts = cleaned.replace(scriptRe, '');

  // 2. 提取 <noscript>...</noscript>
  const noscriptRe = /<noscript\b[^>]*>([\s\S]*?)<\/noscript\s*>/gi;
  while ((match = noscriptRe.exec(withoutScripts)) !== null) {
    const inner = (match[1] || '').trim();
    if (inner) {
      noscripts.push(inner);
    }
  }
  const withoutNoscripts = withoutScripts.replace(noscriptRe, '');

  // 3. 提取 <meta ...>（忽略含 http-equiv 的标签）
  const metaRe = /<meta\b([^>]*?)\/?\s*>/gi;
  while ((match = metaRe.exec(withoutNoscripts)) !== null) {
    const rawAttrs = parseHtmlAttributes(match[1]);
    if ('http-equiv' in rawAttrs) {
      continue;
    }
    const safeAttrs = pickSafeProps(rawAttrs, META_ATTR_MAP);
    if (Object.keys(safeAttrs).length > 0) {
      metas.push(safeAttrs);
    }
  }

  // 4. 提取 <link ...>
  const linkRe = /<link\b([^>]*?)\/?\s*>/gi;
  while ((match = linkRe.exec(withoutNoscripts)) !== null) {
    const rawAttrs = parseHtmlAttributes(match[1]);
    const safeAttrs = pickSafeProps(rawAttrs, LINK_ATTR_MAP, { urlAttrs: ['href'] });
    if (safeAttrs.rel && safeAttrs.href) {
      links.push(safeAttrs);
    }
  }

  return { scripts, metas, links, noscripts };
}
