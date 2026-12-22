'use client';

import { useState, useMemo } from 'react';
import { AlertTriangle, Info } from 'lucide-react';
import { toast } from 'sonner';
import { FormDialog } from '@/components/common/FormDialog';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { moderationApi } from '@/lib/api';
import { clientExtensionRegistry } from '@/extensions/client';
import { cn } from '@/lib/utils';

const MIN_REASON_LENGTH = 10;
const MAX_REASON_LENGTH = 500;

const CONTENT_REPORT_PRESETS = [
  {
    key: 'spam',
    label: '垃圾广告',
    defaultReason: '涉嫌发布垃圾广告或违规推广引流内容',
  },
  {
    key: 'harassment',
    label: '人身攻击',
    defaultReason: '存在人身攻击、辱骂或不友善言论',
  },
  {
    key: 'illegal',
    label: '违法违规',
    defaultReason: '涉嫌发布违法违规、低俗或敏感不当内容',
  },
  {
    key: 'flood',
    label: '灌水刷屏',
    defaultReason: '存在恶意灌水、重复刷屏或无意义内容',
  },
  {
    key: 'misinfo',
    label: '虚假 / 侵权',
    defaultReason: '涉嫌传播虚假信息或抄袭侵犯他人权益',
  },
  {
    key: 'other',
    label: '其他原因',
    defaultReason: '',
    requireDetail: true,
  },
];

const USER_REPORT_PRESETS = [
  {
    key: 'spam',
    label: '垃圾广告',
    defaultReason: '该用户涉嫌发布垃圾广告或恶意营销引流',
  },
  {
    key: 'harassment',
    label: '恶意骚扰',
    defaultReason: '该用户存在人身攻击、辱骂或恶意骚扰行为',
  },
  {
    key: 'impersonation',
    label: '冒充他人',
    defaultReason: '该用户涉嫌冒充他人身份或使用虚假信息',
  },
  {
    key: 'profile',
    label: '资料违规',
    defaultReason: '该用户的头像、昵称或个人简介包含违规内容',
  },
  {
    key: 'flood',
    label: '恶意刷屏',
    defaultReason: '该用户存在持续灌水、刷屏等破坏社区秩序行为',
  },
  {
    key: 'other',
    label: '其他原因',
    defaultReason: '',
    requireDetail: true,
  },
];

function getTypeText(reportType) {
  switch (reportType) {
    case 'topic':
      return '话题';
    case 'post':
      return '回复';
    case 'user':
      return '用户';
    default:
      return clientExtensionRegistry.getReportTarget(reportType)?.label || '内容';
  }
}

