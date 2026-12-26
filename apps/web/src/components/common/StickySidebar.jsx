'use client';

import React, { useId, useEffect, useSyncExternalStore, useCallback } from 'react';
import { createPortal } from 'react-dom';

import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import { cn } from '@/lib/utils';
import {
  BIDIRECTIONAL_STICKY_CLASS,
  useBidirectionalSticky,
} from '@/hooks/useBidirectionalSticky';
import { X } from 'lucide-react';
import { DrawerAppearanceFooter } from '@/components/common/ThemeSwitcher';

/**
 * 移动端侧边栏共享协调器
 * 当页面存在一个或多个 StickySidebar（如主导航 NavSidebar、话题右栏 TopicSidebar、个人中心 ProfileSidebar）时，
 * 统一托管到单个左侧 Drawer，并由顶栏 Header 汉堡按钮统一唤起（彻底消除悬浮球与顶栏菜单双导航冲突）；
 * 各侧边栏通过 Portal 保持在各自的 React Context 树内。
 */
const SERVER_STORE_SNAPSHOT = Object.freeze({
  entries: [],
  open: false,
  activeId: null,
  slotEl: null,
});

let nextSeq = 1;
let storeState = {
  entries: [],
  open: false,
  activeId: null,
  slotEl: null,
};
const storeListeners = new Set();

function emitStore() {
  storeListeners.forEach((listener) => listener());
}

function subscribeStore(listener) {
  storeListeners.add(listener);
  return () => storeListeners.delete(listener);
}

function getStoreSnapshot() {
  return storeState;
}

function getServerStoreSnapshot() {
  return SERVER_STORE_SNAPSHOT;
}

function sortEntries(entries) {
  return [...entries].sort((a, b) => b.priority - a.priority || b.seq - a.seq);
}

function pickDefaultActiveId(entries) {
  if (entries.length === 0) return null;
  return sortEntries(entries)[0].id;
}

function registerSidebar(id, title, priority) {
  if (storeState.entries.some((entry) => entry.id === id)) return;
  const entries = [...storeState.entries, { id, title, priority, seq: nextSeq++ }];
  storeState = {
    ...storeState,
    entries,
    activeId: pickDefaultActiveId(entries),
  };
  emitStore();
}

function updateSidebar(id, title, priority) {
  const current = storeState.entries.find((entry) => entry.id === id);
  if (!current || (current.title === title && current.priority === priority)) return;
  const entries = storeState.entries.map((entry) =>
    entry.id === id ? { ...entry, title, priority } : entry
  );
  storeState = {
    ...storeState,
    entries,
  };
  emitStore();
}

function unregisterSidebar(id) {
  const entries = storeState.entries.filter((entry) => entry.id !== id);
  if (entries.length === storeState.entries.length) return;
  const stillHasActive = entries.some((entry) => entry.id === storeState.activeId);
  storeState = {
    ...storeState,
    entries,
    open: entries.length === 0 ? false : storeState.open,
    activeId: stillHasActive ? storeState.activeId : pickDefaultActiveId(entries),
    slotEl: entries.length === 0 ? null : storeState.slotEl,
  };
  emitStore();
}

export function setMobileSidebarDrawerOpen(open) {
  if (storeState.open === open) return;
  storeState = { ...storeState, open };
  emitStore();
}

export function openMobileSidebarDrawer() {
  setMobileSidebarDrawerOpen(true);
}

function setActiveSidebar(id) {
  if (storeState.activeId === id) return;
  storeState = { ...storeState, activeId: id };
  emitStore();
}

function setSlotEl(el) {
  if (storeState.slotEl === el) return;
  storeState = { ...storeState, slotEl: el };
  emitStore();
}

/**
 * 供 Header 等外部触发器读取移动端共享侧栏抽屉状态
 */
export function useMobileSidebarState() {
  const store = useSyncExternalStore(
    subscribeStore,
    getStoreSnapshot,
    getServerStoreSnapshot
  );
  return {
    hasSidebar: store.entries.length > 0,
    open: store.open,
    entriesCount: store.entries.length,
  };
}

