'use client';

import { useState, useCallback, useRef, useEffect, useId } from 'react';
import { ImageOff, ZoomIn } from 'lucide-react';
import { useImagePreview } from '@/components/common/ImagePreview/ImagePreviewContext';
import { getImageUrl, isLocalImage } from '@/utils/image';
import { cn } from '@/lib/utils';

/**
 * 内容图片组件 - 支持缩略图和点击放大
 * 用于 MarkdownRender 中的图片展示
 */
const THUMBNAIL_MAX_SIZE = 1024;
const MIN_ZOOM_THRESHOLD = 120;
export function ContentImage({ src, alt, className, style, ...props }) {
  const [thumbnailFailed, setThumbnailFailed] = useState(false);
  const [originalFailed, setOriginalFailed] = useState(false);
  const [isZoomable, setIsZoomable] = useState(false);
  const imgRef = useRef(null);
  const spanRef = useRef(null);
  const id = useId();
  const { register, unregister, openPreview } = useImagePreview();

  // 判断是否是本站可处理的图片
  const isLocal = isLocalImage(src);

  // 生成缩略图 URL（仅本站图片）
  const thumbnailUrl = isLocal
    ? getImageUrl(src, `fit_inside,f_webp,s_${THUMBNAIL_MAX_SIZE}x${THUMBNAIL_MAX_SIZE}`)
    : src;

  // 原图 URL
  const originalUrl = src;

  // 缩略图加载失败时回退原图
  const displayUrl = thumbnailFailed ? originalUrl : thumbnailUrl;

  // src 变更时重置错误与放大状态
  useEffect(() => {
    setThumbnailFailed(false);
    setOriginalFailed(false);
    setIsZoomable(false);
  }, [src]);

  const handleImageClick = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    openPreview(id);
  }, [openPreview, id]);

  const handleImageError = useCallback(() => {
    if (isLocal && !thumbnailFailed) {
      setThumbnailFailed(true);
    } else {
      setOriginalFailed(true);
      setIsZoomable(false);
    }
  }, [isLocal, thumbnailFailed]);

  const checkZoomable = useCallback((img) => {
    const { naturalWidth, naturalHeight } = img;
    if (naturalWidth >= MIN_ZOOM_THRESHOLD || naturalHeight >= MIN_ZOOM_THRESHOLD) {
      setIsZoomable(true);
    }
  }, []);

  const handleImageLoad = useCallback((e) => {
    checkZoomable(e.currentTarget);
  }, [checkZoomable]);

  // 处理缓存图片与 SSR 水合前已加载失败（complete && naturalWidth === 0）的情况
  useEffect(() => {
    const img = imgRef.current;
    if (!img || !img.complete) return;
    if (img.naturalWidth > 0) {
      checkZoomable(img);
    } else {
      handleImageError();
    }
  }, [checkZoomable, handleImageError, displayUrl]);

  // 注册/注销图片到 Context
  useEffect(() => {
    if (isZoomable && spanRef.current) {
      register(id, originalUrl, alt, spanRef.current);
      return () => {
        unregister(id);
      };
    }
  }, [isZoomable, id, originalUrl, alt, register, unregister]);

  if (!src || src.trim() === '') {
    return null;
  }

  if (originalFailed) {
    return (
      <span className="not-prose inline-flex items-center gap-2 px-3 py-2 my-1 rounded-lg border border-dashed border-border bg-muted/40 text-xs text-muted-foreground">
        <ImageOff className="w-4 h-4 shrink-0 opacity-70" />
        <span className="wrap-break-word">{alt ? `图片加载失败：${alt}` : '图片加载失败'}</span>
      </span>
    );
  }

  const handleKeyDown = (e) => {
    if (!isZoomable) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleImageClick(e);
    }
  };

  return (
    <span
      ref={spanRef}
      role={isZoomable ? 'button' : undefined}
      tabIndex={isZoomable ? 0 : undefined}
      aria-label={isZoomable ? `放大查看图片${alt ? `：${alt}` : ''}` : undefined}
      className={cn(
        'not-prose inline-block relative my-1 align-middle',
        isZoomable && 'cursor-zoom-in group/image focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg',
      )}
      onClick={isZoomable ? handleImageClick : undefined}
      onKeyDown={isZoomable ? handleKeyDown : undefined}
      style={{
        maxWidth: `min(100%, ${THUMBNAIL_MAX_SIZE}px)`,
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={imgRef}
        src={displayUrl}
        alt={alt || ''}
        loading="lazy"
        onLoad={handleImageLoad}
        onError={handleImageError}
        {...props}
        className={cn(
          'block max-w-full h-auto rounded-lg border border-border/60 bg-muted/20',
          className,
        )}
        style={{
          maxHeight: 'min(70vh, 720px)',
          ...style,
        }}
      />
      {/* 放大图标提示 */}
      {isZoomable && (
        <span className="absolute bottom-2 right-2 flex items-center justify-center w-7 h-7 rounded-full bg-black/50 backdrop-blur-xs opacity-0 group-hover/image:opacity-100 transition-opacity duration-200 pointer-events-none">
          <ZoomIn className="w-3.5 h-3.5 text-white" />
        </span>
      )}
    </span>
  );
}

export default ContentImage;
