import { Eye } from 'lucide-react';

const TYPE_LABELS = {
  reply: '以下内容回复可见',
};

export default function ProtectedContentBlock({ type, children }) {
  const label = TYPE_LABELS[type] || '以下内容需要解锁';

  return (
    <div className="my-4 border border-border/80 rounded-lg overflow-hidden bg-card/50">
      <div className="not-prose flex items-center gap-2 px-4 py-2 bg-primary/[0.05] text-xs font-medium text-primary/90 border-b border-border/70">
        <Eye className="h-3.5 w-3.5 shrink-0" />
        <span>{label}</span>
      </div>
      <div className="px-4 py-3 *:first:mt-0 *:last:mb-0">
        {children}
      </div>
    </div>
  );
}
