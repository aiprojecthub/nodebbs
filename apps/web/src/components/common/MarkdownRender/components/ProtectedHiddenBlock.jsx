import { Lock } from 'lucide-react';

const TYPE_META = {
  reply: {
    title: '此处内容已隐藏',
    hint: '回复本话题后即可解锁查看',
  },
};

export default function ProtectedHiddenBlock({ type }) {
  const meta = TYPE_META[type] || {
    title: '此内容暂不可见',
    hint: '满足查看条件后即可解锁',
  };

  return (
    <div className="not-prose my-4 flex items-center gap-3 px-4 py-3.5 border border-dashed border-border rounded-lg bg-muted/30">
      <div className="h-9 w-9 rounded-full bg-muted flex items-center justify-center shrink-0">
        <Lock className="h-4 w-4 text-muted-foreground" />
      </div>
      <div className="min-w-0">
        <div className="text-sm font-medium text-foreground">{meta.title}</div>
        <div className="text-xs text-muted-foreground mt-0.5">{meta.hint}</div>
      </div>
    </div>
  );
}
