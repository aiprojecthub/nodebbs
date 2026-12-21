'use client';

import { useState } from 'react';
import Link from '@/components/common/Link';
import CopyButton from '@/components/common/CopyButton';
import { useSettings } from '@/contexts/SettingsContext';
import { usePermission } from '@/hooks/usePermission';
import { cn } from '@/lib/utils';
import {
  ArrowRight,
  Award,
  Blocks,
  Check,
  Cloud,
  Code2,
  Coins,
  Compass,
  Copy,
  Crown,
  FileCode,
  GitFork,
  Github,
  Info,
  MessageCircle,
  Palette,
  QrCode,
  Rocket,
  Shield,
  ShieldCheck,
  ShoppingBag,
  Star,
  Terminal,
} from 'lucide-react';

const GITHUB_REPO_URL = 'https://github.com/aiprojecthub/nodebbs';

const CORE_ARCHITECTURE = [
  {
    icon: Blocks,
    title: '平台化扩展架构',
    description:
      '采用 Core + Extensions + Modules 三层单向解耦设计，内置 10+ 可插拔能力扩展，支持按需启停与裁剪，轻松复用到各类社区与内容业务。',
  },
  {
    icon: Palette,
    title: '外观工作室 & 源码主题',
    description:
      '后台支持实时可视化配置配色、布局、Hero 与多列页脚，同时支持编译期源码级主题覆写（FORUM_THEME），前后台视觉严格隔离。',
  },
  {
    icon: ShieldCheck,
    title: '细粒度 RBAC 与安全审核',
    description:
      '支持自定义角色与条件权限，内置发布前内容审核、举报处理闭环、操作审计日志（OpLogs）与多维限流防护。',
  },
  {
    icon: Code2,
    title: '现代全栈与完整 OpenAPI',
    description:
      '基于 Next.js 16、Fastify 5、PostgreSQL 16、Redis 与 Drizzle ORM 构建，内置交互式 OpenAPI 文档，便于集成客户端或自动化工具。',
    href: '/reference',
    linkText: '查看站内 API 文档',
  },
];

const CAPABILITIES = [
  {
    icon: Coins,
    title: '支付与积分账本',
    description: '多货币账本、在线支付、余额充值与完整交易流水管理',
  },
  {
    icon: ShoppingBag,
    title: '商城与卡密池',
    description: '支持虚拟商品、道具兑换与卡密自动发放',
  },
  {
    icon: Crown,
    title: '会员体系',
    description: '多档位会员套餐、周期订阅与差异化角色权益',
  },
  {
    icon: Award,
    title: '勋章与签到打赏',
    description: '规则自动颁发勋章、每日连签奖励与话题打赏激励',
  },
  {
    icon: MessageCircle,
    title: '社交与消息通知',
    description: '用户关注、站内私信、实时通知中心与多渠道推送',
  },
  {
    icon: QrCode,
    title: 'OAuth 与扫码登录',
    description: '支持第三方 OAuth 登录与跨端二维码快捷登录',
  },
  {
    icon: Shield,
    title: '人机验证与反垃圾',
    description: '集成 Turnstile、reCAPTCHA、hCaptcha 与邀请码注册控制',
  },
  {
    icon: FileCode,
    title: '自定义页面与 SEO',
    description: '支持 Markdown/HTML/Text/JSON 页面、分片 Sitemap、RSS 与自定义 robots.txt',
  },
  {
    icon: Cloud,
    title: '多云存储与 Webhook',
    description: '支持本地及 S3/OSS/COS/R2 对象存储、站点统计与事件推送',
  },
];

const DEPLOY_MODES = {
  image: {
    label: '镜像部署（推荐）',
    steps: [
      { label: '创建部署目录', code: 'mkdir nodebbs && cd nodebbs' },
      { label: '启动交互式一键部署', code: 'npx nodebbs' },
    ],
  },
  source: {
    label: '源码部署',
    steps: [
      { label: '克隆最新源码仓库', code: `git clone ${GITHUB_REPO_URL}.git` },
      { label: '进入目录并一键部署', code: 'cd nodebbs && npx nodebbs' },
    ],
  },
};

function CodeBlock({ code, language = 'bash' }) {
  return (
    <div className="relative overflow-hidden min-w-0 rounded-xl border border-slate-700/60 shadow-sm">
      <div className="flex items-center justify-between bg-slate-800 dark:bg-slate-900 px-3.5 py-2 border-b border-slate-700/50">
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <Terminal className="h-3.5 w-3.5" />
          <span className="font-medium">{language}</span>
        </div>
        <CopyButton
          value={code}
          className="flex items-center gap-1.5 px-2 py-1 rounded-md text-xs bg-slate-700/50 hover:bg-slate-600 text-slate-300 hover:text-slate-100 transition-colors h-auto w-auto shrink-0 border border-slate-600/50"
          title="复制命令"
        >
          {({ copied }) => (
            <>
              {copied ? (
                <>
                  <Check className="h-3 w-3 text-emerald-400" />
                  <span>已复制</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>复制</span>
                </>
              )}
            </>
          )}
        </CopyButton>
      </div>
      <div className="bg-slate-900 dark:bg-slate-950 px-3.5 py-3 font-mono text-xs sm:text-sm overflow-x-auto">
        <pre className="text-emerald-400 m-0 whitespace-pre-wrap break-all">
          <span className="text-slate-500 select-none">$ </span>
          {code}
        </pre>
      </div>
    </div>
  );
}

