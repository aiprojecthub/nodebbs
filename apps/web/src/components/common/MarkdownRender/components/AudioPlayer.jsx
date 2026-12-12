/**
 * 音频播放组件
 * 支持普通音频和网易云音乐嵌入
 */
export default function AudioPlayer({ src, ...props }) {
  // 处理网易云音乐
  // 匹配: https://music.163.com/#/song?id=123456 或 https://music.163.com/song?id=123456
  const neteaseMatch = src?.match(/music\.163\.com\/.*[?&]id=(\d+)/);
  if (neteaseMatch) {
    return (
      <div
        className="not-prose my-4 rounded-lg overflow-hidden border border-border/60 bg-muted/30"
        style={{ width: props.width || '100%', maxWidth: '100%' }}
      >
        <iframe
          width="100%"
          height="86"
          src={`https://music.163.com/outchain/player?type=2&id=${neteaseMatch[1]}&auto=0&height=66`}
          title="Netease Cloud Music"
          sandbox="allow-scripts allow-same-origin allow-top-navigation-by-user-activation allow-popups"
          referrerPolicy="no-referrer"
          loading="lazy"
          className="block w-full border-0"
        />
      </div>
    );
  }

  // 默认音频标签
  return (
    <audio
      controls
      className="not-prose block w-full my-4"
      src={src}
      {...props}
    >
      您的浏览器不支持音频播放。
    </audio>
  );
}
