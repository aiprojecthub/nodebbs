'use client';

import { useState, useEffect } from 'react';
import Link from '@/components/common/Link';
import { Save, Loader2, Shield, MessageSquare, Clock, Ban, Info } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Loading } from '@/components/common/Loading';
import { conversationApi } from '@/lib/api';
import { useConversations } from '@/extensions/conversations/contexts/ConversationsContext';

const DEFAULT_FORM = {
  enabled: true,
  maxMessageLength: 2000,
  recallWindowSeconds: 120,
  rateLimitPerMinute: 20,
  dailyNewDirectLimit: 15,
  minAccountAgeHours: 0,
  blockedWordsText: '',
};

/**
 * 站内信（会话系统）管理后台风控与治理配置面板（通过 settingsTabs 注入 /dashboard/settings）
 */
export function ConversationsSettingsPanel() {
  const { refreshUnreadCount } = useConversations();
  const [form, setForm] = useState(DEFAULT_FORM);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    conversationApi
      .getAdminConfig()
      .then((data) => {
        if (cancelled || !data) return;
        setForm({
          enabled: Boolean(data.enabled),
          maxMessageLength: Number(data.maxMessageLength ?? 2000),
          recallWindowSeconds: Number(data.recallWindowSeconds ?? 120),
          rateLimitPerMinute: Number(data.rateLimitPerMinute ?? 20),
          dailyNewDirectLimit: Number(data.dailyNewDirectLimit ?? 15),
          minAccountAgeHours: Number(data.minAccountAgeHours ?? 0),
          blockedWordsText: Array.isArray(data.blockedWords)
            ? data.blockedWords.join('\n')
            : '',
        });
      })
      .catch((err) => {
        console.error('获取站内信配置失败:', err);
        toast.error(err.message || '获取站内信配置失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await conversationApi.updateAdminConfig({
        enabled: form.enabled,
        maxMessageLength: Number(form.maxMessageLength),
        recallWindowSeconds: Number(form.recallWindowSeconds),
        rateLimitPerMinute: Number(form.rateLimitPerMinute),
        dailyNewDirectLimit: Number(form.dailyNewDirectLimit),
        minAccountAgeHours: Number(form.minAccountAgeHours),
        blockedWords: form.blockedWordsText,
      });
      setForm({
        enabled: Boolean(updated.enabled),
        maxMessageLength: Number(updated.maxMessageLength),
        recallWindowSeconds: Number(updated.recallWindowSeconds),
        rateLimitPerMinute: Number(updated.rateLimitPerMinute),
        dailyNewDirectLimit: Number(updated.dailyNewDirectLimit),
        minAccountAgeHours: Number(updated.minAccountAgeHours),
        blockedWordsText: Array.isArray(updated.blockedWords)
          ? updated.blockedWords.join('\n')
          : '',
      });
      refreshUnreadCount({ force: true });
      toast.success('站内信治理配置已保存');
    } catch (err) {
      console.error('保存站内信配置失败:', err);
      toast.error(err.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <Loading text="加载站内信配置..." className="min-h-75" />;
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* 基础开关与消息限制 */}
      <div className="card-base overflow-hidden">
        <div className="px-4 py-3 bg-muted/60 border-b border-border flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-muted-foreground" />
          <h3 className="text-sm font-medium text-card-foreground">基础规则</h3>
        </div>
        <div className="p-4 sm:p-6 space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <Label htmlFor="conv-enabled" className="text-sm font-medium">
                允许发送站内信
              </Label>
              <p className="text-xs text-muted-foreground">
                关闭后普通用户将无法发送新消息，但仍可查阅已有历史记录（管理员不受限制）
              </p>
            </div>
            <Switch
              id="conv-enabled"
              checked={form.enabled}
              onCheckedChange={(checked) =>
                setForm((prev) => ({ ...prev, enabled: checked }))
              }
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-border/50">
            <div className="space-y-2">
              <Label htmlFor="conv-max-length">单条消息最大字数</Label>
              <Input
                id="conv-max-length"
                type="number"
                min={100}
                max={20000}
                value={form.maxMessageLength}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, maxMessageLength: e.target.value }))
                }
              />
              <p className="text-xs text-muted-foreground">允许范围 100 ~ 20000 字符</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="conv-recall-window">允许撤回时间窗（秒）</Label>
              <Input
                id="conv-recall-window"
                type="number"
                min={0}
                max={86400}
                value={form.recallWindowSeconds}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, recallWindowSeconds: e.target.value }))
                }
              />
              <p className="text-xs text-muted-foreground">默认 120 秒，设为 0 则关闭撤回功能</p>
            </div>
          </div>
        </div>
      </div>

      {/* 防骚扰频控与门槛 */}
      <div className="card-base overflow-hidden">
        <div className="px-4 py-3 bg-muted/60 border-b border-border flex items-center gap-2">
          <Shield className="h-4 w-4 text-muted-foreground" />
          <h3 className="text-sm font-medium text-card-foreground">防骚扰限流与配额（全站默认值）</h3>
        </div>
        <div className="p-4 sm:p-6 space-y-4">
          <div className="flex items-start gap-2.5 rounded-lg border border-border/70 bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
            <Info className="h-4 w-4 shrink-0 mt-0.5 text-primary" />
            <p className="leading-relaxed">
              以下限流、新建会话上限与账号冷却作为<strong>全站默认值</strong>生效。如需按角色或会员等级单独放宽/收紧，或关闭特定角色的发信/发起权，请前往{' '}
              <Link href="/dashboard/roles" className="text-primary font-medium hover:underline">
                角色与权限
              </Link>{' '}
              配置 <code className="text-[11px]">conversation.send</code>、
              <code className="text-[11px]">conversation.initiate</code> 与{' '}
              <code className="text-[11px]">conversation.bypass_privacy</code>（角色显式条件优先生效，多角色取最宽松值）。
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-2">
              <Label htmlFor="conv-rl-min">每分钟发送上限</Label>
              <Input
                id="conv-rl-min"
                type="number"
                min={0}
                max={600}
                value={form.rateLimitPerMinute}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, rateLimitPerMinute: e.target.value }))
                }
              />
              <p className="text-xs text-muted-foreground">单用户每分钟最多条数，0 为不限</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="conv-daily-new">每日新建陌生人会话上限</Label>
              <Input
                id="conv-daily-new"
                type="number"
                min={0}
                max={500}
                value={form.dailyNewDirectLimit}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, dailyNewDirectLimit: e.target.value }))
                }
              />
              <p className="text-xs text-muted-foreground">已有历史会话续聊不计入，0 为不限</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="conv-account-age" className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                新账号冷却（小时）
              </Label>
              <Input
                id="conv-account-age"
                type="number"
                min={0}
                max={8760}
                value={form.minAccountAgeHours}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, minAccountAgeHours: e.target.value }))
                }
              />
              <p className="text-xs text-muted-foreground">注册满指定小时后可发信，0 为不限</p>
            </div>
          </div>
        </div>
      </div>

      {/* 同步敏感词拦截 */}
      <div className="card-base overflow-hidden">
        <div className="px-4 py-3 bg-muted/60 border-b border-border flex items-center gap-2">
          <Ban className="h-4 w-4 text-muted-foreground" />
          <h3 className="text-sm font-medium text-card-foreground">同步敏感词拦截</h3>
        </div>
        <div className="p-4 sm:p-6 space-y-2">
          <Label htmlFor="conv-blocked-words">违禁词列表</Label>
          <Textarea
            id="conv-blocked-words"
            rows={6}
            placeholder="每行输入一个敏感词（或使用逗号分隔），命中时同步拦截发送，不进入人工预审队列"
            value={form.blockedWordsText}
            onChange={(e) =>
              setForm((prev) => ({ ...prev, blockedWordsText: e.target.value }))
            }
          />
          <p className="text-xs text-muted-foreground">
            大小写不敏感子串匹配，最多支持 1000 条词项；管理员发送消息不受限制。
          </p>
        </div>
      </div>

      <div className="flex justify-end">
        <Button type="submit" disabled={saving}>
          {saving ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              保存中...
            </>
          ) : (
            <>
              <Save className="h-4 w-4" />
              保存配置
            </>
          )}
        </Button>
      </div>
    </form>
  );
}
