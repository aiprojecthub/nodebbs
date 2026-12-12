export default function SidebarGroupLoading() {
  return (
    <div className="space-y-4 animate-pulse" aria-busy="true" aria-label="内容加载中">
      {/* 顶部工具条骨架 */}
      <div className="flex items-center justify-between gap-3 mb-4">
        <div className="h-9 w-64 rounded-lg bg-muted" />
        <div className="hidden sm:block h-4 w-24 rounded bg-muted" />
      </div>

      {/* 主内容列表骨架（与统一 card-base + divide-y 容器对齐） */}
      <div className="card-base overflow-hidden divide-y divide-border/60">
        {Array.from({ length: 8 }).map((_, idx) => (
          <div
            key={idx}
            className="flex items-start gap-3.5 px-4 py-3.5"
          >
            <div className="h-8 w-8 rounded-full bg-muted shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0 space-y-2.5">
              <div className="h-4 w-4/5 rounded bg-muted" />
              <div className="flex items-center gap-2">
                <div className="h-3 w-16 rounded bg-muted" />
                <div className="h-3 w-20 rounded bg-muted" />
                <div className="h-3 w-24 rounded bg-muted" />
              </div>
            </div>
            <div className="hidden sm:flex items-center gap-3 shrink-0 pt-0.5">
              <div className="h-3.5 w-8 rounded bg-muted" />
              <div className="h-3.5 w-10 rounded bg-muted" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