/**
 * 自定义 useMediaQuery hook
 * 使用 useSyncExternalStore 确保 SSR 和客户端状态一致
 */
function useMediaQuery(query) {
  const subscribe = useCallback(
    (callback) => {
      const mediaQuery = window.matchMedia(query);
      mediaQuery.addEventListener('change', callback);
      return () => mediaQuery.removeEventListener('change', callback);
    },
    [query]
  );

  const getSnapshot = () => {
    try {
      return window.matchMedia(query).matches;
    } catch {
      return true;
    }
  };

  const getServerSnapshot = () => true;

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/**
 * 粘性侧边栏组件
 * 桌面端（≥1024px）渲染为双向粘性跟随的 sticky aside（无内部滚动条）；
 * 移动端（<1024px）自动注册到共享左侧 Drawer，由 Header 汉堡菜单统一触发。
 */
export default function StickySidebar({
  children,
  className,
  title = '侧边栏',
  priority = 0,
}) {
  const id = useId();
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const desktopSidebarRef = useBidirectionalSticky({ enabled: isDesktop });
  const store = useSyncExternalStore(
    subscribeStore,
    getStoreSnapshot,
    getServerStoreSnapshot
  );

  useEffect(() => {
    if (isDesktop) return undefined;
    registerSidebar(id, title, priority);
    return () => {
      unregisterSidebar(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, isDesktop]);

  useEffect(() => {
    if (isDesktop) return;
    updateSidebar(id, title, priority);
  }, [id, isDesktop, title, priority]);

  if (isDesktop) {
    return (
      <aside
        ref={desktopSidebarRef}
        className={cn(BIDIRECTIONAL_STICKY_CLASS, className)}
      >
        {children}
      </aside>
    );
  }

  const isHost = store.entries[0]?.id === id;
  const sortedEntries = sortEntries(store.entries);
  const effectiveActiveId = store.activeId ?? sortedEntries[0]?.id ?? null;
  const isActive = effectiveActiveId === id;

  return (
    <>
      {isHost && (
        <Drawer
          direction="left"
          open={store.open}
          onOpenChange={setMobileSidebarDrawerOpen}
          noBodyStyles
        >
          <DrawerContent className="outline-none w-[280px] max-w-[82vw] p-0">
            <DrawerHeader className="flex-row items-center justify-between gap-2 pb-2 border-b border-border/60">
              {sortedEntries.length > 1 ? (
                <>
                  <DrawerTitle className="sr-only">
                    {sortedEntries[0]?.title || '导航菜单'}
                  </DrawerTitle>
                  <div
                    role="tablist"
                    className="inline-flex items-center rounded-lg bg-muted p-[3px]"
                  >
                    {sortedEntries.map((entry) => {
                      const selected = entry.id === effectiveActiveId;
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          onClick={() => setActiveSidebar(entry.id)}
                          className={cn(
                            'px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer',
                            selected
                              ? 'bg-background text-foreground shadow-sm'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                        >
                          {entry.title}
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                <DrawerTitle className="text-sm font-semibold text-foreground">
                  {sortedEntries[0]?.title || '导航'}
                </DrawerTitle>
              )}

              <DrawerClose asChild>
                <button
                  type="button"
                  aria-label="关闭导航抽屉"
                  className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </DrawerClose>
            </DrawerHeader>

            {/* Portal 插槽：各 StickySidebar 将内容渲染到此容器，保留各自的 React Context */}
            <div ref={setSlotEl} className="flex-1 min-h-0 flex flex-col" />

            <DrawerAppearanceFooter />
          </DrawerContent>
        </Drawer>
      )}

      {store.slotEl &&
        createPortal(
          <div
            className={cn(
              className,
              'flex-1 min-h-0 p-4 overflow-y-auto',
              !isActive && 'hidden'
            )}
            onClick={(e) => {
              const link = e.target.closest('a');
              if (link) {
                setMobileSidebarDrawerOpen(false);
              }
            }}
          >
            {children}
          </div>,
          store.slotEl
        )}
    </>
  );
}
