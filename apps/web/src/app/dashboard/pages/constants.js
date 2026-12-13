// 自定义页面类型元信息（表格徽章与表单共用单一数据源）
export const PAGE_TYPE_META = {
  text: {
    label: 'text',
    badgeClassName: 'bg-slate-100 text-slate-800 dark:bg-slate-800/80 dark:text-slate-200',
    description: '纯文本输出，适合 ads.txt、站点校验等文件型页面',
    placeholder: '请输入纯文本页面内容',
  },
  html: {
    label: 'html',
    badgeClassName: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
    description: '站内 HTML 页面，适合自定义落地页或静态说明页',
    placeholder: '<section>\n  <h1>页面标题</h1>\n  <p>请输入 HTML 内容</p>\n</section>',
  },
  markdown: {
    label: 'markdown',
    badgeClassName: 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300',
    description: '站内 Markdown 页面，适合文档、帮助页和说明页',
    placeholder: '# 页面标题\n\n请输入 Markdown 内容',
  },
  json: {
    label: 'json',
    badgeClassName: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
    description: 'JSON 原始输出，适合配置文件或接口型页面',
    placeholder: '{\n  "key": "value"\n}',
  },
};
