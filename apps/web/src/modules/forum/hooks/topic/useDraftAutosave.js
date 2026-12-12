'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { draftApi } from '@/modules/forum/api';
import { useAuth } from '@/contexts/AuthContext';

const STORAGE_PREFIX = 'nodebbs_draft_v1:';

function buildPayload({ draftKey, draftType, topicId, data }) {
  return {
    draftKey,
    draftType,
    topicId: topicId ? Number(topicId) : null,
    title: data?.title ?? null,
    content: data?.content ?? '',
    categoryId: data?.categoryId ? Number(data.categoryId) : null,
    tags: Array.isArray(data?.tags) ? data.tags : null,
  };
}

function hasDraftContent(draft) {
  return Boolean(draft?.content?.trim() || draft?.title?.trim());
}

/**
 * 话题/回复双层草稿自动保存 Hook（本地 localStorage + 服务端 /api/drafts 跨设备同步）
 */
export function useDraftAutosave({
  draftKey,
  draftType = 'topic',
  topicId = null,
  enabled = true,
  data,
  onRestore,
}) {
  const { isAuthenticated } = useAuth();
  const [status, setStatus] = useState('idle'); // 'idle' | 'saving' | 'saved'
  const [restoredFromDraft, setRestoredFromDraft] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState(null);

  const lastSerializedRef = useRef('');
  const restoredSerializedRef = useRef('');
  const latestPayloadRef = useRef(null);
  const latestDataRef = useRef(data);
  latestDataRef.current = data;
  const userEditedRef = useRef(false);
  const onRestoreRef = useRef(onRestore);
  onRestoreRef.current = onRestore;

  const storageKey = `${STORAGE_PREFIX}${draftKey}`;
  const tagsKey = Array.isArray(data?.tags) ? data.tags.join(',') : '';

  // 1. 挂载或 draftKey 变化时恢复草稿（严格模式安全：只要当前表单为空且用户未手动输入即恢复）
  useEffect(() => {
    if (!enabled || !draftKey) return;

    let localDraft = null;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) localDraft = JSON.parse(raw);
    } catch {
      localDraft = null;
    }

    const applyDraft = (draft) => {
      if (!hasDraftContent(draft)) return false;
      const normalized = buildPayload({
        draftKey,
        draftType,
        topicId,
        data: {
          title: draft.title ?? '',
          content: draft.content ?? '',
          categoryId: draft.categoryId ?? '',
          tags: Array.isArray(draft.tags) ? draft.tags : [],
        },
      });
      const normalizedStr = JSON.stringify(normalized);
      lastSerializedRef.current = normalizedStr;
      restoredSerializedRef.current = normalizedStr;
      onRestoreRef.current?.(draft);
      setRestoredFromDraft(true);
      setStatus('saved');
      if (draft.updatedAt) setLastSavedAt(new Date(draft.updatedAt));
      return true;
    };

    // 先同步恢复本地草稿（只要表单当前仍为空且用户尚未手动输入）
    if (!userEditedRef.current && !hasDraftContent(latestDataRef.current)) {
      applyDraft(localDraft);
    }

    if (!isAuthenticated) return;

    // 登录用户再异步拉取服务端草稿，若服务端更新（或本地无草稿）则覆盖
    let cancelled = false;
    draftApi
      .get(draftKey)
      .then((res) => {
        if (cancelled || userEditedRef.current) return;
        const remote = res?.draft || null;
        if (!hasDraftContent(remote)) return;

        const localTime = localDraft?.updatedAt ? new Date(localDraft.updatedAt).getTime() : 0;
        const remoteTime = remote?.updatedAt ? new Date(remote.updatedAt).getTime() : 0;

        if (
          !hasDraftContent(localDraft) ||
          !hasDraftContent(latestDataRef.current) ||
          remoteTime > localTime
        ) {
          applyDraft(remote);
          try {
            localStorage.setItem(
              storageKey,
              JSON.stringify({ ...remote, updatedAt: remote.updatedAt || new Date().toISOString() })
            );
          } catch {
            // 忽略存储限制
          }
        }
      })
      .catch(() => {
        // 服务端接口不可用或表未迁移时，静默保留本地草稿
      });

    return () => {
      cancelled = true;
    };
  }, [enabled, draftKey, draftType, topicId, storageKey, isAuthenticated]);

  // 2. 防抖自动保存（本地 300ms，服务端 2000ms）
  useEffect(() => {
    if (!enabled || !draftKey) return;

    const payload = buildPayload({ draftKey, draftType, topicId, data: latestDataRef.current });
    latestPayloadRef.current = payload;

    const serialized = JSON.stringify(payload);
    if (serialized === restoredSerializedRef.current) {
      lastSerializedRef.current = serialized;
      return;
    }
    if (serialized === lastSerializedRef.current) return;

    if (!hasDraftContent(payload)) {
      const hadExistingDraft = Boolean(userEditedRef.current || restoredSerializedRef.current);
      lastSerializedRef.current = serialized;
      if (!hadExistingDraft) {
        return;
      }
      // 用户主动清空了曾有内容的草稿时，同步移除本地与服务端草稿，防止刷新后旧草稿复活
      restoredSerializedRef.current = '';
      userEditedRef.current = false;
      const clearTimer = setTimeout(() => {
        try {
          localStorage.removeItem(storageKey);
        } catch {
          // 忽略存储异常
        }
        setRestoredFromDraft(false);
        setLastSavedAt(null);
        setStatus('idle');
        if (isAuthenticated && draftKey) {
          draftApi.remove(draftKey).catch(() => {});
        }
      }, 300);
      return () => clearTimeout(clearTimer);
    }

    restoredSerializedRef.current = '';
    userEditedRef.current = true;

    const localTimer = setTimeout(() => {
      try {
        localStorage.setItem(
          storageKey,
          JSON.stringify({ ...payload, updatedAt: new Date().toISOString() })
        );
      } catch {
        // 忽略隐私模式或配额限制
      }
      lastSerializedRef.current = serialized;
      setLastSavedAt(new Date());
      setStatus('saved');
    }, 300);

    let serverTimer = null;
    if (isAuthenticated) {
      setStatus('saving');
      serverTimer = setTimeout(() => {
        draftApi
          .save(payload)
          .then(() => {
            setLastSavedAt(new Date());
            setStatus('saved');
          })
          .catch(() => {
            setStatus('saved');
          });
      }, 2000);
    }

    return () => {
      clearTimeout(localTimer);
      if (serverTimer) clearTimeout(serverTimer);
    };
  }, [
    enabled,
    draftKey,
    draftType,
    topicId,
    storageKey,
    isAuthenticated,
    data?.title,
    data?.content,
    data?.categoryId,
    tagsKey,
  ]);

  // 3. 页面刷新/离开前立即将未落盘的草稿同步写入 localStorage
  useEffect(() => {
    if (!enabled || !draftKey) return;
    const flushLocal = () => {
      const payload = latestPayloadRef.current;
      if (!payload || !hasDraftContent(payload)) return;
      try {
        localStorage.setItem(
          storageKey,
          JSON.stringify({ ...payload, updatedAt: new Date().toISOString() })
        );
      } catch {
        // ignore
      }
    };
    window.addEventListener('pagehide', flushLocal);
    window.addEventListener('beforeunload', flushLocal);
    return () => {
      window.removeEventListener('pagehide', flushLocal);
      window.removeEventListener('beforeunload', flushLocal);
    };
  }, [enabled, draftKey, storageKey]);

  // 4. 清除草稿（发布成功或用户主动丢弃）
  const clearDraft = useCallback(async () => {
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
    latestPayloadRef.current = null;
    lastSerializedRef.current = '';
    restoredSerializedRef.current = '';
    userEditedRef.current = false;
    setRestoredFromDraft(false);
    setStatus('idle');
    setLastSavedAt(null);
    if (isAuthenticated && draftKey) {
      await draftApi.remove(draftKey).catch(() => {});
    }
  }, [storageKey, isAuthenticated, draftKey]);

  return {
    draftStatus: status,
    restoredFromDraft,
    lastSavedAt,
    clearDraft,
  };
}
