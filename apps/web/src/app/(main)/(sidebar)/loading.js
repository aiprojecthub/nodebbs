export default function SidebarGroupLoading() {
  return (
    <div className="space-y-4 animate-pulse" aria-busy="true" aria-label="内容加载中">
      {/* 头部骨架 */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-5">
        <div className="space-y-2">
          <div className="h-7 w-36 rounded-md bg-muted" />
          <div className="h-4 w-56 rounded bg-muted" />
        </div>
        <div className="h-9 w-48 rounded-lg bg-muted" />
      </div>

      {/* 主内容列表骨架（右侧栏已由父级 layout 常驻渲染，此处无需重复占位） */}
      <div className="flex flex-col gap-2.5">
        {Array.from({ length: 7 }).map((_, idx) => (
          <div
            key={idx}
            className="card-base flex items-start gap-3.5 px-4 py-3.5"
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
