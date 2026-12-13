import { Home, ChartBarBig, MessageCircle, Hash } from 'lucide-react';
import { isExtensionEnabled } from '@/extensions';

/**
 * 论坛主导航项（在顶部水平导航、左侧常驻导航与移动端降级抽屉间共享单一数据源）
 */
export const PRIMARY_NAV_ITEMS = [
  { href: '/', label: '首页', icon: Home, exact: true },
  { href: '/categories', label: '全部版块', icon: MessageCircle, exact: true },
  { href: '/tags', label: '标签广场', icon: Hash },
  ...(isExtensionEnabled('rewards')
    ? [{ href: '/rank', label: '排行榜', icon: ChartBarBig }]
    : []),
];
