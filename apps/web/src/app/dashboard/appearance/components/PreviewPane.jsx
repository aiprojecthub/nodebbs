'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import {
  Monitor,
  Tablet,
  Smartphone,
  Sun,
  Moon,
  RotateCw,
  ExternalLink,
} from 'lucide-react';
import { THEME_PREVIEW_MESSAGE_TYPE, THEME_PREVIEW_READY_TYPE } from '@/lib/theme';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

const PREVIEW_ROUTES = [
  { value: '/', label: '论坛首页 (/)' },
  { value: '/categories', label: '全部版块 (/categories)' },
  { value: '/tags', label: '标签广场 (/tags)' },
  { value: '/rank', label: '排行榜 (/rank)' },
];

const VIEWPORTS = [
  { value: 'desktop', label: '桌面 (1440px)', icon: Monitor, width: 1440 },
  { value: 'tablet', label: '平板 (768px)', icon: Tablet, width: 768 },
  { value: 'mobile', label: '手机 (390px)', icon: Smartphone, width: 390 },
];

export default function PreviewPane({ draft, colorMode = 'light', onColorModeChange }) {
  const iframeRef = useRef(null);
  const canvasRef = useRef(null);
  const draftRef = useRef(draft);
  const [route, setRoute] = useState('/');
  const [viewport, setViewport] = useState('desktop');
  const [iframeKey, setIframeKey] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });

  draftRef.current = draft;

  // 监听预览画布尺寸，将 1440px 真实桌面视口等比缩放适配到分栏宽度，确保 xl 右侧栏完整可见
  useEffect(() => {
    const el = canvasRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      setCanvasSize((prev) =>
        Math.round(prev.width) === Math.round(rect.width) &&
        Math.round(prev.height) === Math.round(rect.height)
          ? prev
          : { width: rect.width, height: rect.height }
      );
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const pushPreviewState = useCallback(
    (nextConfig = draftRef.current, nextColorMode = colorMode) => {
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      try {
        win.postMessage(
          {
            type: THEME_PREVIEW_MESSAGE_TYPE,
            config: nextConfig,
            colorMode: nextColorMode,
          },
          window.location.origin
        );
      } catch {
        // 忽略 iframe 尚未挂载时的消息异常
      }
    },
    [colorMode]
  );

  // 草稿或亮/暗模式变化时实时推送到 iframe
  useEffect(() => {
    pushPreviewState(draft, colorMode);
  }, [draft, colorMode, pushPreviewState]);

  // 监听 iframe 内部加载 / 路由跳转后的就绪握手消息，立刻补推最新草稿
  useEffect(() => {
    const handleMessage = (event) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === THEME_PREVIEW_READY_TYPE) {
        setLoaded(true);
        pushPreviewState(draftRef.current, colorMode);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [colorMode, pushPreviewState]);

  const activeViewport = VIEWPORTS.find((v) => v.value === viewport) || VIEWPORTS[0];
  const iframeSrc = `${route}?theme_preview=1`;

  const isDesktop = viewport === 'desktop';
  const paddingX = isDesktop ? 0 : 24;
  const paddingY = isDesktop ? 0 : 24;
  const availWidth = Math.max(240, canvasSize.width - paddingX);
  const availHeight = Math.max(320, canvasSize.height - paddingY);
  const scale =
    canvasSize.width > 0 ? Math.min(1, availWidth / activeViewport.width) : 1;
  const stageWidth =
    canvasSize.width > 0 ? Math.floor(activeViewport.width * scale) : undefined;
  const stageHeight = canvasSize.height > 0 ? Math.floor(availHeight) : undefined;
  const iframeHeight =
    canvasSize.height > 0 ? Math.ceil(availHeight / scale) : undefined;
  const scalePercent = Math.round(scale * 100);

  return (
    <div className="flex flex-col rounded-xl border border-border bg-card overflow-hidden h-[calc(100vh-11.5rem)] min-h-[580px]">
      {/* 预览工具栏 */}
      <div className="px-3 py-2 border-b border-border bg-muted/30 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            实时预览
          </span>
          <Select
            value={route}
            onValueChange={(val) => {
              setLoaded(false);
              setRoute(val);
            }}
          >
            <SelectTrigger className="h-7 w-44 text-xs bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PREVIEW_ROUTES.map((r) => (
                <SelectItem key={r.value} value={r.value} className="text-xs">
                  {r.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-1">
          {/* 当前真实模拟视口与缩放比例 */}
          <span className="hidden 2xl:inline-flex items-center text-[11px] font-mono text-muted-foreground tabular-nums mr-1">
            {activeViewport.width}px{scalePercent < 100 ? ` · ${scalePercent}%` : ''}
          </span>

          {/* 视口切换 */}
          <div className="inline-flex items-center rounded-md border border-border bg-background p-0.5">
            {VIEWPORTS.map((vp) => {
              const Icon = vp.icon;
              const active = viewport === vp.value;
              return (
                <button
                  key={vp.value}
                  type="button"
                  title={vp.label}
                  aria-label={`切换到${vp.label}视口`}
                  onClick={() => setViewport(vp.value)}
                  className={cn(
                    'h-6 w-7 inline-flex items-center justify-center rounded-xs transition-colors cursor-pointer',
                    active
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              );
            })}
          </div>

          {/* 浅/深预览模式 */}
          <div className="inline-flex items-center rounded-md border border-border bg-background p-0.5 ml-1">
            <button
              type="button"
              title="浅色预览"
              aria-label="浅色预览"
              onClick={() => onColorModeChange?.('light')}
              className={cn(
                'h-6 w-7 inline-flex items-center justify-center rounded-xs transition-colors cursor-pointer',
                colorMode === 'light'
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Sun className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="深色预览"
              aria-label="深色预览"
              onClick={() => onColorModeChange?.('dark')}
              className={cn(
                'h-6 w-7 inline-flex items-center justify-center rounded-xs transition-colors cursor-pointer',
                colorMode === 'dark'
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Moon className="w-3.5 h-3.5" />
            </button>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            title="刷新预览"
            aria-label="刷新预览"
            onClick={() => {
              setLoaded(false);
              setIframeKey((k) => k + 1);
            }}
            className="h-7 w-7 ml-0.5"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </Button>

          <Button
            asChild
            variant="ghost"
            size="icon"
            title="新标签页打开前台"
            aria-label="新标签页打开前台"
            className="h-7 w-7"
          >
            <a href={route} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </Button>
        </div>
      </div>

      {/* iframe 画布区：按真实设备宽度渲染并等比适配，保证桌面端 xl 右侧栏正常展示 */}
      <div
        ref={canvasRef}
        className="flex-1 bg-muted/40 overflow-hidden flex items-center justify-center relative"
      >
        {!loaded && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-background/70 backdrop-blur-[1px] text-xs text-muted-foreground pointer-events-none">
            正在加载前台实时预览...
          </div>
        )}
        <div
          className={cn(
            'relative overflow-hidden bg-background shrink-0',
            !isDesktop && 'rounded-xl border border-border shadow-md'
          )}
          style={{
            width: stageWidth ? `${stageWidth}px` : '100%',
            height: stageHeight ? `${stageHeight}px` : '100%',
          }}
        >
          <iframe
            key={`${route}-${iframeKey}`}
            ref={iframeRef}
            src={iframeSrc}
            title="NodeBBS 前台主题实时预览"
            onLoad={() => {
              setLoaded(true);
              pushPreviewState(draftRef.current, colorMode);
            }}
            className="border-0 bg-background block"
            style={{
              width: `${activeViewport.width}px`,
              height: iframeHeight ? `${iframeHeight}px` : '100%',
              transform: scale < 1 ? `scale(${scale})` : undefined,
              transformOrigin: 'top left',
            }}
          />
        </div>
      </div>
    </div>
  );
}
