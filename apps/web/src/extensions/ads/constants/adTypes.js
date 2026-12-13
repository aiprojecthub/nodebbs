import { Image, Code, FileCode } from 'lucide-react';

// 广告类型配置
export const AD_TYPES = {
  image: {
    label: '图片广告',
    icon: Image,
    color: 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300',
    contentLabel: '广告图片',
    contentPlaceholder: '或手动输入图片 URL，如 https://example.com/ad-banner.jpg',
    contentDescription: '',
  },
  html: {
    label: 'HTML 广告',
    icon: Code,
    color: 'bg-green-100 text-green-800 dark:bg-green-950/60 dark:text-green-300',
    contentLabel: 'HTML 代码',
    contentPlaceholder: '<div class="ad-banner">...</div>',
    contentDescription: '支持自定义 HTML 片段，将直接渲染到广告位容器中',
  },
  script: {
    label: '脚本广告',
    icon: FileCode,
    color: 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300',
    contentLabel: '脚本代码',
    contentPlaceholder: '<script async src="..."></script>',
    contentDescription: '支持第三方广告脚本标签，页面加载时将自动注入执行',
  },
};