function SectionHeading({ eyebrow, title, subtitle }) {
  return (
    <div className="text-center max-w-2xl mx-auto mb-12">
      {eyebrow && (
        <div className="inline-flex items-center px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium mb-3">
          {eyebrow}
        </div>
      )}
      <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
        {title}
      </h2>
      {subtitle && (
        <p className="mt-3 text-sm sm:text-base text-muted-foreground leading-relaxed">
          {subtitle}
        </p>
      )}
    </div>
  );
}

export default function AboutContent({
  siteName: initialSiteName = 'NodeBBS',
  siteLogo: initialSiteLogo = '/logo.svg',
  siteDescription: initialSiteDescription = '',
  version = '',
}) {
  const { settings } = useSettings();
  const { hasPermission } = usePermission();
  const [deployMode, setDeployMode] = useState('image');

  const siteName = settings?.site_name?.value?.trim() || initialSiteName || 'NodeBBS';
  const siteLogo = settings?.site_logo?.value?.trim() || initialSiteLogo || '/logo.svg';
  const siteDescription =
    settings?.site_description?.value?.trim() || initialSiteDescription;

  const isCustomSite = siteName.toLowerCase() !== 'nodebbs';
  const canManagePages = hasPermission('dashboard.pages');
  const activeDeploy = DEPLOY_MODES[deployMode] || DEPLOY_MODES.image;

  return (
    <div className="bg-background text-foreground">
      {/* 仅管理员可见：自定义覆盖快捷引导 */}
      {canManagePages && (
        <div className="max-w-6xl mx-auto px-4 pt-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 px-4 py-3 text-xs sm:text-sm text-muted-foreground">
            <div className="flex items-start sm:items-center gap-2.5">
              <Info className="h-4 w-4 text-primary shrink-0 mt-0.5 sm:mt-0" />
              <span>
                当前正在展示系统默认关于页，可在页面管理中创建路径为{' '}
                <code className="rounded bg-background border border-border px-1.5 py-0.5 font-mono text-xs text-foreground">
                  about
                </code>{' '}
                的页面覆盖此页。
              </span>
            </div>
            <Link
              href="/dashboard/pages"
              className="inline-flex items-center gap-1 font-medium text-primary hover:underline shrink-0 self-end sm:self-auto"
            >
              前往页面管理
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      )}

      {/* 1. 动态站点 Hero */}
      <section className="relative overflow-hidden border-b border-border/50">
        <div className="absolute inset-0 bg-linear-to-b from-primary/6 via-transparent to-transparent pointer-events-none" />
        <div className="relative max-w-4xl mx-auto px-4 py-16 sm:py-24 text-center">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-primary/10 text-primary text-xs sm:text-sm font-medium mb-6">
            <Star className="h-3.5 w-3.5" />
            <span>
              {version ? `Powered by NodeBBS v${version}` : 'Powered by NodeBBS'} · MIT 开源
            </span>
          </div>

          <div className="flex items-center justify-center gap-3.5 mb-4">
            {siteLogo && (
              <img
                src={siteLogo}
                alt={siteName}
                className="h-10 sm:h-12 w-auto max-w-28 object-contain"
              />
            )}
            <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-foreground">
              关于 {siteName}
            </h1>
          </div>

          <p className="mt-4 text-base sm:text-xl text-muted-foreground max-w-2xl mx-auto leading-relaxed">
            {siteDescription}
          </p>

          {isCustomSite && (
            <p className="mt-3 text-xs sm:text-sm text-muted-foreground/80">
              本社区基于开源论坛平台 NodeBBS 构建，下面为你介绍底层平台的核心架构与能力。
            </p>
          )}

          <div className="flex flex-wrap items-center justify-center gap-3 mt-9">
            <Link
              href="/"
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-foreground text-background rounded-full text-sm font-medium hover:opacity-90 transition-opacity"
            >
              <Compass className="h-4 w-4" />
              浏览社区
            </Link>
            <Link
              href="/reference"
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-card border border-border rounded-full text-sm font-medium hover:bg-accent transition-colors"
            >
              <Code2 className="h-4 w-4" />
              API 文档
            </Link>
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-card border border-border rounded-full text-sm font-medium hover:bg-accent transition-colors"
            >
              <Github className="h-4 w-4" />
              GitHub 源码
            </a>
          </div>
        </div>
      </section>

      {/* 2. NodeBBS v3 核心架构与亮点 */}
      <section className="py-16 sm:py-22 px-4">
        <div className="max-w-6xl mx-auto">
          <SectionHeading
            eyebrow="核心架构"
            title="为可扩展社区而设计的平台底座"
            subtitle="兼顾开箱即用与深度二次开发，覆盖现代社区架构、主题定制、权限治理与接口集成"
          />

          <div className="grid md:grid-cols-2 gap-5">
            {CORE_ARCHITECTURE.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="group relative p-6 sm:p-7 rounded-2xl bg-card border border-border/60 hover:border-primary/35 hover:shadow-lg hover:shadow-primary/5 transition duration-200"
                >
                  <div className="inline-flex p-2.5 rounded-xl bg-primary/10 text-primary mb-4">
                    <Icon className="h-6 w-6" />
                  </div>
                  <h3 className="text-lg font-semibold text-foreground mb-2">
                    {item.title}
                  </h3>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    {item.description}
                  </p>
                  {item.href && (
                    <Link
                      href={item.href}
                      className="inline-flex items-center gap-1.5 mt-4 text-sm font-medium text-primary hover:underline"
                    >
                      {item.linkText}
                      <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                    </Link>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3. 开箱能力与扩展生态矩阵 */}
      <section className="py-16 sm:py-22 px-4 bg-accent/25 border-y border-border/50">
        <div className="max-w-6xl mx-auto">
          <SectionHeading
            eyebrow="能力生态"
            title="开箱即用的社区与商业化能力"
            subtitle="涵盖内容互动、用户增长、安全合规与商业变现，各项扩展均可按需开关"
          />

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {CAPABILITIES.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="group flex items-start gap-3.5 p-5 rounded-xl bg-card border border-border/60 hover:border-primary/35 transition-colors duration-200"
                >
                  <div className="shrink-0 p-2 rounded-lg bg-primary/10 text-primary group-hover:bg-primary group-hover:text-primary-foreground transition-colors">
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-semibold text-sm sm:text-base text-foreground mb-1">
                      {item.title}
                    </h3>
                    <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                      {item.description}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 4. 一键部署 & 开源社区收尾 */}
      <section className="py-16 sm:py-22 px-4">
        <div className="max-w-6xl mx-auto">
          <div className="rounded-3xl border border-border/60 bg-card p-6 sm:p-10 shadow-sm">
            <div className="grid lg:grid-cols-12 gap-10 items-center">
              {/* 左侧：交互式一键部署 */}
              <div className="lg:col-span-7 space-y-5">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs font-medium">
                  <Rocket className="h-3.5 w-3.5" />
                  <span>快速部署</span>
                </div>

                <div>
                  <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
                    几分钟搭建属于你的社区
                  </h2>
                  <p className="mt-2 text-sm sm:text-base text-muted-foreground leading-relaxed">
                    通过交互式 CLI 向导自动完成环境初始化与 Docker Compose 编排，支持镜像与源码两种部署方式。
                  </p>
                </div>

                {/* 部署方式切换 */}
                <div className="inline-flex p-1 rounded-lg bg-muted border border-border/60">
                  {Object.entries(DEPLOY_MODES).map(([key, mode]) => {
                    const active = deployMode === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setDeployMode(key)}
                        className={cn(
                          'px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer',
                          active
                            ? 'bg-background text-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {mode.label}
                      </button>
                    );
                  })}
                </div>

                <div className="space-y-4">
                  {activeDeploy.steps.map((step, index) => (
                    <div key={step.label} className="space-y-2">
                      <div className="flex items-center gap-2 text-xs sm:text-sm font-medium text-foreground">
                        <span className="flex items-center justify-center w-5 h-5 rounded-full bg-primary text-primary-foreground text-xs tabular-nums">
                          {index + 1}
                        </span>
                        <span>{step.label}</span>
                      </div>
                      <CodeBlock code={step.code} />
                    </div>
                  ))}
                </div>
              </div>

              {/* 右侧：开源社区与共建 */}
              <div className="lg:col-span-5">
                <div className="rounded-2xl bg-muted/40 border border-border/60 p-6 sm:p-7 space-y-5">
                  <div className="inline-flex p-3 rounded-2xl bg-background border border-border/60 text-foreground">
                    <Github className="h-8 w-8" />
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-xl font-bold text-foreground">
                      完全开源 · 欢迎共建
                    </h3>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      NodeBBS 基于 MIT 协议在 GitHub 完全开源。无论你是部署自己的社区、开发主题扩展，还是反馈建议与提交 PR，都欢迎加入。
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2.5 pt-1">
                    <a
                      href={GITHUB_REPO_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-foreground text-background text-xs sm:text-sm font-medium hover:opacity-90 transition-opacity"
                    >
                      <Star className="h-4 w-4 text-yellow-400" />
                      <span>Star 项目</span>
                    </a>
                    <a
                      href={`${GITHUB_REPO_URL}/fork`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-background border border-border text-xs sm:text-sm font-medium hover:bg-accent transition-colors"
                    >
                      <GitFork className="h-4 w-4" />
                      <span>Fork</span>
                    </a>
                    <a
                      href={`${GITHUB_REPO_URL}/issues`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-background border border-border text-xs sm:text-sm font-medium hover:bg-accent transition-colors"
                    >
                      <span>反馈建议</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
