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
import { Sidebar, X } from 'lucide-react';
import FloatingBall from './FloatingBall';

/**
 * 移动端侧边栏共享协调器
 * 当页面同时存在多个 StickySidebar（例如布局左导航 + 话题右栏）时，
 * 统一由单个 FloatingBall + 单个 Drawer 托管，避免出现多个悬浮球重叠；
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

function setDrawerOpen(open) {
  if (storeState.open === open) return;
  storeState = { ...storeState, open };
  emitStore();
}

function openDrawer() {
  setDrawerOpen(true);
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
 * 自定义 useMediaQuery hook
 * 使用 useSyncExternalStore 确保 SSR 和客户端状态一致
 * @param {string} query - CSS 媒体查询字符串
 * @returns {boolean} - 是否匹配媒体查询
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
      // 如果 matchMedia 不支持，默认返回 true（桌面端行为）
      return true;
    }
  };

  // SSR 时返回 true，确保服务端渲染桌面版本
  const getServerSnapshot = () => true;

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/**
 * 粘性侧边栏组件
 * 桌面端（≥1024px）渲染为 sticky aside；
 * 移动端（<1024px）自动注册到共享的悬浮球 + 抽屉宿主中。
 *
 * @param {Object} props
 * @param {React.ReactNode} props.children - 侧边栏内容
 * @param {string} [props.className] - 自定义样式
 * @param {string} [props.title='侧边栏'] - 多侧边栏共存时的移动端抽屉标签名
 * @param {number} [props.priority=0] - 移动端多侧边栏共存时的排序与默认选中优先级（越大越优先）
 */
export default function StickySidebar({
  children,
  className,
  title = '侧边栏',
  priority = 0,
}) {
  const id = useId();
  // 使用改进的 useMediaQuery hook，SSR 时返回 true（桌面端）
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const store = useSyncExternalStore(
    subscribeStore,
    getStoreSnapshot,
    getServerStoreSnapshot
  );

  // 移动端注册到共享协调器，桌面端或卸载时自动注销
  useEffect(() => {
    if (isDesktop) return undefined;
    registerSidebar(id, title, priority);
    return () => {
      unregisterSidebar(id);
    };
    // 仅在挂载/切换端时注册注销，元数据变化由下方 effect 同步
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, isDesktop]);

  useEffect(() => {
    if (isDesktop) return;
    updateSidebar(id, title, priority);
  }, [id, isDesktop, title, priority]);

  // 桌面端：直接渲染 sticky 侧栏（top 偏移默认 --header-offset，可被传入 className 覆盖）
  if (isDesktop) {
    return (
      <aside className={cn('sticky top-[var(--header-offset)]', className)}>
        {children}
      </aside>
    );
  }

  // 最早注册的实例作为宿主渲染唯一的 FloatingBall 和 Drawer（布局导航切换页面时位置不重置）
  const isHost = store.entries[0]?.id === id;
  const sortedEntries = sortEntries(store.entries);
  const effectiveActiveId = store.activeId ?? sortedEntries[0]?.id ?? null;
  const isActive = effectiveActiveId === id;

  return (
    <>
      {isHost && (
        <>
          {/* 悬浮球 - 全局仅宿主挂载一个，保持位置状态 */}
          <FloatingBall onClick={openDrawer}>
            <Sidebar className="h-5 w-5" />
          </FloatingBall>

          <Drawer direction="left" open={store.open} onOpenChange={setDrawerOpen}>
            <DrawerContent className="right-2 top-2 bottom-2 outline-none w-[310px]">
              <DrawerHeader
                className={cn(
                  'flex-row items-center gap-2 pb-2',
                  sortedEntries.length > 1 ? 'justify-between' : 'justify-end'
                )}
              >
                <DrawerTitle className="sr-only">
                  {sortedEntries[0]?.title || '侧边栏'}
                </DrawerTitle>

                {sortedEntries.length > 1 && (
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
                )}

                <DrawerClose asChild>
                  <button
                    type="button"
                    aria-label="关闭侧边栏"
                    className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </DrawerClose>
              </DrawerHeader>

              {/* Portal 插槽：各 StickySidebar 将内容渲染到此容器，保留各自的 React Context */}
              <div ref={setSlotEl} className="flex-1 min-h-0 flex flex-col" />
            </DrawerContent>
          </Drawer>
        </>
      )}

      {/* 移动端覆盖样式：flex-1 + min-h-0 让内容区在抽屉内可纵向滚动 */}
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
                setDrawerOpen(false);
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

