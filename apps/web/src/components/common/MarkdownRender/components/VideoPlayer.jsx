import { cn } from '@/lib/utils';

/**
 * 规范化来自 Markdown 指令的宽高属性（纯数字字符串自动补 px，避免 style.height 无单位失效）
 */
function normalizeDimension(value) {
  if (value === undefined || value === null) return undefined;
  const trimmed = String(value).trim();
  if (!trimmed) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return `${trimmed}px`;
  }
  return trimmed;
}

/**
 * 视频播放组件
 * 支持普通视频和主流平台嵌入（YouTube、Bilibili、抖音）
 */
export default function VideoPlayer({ src, title, width, height, ...rest }) {
  const normalizedWidth = normalizeDimension(width);
  const normalizedHeight = normalizeDimension(height);
  const hasExplicitHeight = Boolean(normalizedHeight);

  // 获取样式对象的辅助函数
  const getWrapperStyle = () => {
    const style = { maxWidth: '100%' };
    if (normalizedWidth) style.width = normalizedWidth;
    if (normalizedHeight) style.height = normalizedHeight;
    return style;
  };

  const embedWrapperClass = cn(
    'not-prose relative my-4 rounded-lg overflow-hidden border border-border/60 bg-muted/40',
    !hasExplicitHeight && 'aspect-video',
  );

  // 处理 YouTube
  const youtubeMatch = src?.match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?|shorts)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/);
  if (youtubeMatch) {
    return (
      <div className={embedWrapperClass} style={getWrapperStyle()}>
        <iframe
          width="100%"
          height="100%"
          src={`https://www.youtube.com/embed/${youtubeMatch[1]}`}
          title={title || 'YouTube video player'}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
          loading="lazy"
          className="absolute inset-0 w-full h-full border-0"
        />
      </div>
    );
  }

  // 处理抖音视频
  // 匹配: https://www.douyin.com/video/7364265076712312127
  const douyinMatch = src?.match(/douyin\.com\/video\/(\d+)/);
  if (douyinMatch) {
    return (
      <div className={embedWrapperClass} style={getWrapperStyle()}>
        <iframe
          width="100%"
          height="100%"
          src={`https://open.douyin.com/player/video?vid=${douyinMatch[1]}&autoplay=0`}
          title={title || 'Douyin video player'}
          allowFullScreen
          loading="lazy"
          className="absolute inset-0 w-full h-full border-0"
          referrerPolicy="unsafe-url"
        />
      </div>
    );
  }

  // 处理 Bilibili
  const biliMatch = src?.match(/bilibili\.com\/video\/(BV[0-9a-zA-Z]+)/);
  if (biliMatch) {
    return (
      <div className={embedWrapperClass} style={getWrapperStyle()}>
        <iframe
          width="100%"
          height="100%"
          src={`https://player.bilibili.com/player.html?bvid=${biliMatch[1]}&high_quality=1&danmaku=0`}
          title={title || 'Bilibili video player'}
          allowFullScreen
          loading="lazy"
          className="absolute inset-0 w-full h-full border-0"
          sandbox="allow-top-navigation allow-same-origin allow-forms allow-scripts allow-popups"
        />
      </div>
    );
  }

  // 默认视频标签
  return (
    <video
      controls
      className="not-prose block max-w-full rounded-lg border border-border/60 bg-black/90 my-4 h-auto"
      style={{
        width: normalizedWidth || '100%',
        ...(normalizedHeight ? { height: normalizedHeight } : {}),
      }}
      src={src}
      title={title}
      {...rest}
    >
      您的浏览器不支持视频播放。
    </video>
  );
}
