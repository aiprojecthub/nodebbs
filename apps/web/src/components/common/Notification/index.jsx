/**
 * 站内通知通用 UI 组件组（零业务硬编码，完全消费服务端 display 契约）。
 * - NotificationPopover：顶栏通知弹层
 * - NotificationItem：统一单条渲染组件（compact / card 两种变体）
 * - renderNotificationIcon / getNotificationTone：通用语义图标与色调 helper
 */
export { default as NotificationPopover } from '@/components/common/Notification/NotificationPopover';
export {
  default as NotificationItem,
  resolveNotificationDisplay,
} from '@/components/common/Notification/NotificationItem';
export {
  renderNotificationIcon,
  getNotificationTone,
} from '@/components/common/Notification/iconMap';
