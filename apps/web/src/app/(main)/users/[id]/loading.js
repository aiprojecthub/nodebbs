export default function UserProfileLoading() {
  return (
    <div className="w-full min-w-0 animate-pulse" aria-busy="true" aria-label="用户主页加载中">
      {/* 身份头部骨架（与 UserProfileHeader 无卡片底边框布局 1:1 对齐） */}
      <header className="border-b border-border pb-7 mb-7">
        <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-start sm:gap-6">
          <div className="w-24 h-24 rounded-full bg-muted shrink-0" />

          <div className="flex-1 min-w-0 w-full space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex flex-col items-center sm:items-start space-y-2">
                <div className="h-8 sm:h-9 w-40 rounded-md bg-muted" />
                <div className="h-4 w-24 rounded bg-muted" />
              </div>
              <div className="flex items-center justify-center gap-2 shrink-0">
                <div className="h-9 w-24 rounded-md bg-muted" />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 pt-1 sm:justify-start">
              <div className="h-4 w-14 rounded bg-muted" />
              <div className="h-4 w-14 rounded bg-muted" />
              <div className="h-4 w-32 rounded bg-muted" />
            </div>

            <div className="max-w-2xl mx-auto sm:mx-0">
              <div className="h-4 w-2/3 mx-auto sm:mx-0 rounded bg-muted" />
            </div>
          </div>
        </div>
      </header>

      {/* 活动 Tab 与列表骨架（与 UserActivityTabs 对齐） */}
      <div className="space-y-4">
        <div className="h-9 w-56 rounded-lg bg-muted" />
        <div className="space-y-2.5">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div key={idx} className="card-base p-4">
              <div className="flex items-start gap-3">
                <div className="w-5 h-5 rounded-full bg-muted shrink-0 mt-1" />
                <div className="flex-1 min-w-0 space-y-2.5">
                  <div className="h-5 w-3/4 rounded bg-muted" />
                  <div className="flex items-center gap-3">
                    <div className="h-4 w-14 rounded bg-muted" />
                    <div className="h-3.5 w-16 rounded bg-muted" />
                    <div className="h-3.5 w-10 rounded bg-muted" />
                    <div className="h-3.5 w-10 rounded bg-muted" />
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
