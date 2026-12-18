'use client';

import { useState, useEffect } from 'react';
import { FormDialog } from '@/components/common/FormDialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { moderationApi } from '@/lib/api';
import { toast } from 'sonner';

const BAN_DURATION_OPTIONS = [
  { value: '60', label: '1 小时' },
  { value: '360', label: '6 小时' },
  { value: '1440', label: '1 天' },
  { value: '4320', label: '3 天' },
  { value: '10080', label: '7 天' },
  { value: '43200', label: '30 天' },
  { value: '129600', label: '90 天' },
  { value: '0', label: '永久' },
];

function isAdminTarget(user) {
  return Boolean(
    user?.role === 'admin' ||
      user?.userRoles?.some((r) => r.slug === 'admin') ||
      user?.displayRoles?.some((r) => r.slug === 'admin') ||
      user?.displayRole?.slug === 'admin'
  );
}

/**
 * 封禁用户弹窗（管理后台与用户主页共用）
 * @param {Object} props
 * @param {boolean} props.open
 * @param {(open: boolean) => void} props.onOpenChange
 * @param {Object} props.user - 目标用户对象，至少包含 id 和 username
 * @param {(userId: number, banInfo: { isBanned: boolean, bannedUntil: string|null, bannedReason: string|null }) => void} [props.onBanned]
 */
export function BanUserDialog({ open, onOpenChange, user, onBanned }) {
  const [form, setForm] = useState({ duration: 0, reason: '' });
  const [submitting, setSubmitting] = useState(false);

  // 每次重新打开或切换目标用户时重置表单，兼容常驻挂载与条件渲染
  useEffect(() => {
    if (open) {
      setForm({ duration: 0, reason: '' });
    }
  }, [open, user?.id]);

  const handleSubmit = async () => {
    if (!user?.id) return;
    setSubmitting(true);
    try {
      const trimmedReason = form.reason.trim();
      const res = await moderationApi.banUser(user.id, {
        duration: form.duration || null,
        reason: trimmedReason || null,
      });
      const durationOption = BAN_DURATION_OPTIONS.find(
        (opt) => opt.value === String(form.duration || 0)
      );
      const durationText = durationOption?.label || (form.duration ? `${form.duration} 分钟` : '永久');
      toast.success(`已封禁用户 ${user.username}（${durationText}）`);
      onBanned?.(user.id, {
        isBanned: true,
        bannedUntil: res?.bannedUntil ?? null,
        bannedReason: trimmedReason || null,
      });
      onOpenChange(false);
    } catch (err) {
      console.error('封禁失败:', err);
      toast.error(err.message || '封禁失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="封禁用户"
      description={
        <>
          封禁用户 &quot;{user?.username}&quot;，封禁后将无法发布内容或进行互动，仅可浏览
          {isAdminTarget(user) && (
            <>
              <br />
              <span className="text-amber-600 font-medium">
                注意：该用户是管理员，只有创始人可以封禁其他管理员。
              </span>
            </>
          )}
        </>
      }
      submitText="确认封禁"
      submitClassName="bg-destructive text-white hover:bg-destructive/90"
      onSubmit={handleSubmit}
      loading={submitting}
      maxWidth="sm:max-w-[450px]"
    >
      <div className="space-y-4 py-4">
        <div className="space-y-2">
          <Label htmlFor="banDuration">封禁时长</Label>
          <Select
            value={form.duration?.toString() || '0'}
            onValueChange={(value) => setForm({ ...form, duration: parseInt(value, 10) })}
            disabled={submitting}
          >
            <SelectTrigger id="banDuration">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BAN_DURATION_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="banReason">封禁原因（可选）</Label>
          <Textarea
            id="banReason"
            placeholder="请输入封禁原因..."
            value={form.reason}
            onChange={(e) => setForm({ ...form, reason: e.target.value })}
            disabled={submitting}
            rows={3}
          />
        </div>
      </div>
    </FormDialog>
  );
}

/**
 * 解封用户确认弹窗
 * @param {Object} props
 * @param {boolean} props.open
 * @param {(open: boolean) => void} props.onOpenChange
 * @param {Object} props.user - 目标用户对象，至少包含 id 和 username
 * @param {(userId: number) => void} [props.onUnbanned]
 */
export function UnbanUserDialog({ open, onOpenChange, user, onUnbanned }) {
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async () => {
    if (!user?.id) return;
    setSubmitting(true);
    try {
      await moderationApi.unbanUser(user.id);
      toast.success(`已解封用户 ${user.username}`);
      onUnbanned?.(user.id);
      onOpenChange(false);
    } catch (err) {
      console.error('解封失败:', err);
      toast.error(err.message || '解封失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="确认解封用户？"
      description={
        <>
          确定要解封用户 &quot;{user?.username}&quot; 吗？解封后该用户将恢复正常使用权限。
        </>
      }
      submitText="确认解封"
      onSubmit={handleSubmit}
      loading={submitting}
    />
  );
}
