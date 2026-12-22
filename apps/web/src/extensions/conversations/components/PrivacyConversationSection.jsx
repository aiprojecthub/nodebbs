'use client';

import { useState, useEffect } from 'react';
import { MessageSquare, Loader2 } from 'lucide-react';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { conversationApi } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from 'sonner';

const PERMISSION_LABELS = {
  everyone: '所有已登录用户',
  existing_only: '仅已有会话',
  disabled: '禁用',
};

/**
 * 个人设置 -> 隐私设置插槽：站内信接收权限（与底座隐私表单完全解耦，变更即保存）
 */
export function PrivacyConversationSection() {
  const { user, refreshUser } = useAuth();
  const [permission, setPermission] = useState('everyone');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;

    conversationApi
      .getPreferences()
      .then((res) => {
        if (!cancelled && res?.permission) {
          setPermission(res.permission);
        }
      })
      .catch(() => {
        if (!cancelled && user?.messagePermission) {
          const fallback = ['everyone', 'existing_only', 'disabled'].includes(
            user.messagePermission
          )
            ? user.messagePermission
            : 'disabled';
          setPermission(fallback);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.id, user?.messagePermission]);

  const handleChange = async (nextValue) => {
    if (!nextValue || nextValue === permission || saving) return;

    const prevValue = permission;
    setPermission(nextValue);
    setSaving(true);

    try {
      await conversationApi.updatePreferences(nextValue);
      toast.success('站内信权限已更新');
      refreshUser?.();
    } catch (err) {
      setPermission(prevValue);
      console.error('更新站内信权限失败:', err);
      toast.error(err.message || '更新站内信权限失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card-base overflow-hidden">
      <div className="px-4 py-3 bg-muted/60 border-b border-border flex items-center justify-between">
        <h3 className="text-sm font-medium text-card-foreground">站内信隐私</h3>
        {saving && (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <Loader2 className="h-3 w-3 animate-spin" />
            保存中...
          </span>
        )}
      </div>
      <div className="p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center space-x-2 mb-1">
              <MessageSquare className="h-4 w-4 text-muted-foreground" />
              <Label className="text-sm font-medium text-card-foreground">
                站内信接收权限
              </Label>
            </div>
            <p className="text-xs text-muted-foreground">
              控制谁可以向你发起或发送站内信
            </p>
          </div>
          <Select
            value={permission}
            onValueChange={handleChange}
            disabled={loading || saving}
          >
            <SelectTrigger>
              <SelectValue placeholder="请选择">
                {PERMISSION_LABELS[permission] || '所有已登录用户'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent align="end">
              <SelectItem value="everyone">
                <div className="flex flex-col items-start">
                  <span className="font-medium">所有已登录用户</span>
                  <span className="text-xs text-muted-foreground">
                    任何正常登录用户都可以给你发站内信
                  </span>
                </div>
              </SelectItem>
              <SelectItem value="existing_only">
                <div className="flex flex-col items-start">
                  <span className="font-medium">仅已有会话</span>
                  <span className="text-xs text-muted-foreground">
                    拒绝陌生人发起新私信，但已有历史会话可继续回复
                  </span>
                </div>
              </SelectItem>
              <SelectItem value="disabled">
                <div className="flex flex-col items-start">
                  <span className="font-medium">禁用</span>
                  <span className="text-xs text-muted-foreground">
                    不接收任何普通用户的站内信
                  </span>
                </div>
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>
  );
}
