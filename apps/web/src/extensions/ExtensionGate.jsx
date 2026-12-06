import { notFound } from 'next/navigation';
import { isExtensionEnabled } from '@/extensions';

/**
 * 扩展路由守卫（用于包裹 Next.js App Router 薄壳页面）
 *
 * 当扩展未在 extensions/index.js 中启用时，自动触发 404（或渲染 fallback），
 * 确保停用扩展后直接访问 URL 也不会泄露页面或触发异常请求。
 *
 * @param {object} props
 * @param {string} props.id - 扩展 id
 * @param {React.ReactNode} [props.fallback] - 自定义降级 UI（不传则触发 Next.js notFound()）
 * @param {React.ReactNode} props.children
 */
export function ExtensionGate({ id, fallback, children }) {
  if (!isExtensionEnabled(id)) {
    if (fallback !== undefined) {
      return fallback;
    }
    notFound();
  }

  return children;
}
