'use client';

import { useState, useCallback, useRef, useEffect, useId } from 'react';
import { ZoomIn } from 'lucide-react';
import { useImagePreview } from '@/components/common/ImagePreview/ImagePreviewContext';
import { getImageUrl, isLocalImage } from '@/utils/image';

/**
 * 内容图片组件 - 支持缩略图和点击放大
 * 用于 MarkdownRender 中的图片展示
 */
const THUMBNAIL_MAX_SIZE = 1024;
const MIN_ZOOM_THRESHOLD = 120;
export function ContentImage({ src, alt, ...props }) {
  const [imageError, setImageError] = useState(false);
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

  const handleImageClick = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    openPreview(id);
  }, [openPreview, id]);

  const handleImageError = useCallback(() => {
    setImageError(true);
  }, []);

  const checkZoomable = useCallback((img) => {
    const { naturalWidth, naturalHeight } = img;
    if (naturalWidth >= MIN_ZOOM_THRESHOLD || naturalHeight >= MIN_ZOOM_THRESHOLD) {
      setIsZoomable(true);
    }
  }, []);

  const handleImageLoad = useCallback((e) => {
    checkZoomable(e.currentTarget);
  }, [checkZoomable]);

  // 处理缓存图片的情况
  useEffect(() => {
    if (imgRef.current && imgRef.current.complete) {
      checkZoomable(imgRef.current);
    }
  }, [checkZoomable]);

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

  // 图片加载失败时显示原图
  const displayUrl = imageError ? originalUrl : thumbnailUrl;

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
      className={`inline-block relative ${isZoomable ? 'cursor-zoom-in group/image focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded' : ''} not-prose`}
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
        className="max-w-full h-auto rounded ring-1 ring-black/10 dark:ring-white/10"
        style={{
          maxHeight: `${THUMBNAIL_MAX_SIZE}px`,
        }}
        {...props}
      />
      {/* 放大图标提示 */}
      {isZoomable && (
        <span className="absolute bottom-2 right-2 flex items-center justify-center w-7 h-7 rounded-full bg-black/40 opacity-0 group-hover/image:opacity-100 transition-opacity duration-200">
          <ZoomIn className="w-3.5 h-3.5 text-white" />
        </span>
      )}
    </span>
  );
}

export default ContentImage;
