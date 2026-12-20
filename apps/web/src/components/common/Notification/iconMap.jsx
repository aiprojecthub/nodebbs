import {
  Bell,
  MessageCircle,
  MessageSquarePlus,
  ThumbsUp,
  AtSign,
  UserPlus,
  Gift,
  Coins,
  Medal,
  Trophy,
  CheckCheck,
  AlertCircle,
  ShieldAlert,
  Package,
  Crown,
} from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * 通用语义图标注册表（零业务概念，仅由服务端 display.icon 与 display.tone 驱动）
 */
const ICON_MAP = {
  bell: Bell,
  'message-circle': MessageCircle,
  'message-square-plus': MessageSquarePlus,
  'thumbs-up': ThumbsUp,
  'at-sign': AtSign,
  'user-plus': UserPlus,
  gift: Gift,
  coins: Coins,
  medal: Medal,
  trophy: Trophy,
  'check-circle': CheckCheck,
  'alert-circle': AlertCircle,
  'shield-alert': ShieldAlert,
  package: Package,
  crown: Crown,
};

const TONE_MAP = {
  primary: {
    icon: 'text-primary',
    badgeBg: 'bg-primary/10 text-primary',
  },
  info: {
    icon: 'text-blue-500',
    badgeBg: 'bg-blue-500/10 text-blue-500',
  },
  success: {
    icon: 'text-green-600 dark:text-green-500',
    badgeBg: 'bg-green-500/10 text-green-600 dark:text-green-500',
  },
  warning: {
    icon: 'text-amber-500',
    badgeBg: 'bg-amber-500/10 text-amber-500',
  },
  danger: {
    icon: 'text-red-500',
    badgeBg: 'bg-red-500/10 text-red-500',
  },
  purple: {
    icon: 'text-purple-500',
    badgeBg: 'bg-purple-500/10 text-purple-500',
  },
  pink: {
    icon: 'text-pink-500',
    badgeBg: 'bg-pink-500/10 text-pink-500',
  },
  muted: {
    icon: 'text-muted-foreground',
    badgeBg: 'bg-muted text-muted-foreground',
  },
};

export function getNotificationTone(tone) {
  return TONE_MAP[tone] || TONE_MAP.muted;
}

export function renderNotificationIcon(iconName, tone = 'muted', className = 'h-4 w-4') {
  const Icon = ICON_MAP[iconName] || Bell;
  const toneStyle = getNotificationTone(tone);
  return <Icon className={cn(className, toneStyle.icon)} />;
}