export default function ReportDialog({
  open,
  onOpenChange,
  reportType,
  targetId,
  targetTitle,
}) {
  const [selectedPresetKey, setSelectedPresetKey] = useState('');
  const [detail, setDetail] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const typeText = getTypeText(reportType);
  const presets = reportType === 'user' ? USER_REPORT_PRESETS : CONTENT_REPORT_PRESETS;

  const selectedPreset = useMemo(
    () => presets.find((item) => item.key === selectedPresetKey) || null,
    [presets, selectedPresetKey]
  );

  // 避免调用方传入如「回复 #3」时与左侧类型徽章重复
  const displayTargetTitle = useMemo(() => {
    if (!targetTitle) return '';
    const trimmed = String(targetTitle).trim();
    const prefixRegex = new RegExp(`^${typeText}[：:\\s]+`);
    return trimmed.replace(prefixRegex, '') || trimmed;
  }, [targetTitle, typeText]);

  const prefixText = selectedPreset ? `【${selectedPreset.label}】` : '';
  const maxDetailLength = MAX_REASON_LENGTH - prefixText.length;

  // 组合提交给后端的举报原因
  const finalReason = useMemo(() => {
    const trimmedDetail = detail.trim();
    if (selectedPreset) {
      if (selectedPreset.requireDetail) {
        return trimmedDetail ? `${prefixText}${trimmedDetail}` : '';
      }
      if (!trimmedDetail) {
        return `${prefixText}${selectedPreset.defaultReason}`;
      }
      const combined = `${prefixText}${trimmedDetail}`;
      if (combined.length >= MIN_REASON_LENGTH) {
        return combined;
      }
      return `${prefixText}${selectedPreset.defaultReason}；补充：${trimmedDetail}`;
    }
    return trimmedDetail;
  }, [detail, prefixText, selectedPreset]);

  const isDetailRequired = !selectedPreset || Boolean(selectedPreset.requireDetail);
  const effectiveLength = detail.trim().length;
  const remainingChars = Math.max(0, MIN_REASON_LENGTH - effectiveLength);
  const canSubmit =
    !submitting &&
    (isDetailRequired
      ? effectiveLength >= MIN_REASON_LENGTH
      : finalReason.length >= MIN_REASON_LENGTH);

  const resetForm = () => {
    setSelectedPresetKey('');
    setDetail('');
  };

  const handleOpenChange = (nextOpen) => {
    if (!nextOpen) {
      resetForm();
    }
    onOpenChange(nextOpen);
  };

  const handleSelectPreset = (preset) => {
    if (submitting) return;
    if (selectedPresetKey === preset.key) {
      setSelectedPresetKey('');
      return;
    }
    setSelectedPresetKey(preset.key);
    const nextPrefixLen = `【${preset.label}】`.length;
    const nextMax = MAX_REASON_LENGTH - nextPrefixLen;
    if (detail.length > nextMax) {
      setDetail((prev) => prev.slice(0, nextMax));
    }
  };

  const handleSubmit = async () => {
    if (finalReason.length < MIN_REASON_LENGTH) {
      toast.error(`请输入至少 ${MIN_REASON_LENGTH} 个字符的举报原因`);
      return;
    }

    setSubmitting(true);

    try {
      await moderationApi.createReport(reportType, targetId, finalReason);
      toast.success('举报提交成功，我们会尽快处理');
      resetForm();
      onOpenChange(false);
    } catch (err) {
      console.error('举报失败:', err);
      toast.error(err.message || '举报失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  const handleKeyDown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (canSubmit) {
        handleSubmit();
      }
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={
        <span className="inline-flex items-center gap-2">
          <AlertTriangle className="h-4.5 w-4.5 text-destructive shrink-0" />
          <span>举报{typeText}</span>
        </span>
      }
      description="选择常见原因或填写具体说明，审核团队会尽快核实处理"
      submitText="提交举报"
      onSubmit={handleSubmit}
      loading={submitting}
      submitClassName="bg-destructive text-white hover:bg-destructive/90"
      disabled={!canSubmit}
      maxWidth="sm:max-w-125"
    >
      <div className="space-y-4">
        {/* 举报对象预览 */}
        {displayTargetTitle && (
          <div className="flex items-start gap-2.5 rounded-lg border border-border/70 bg-muted/40 px-3 py-2.5 text-sm">
            <span className="shrink-0 rounded border border-border/60 bg-background px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
              {typeText}
            </span>
            <p className="min-w-0 flex-1 text-foreground/90 line-clamp-2 wrap-break-word leading-snug">
              {displayTargetTitle}
            </p>
          </div>
        )}

        {/* 快捷举报原因标签 */}
        <div className="space-y-2">
          <Label className="text-sm font-medium">举报类型</Label>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="快捷举报类型">
            {presets.map((preset) => {
              const isSelected = selectedPresetKey === preset.key;
              return (
                <button
                  key={preset.key}
                  type="button"
                  onClick={() => handleSelectPreset(preset)}
                  disabled={submitting}
                  aria-pressed={isSelected}
                  className={cn(
                    'rounded-md border px-2.5 py-1 text-xs transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-50',
                    isSelected
                      ? 'border-destructive/50 bg-destructive/10 text-destructive font-medium'
                      : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-accent-foreground'
                  )}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 详细说明输入框 */}
        <div className="space-y-2">
          <Label htmlFor="report-reason" className="text-sm font-medium">
            {isDetailRequired ? (
              <>
                举报原因
                <span className="text-destructive ml-0.5">*</span>
              </>
            ) : (
              <>
                补充说明
                <span className="text-xs font-normal text-muted-foreground ml-1">（可选）</span>
              </>
            )}
          </Label>
          <Textarea
            id="report-reason"
            placeholder={
              isDetailRequired
                ? `请详细说明举报原因（至少 ${MIN_REASON_LENGTH} 个字符）`
                : '可补充具体违规细节，帮助审核人员更快核实'
            }
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={submitting}
            className="min-h-24 max-h-48 resize-none overflow-y-auto"
            maxLength={maxDetailLength}
            autoFocus
          />
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              {isDetailRequired && remainingChars > 0
                ? effectiveLength > 0
                  ? `还需输入 ${remainingChars} 个字符`
                  : `至少 ${MIN_REASON_LENGTH} 个字符，Ctrl/⌘ + Enter 快速提交`
                : '按 Ctrl/⌘ + Enter 快速提交'}
            </span>
            <span className="tabular-nums shrink-0">
              {detail.length}/{maxDetailLength}
            </span>
          </div>
        </div>

        {/* 轻量须知 */}
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground leading-relaxed">
          <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span>请如实提交举报，恶意或虚假举报将受到处罚；处理结果将在 24 小时内通过站内通知告知。</span>
        </p>
      </div>
    </FormDialog>
  );
}
