'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FormDialog } from '@/components/common/FormDialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Lock,
  Flag,
  Edit,
  MoreHorizontal,
  Bell,
  BellRing,
  BellOff,
  Bookmark,
  Check,
  Clock,
  GitMerge,
  Loader2,
  Pin,
  Trash2,
} from 'lucide-react';
import ReportDialog from '@/components/common/ReportDialog';
import TopicForm from '@/modules/forum/components/topic/TopicForm';
import { useTopicActions } from '@/modules/forum/hooks/topic/useTopicActions';
import { confirm } from '@/components/common/ConfirmPopover';

const SUBSCRIPTION_LEVELS = [
  {
    value: 'watching',
    label: '关注',
    description: '所有新回复都会通知你',
    icon: BellRing,
  },
  {
    value: 'normal',
    label: '普通',
    description: '仅被 @提及 或回复你时通知',
    icon: Bell,
  },
  {
    value: 'muted',
    label: '免打扰',
    description: '静音本话题的全部通知',
    icon: BellOff,
  },
];

const SLOW_MODE_PRESETS = [
  { value: 0, label: '关闭慢速模式', desc: '恢复正常发言频率' },
  { value: 10, label: '10 秒', desc: '每 10 秒限回复 1 次' },
  { value: 30, label: '30 秒', desc: '每 30 秒限回复 1 次' },
  { value: 60, label: '1 分钟', desc: '每 1 分钟限回复 1 次' },
  { value: 300, label: '5 分钟', desc: '每 5 分钟限回复 1 次' },
  { value: 600, label: '10 分钟', desc: '每 10 分钟限回复 1 次' },
];

/**
 * 话题操作按钮组件（侧边栏与移动端共用）
 * 包含 3 级关注选择器 + 收藏按钮 + 更多操作菜单（编辑/置顶/慢速模式/合并/关闭/删除/举报）
 */
export default function TopicActions() {
  const {
    topic,
    isAuthenticated,
    openLoginDialog,
    isBanned,
    actionLoading,
    isEditDialogOpen,
    setIsEditDialogOpen,
    editLoading,
    handleEditTopic,
    slowModeLoading,
    handleSetSlowMode,
    mergeLoading,
    handleMergeTopic,
    reportDialogOpen,
    setReportDialogOpen,
    canPin,
    canPinGlobal,
    canClose,
    canEdit,
    canDelete,
    toggleBookmark,
    setSubscriptionLevel,
    toggleTopicStatus,
    setPinState,
    deleteTopic,
  } = useTopicActions();

  const [slowModeDialogOpen, setSlowModeDialogOpen] = useState(false);
  const [mergeDialogOpen, setMergeDialogOpen] = useState(false);
  const [targetTopicId, setTargetTopicId] = useState('');

  const rawLevel =
    topic.subscriptionLevel || (topic.isSubscribed ? 'watching' : 'normal');
  const currentLevel = rawLevel === 'tracking' ? 'normal' : rawLevel;
  const activeLevelMeta =
    SUBSCRIPTION_LEVELS.find((l) => l.value === currentLevel) || SUBSCRIPTION_LEVELS[1];
  const ActiveLevelIcon = activeLevelMeta.icon;

  const isHighlightedSub = currentLevel === 'watching';

  const handleMergeSubmit = async () => {
    const ok = await handleMergeTopic(targetTopicId.trim());
    if (ok) {
      setTargetTopicId('');
      setMergeDialogOpen(false);
    }
  };

  return (
    <>
      <div className="flex gap-2">
        {/* 3 级关注下拉选择器 */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className={`flex-1 ${
                isHighlightedSub
                  ? 'bg-primary/10 border-primary text-primary'
                  : currentLevel === 'muted'
                    ? 'text-muted-foreground'
                    : ''
              }`}
              disabled={actionLoading.subscribe || isBanned}
              onClick={(e) => {
                if (!isAuthenticated) {
                  e.preventDefault();
                  openLoginDialog();
                }
              }}
              title={
                isBanned
                  ? '账号已被封禁，无法修改关注状态'
                  : `当前：${activeLevelMeta.label}（${activeLevelMeta.description}）`
              }
            >
              {actionLoading.subscribe ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ActiveLevelIcon
                  className={`h-4 w-4 ${currentLevel === 'watching' ? 'fill-current' : ''}`}
                />
              )}
              <span className="text-xs">{activeLevelMeta.label}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            <DropdownMenuLabel className="text-xs text-muted-foreground font-normal">
              通知级别
            </DropdownMenuLabel>
            {SUBSCRIPTION_LEVELS.map((level) => {
              const Icon = level.icon;
              const isSelected = currentLevel === level.value;
              return (
                <DropdownMenuItem
                  key={level.value}
                  onClick={() => setSubscriptionLevel(level.value)}
                  className="items-start gap-2.5 py-2"
                >
                  <Icon
                    className={`h-4 w-4 mt-0.5 shrink-0 ${
                      isSelected ? 'text-primary' : 'text-muted-foreground'
                    }`}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-sm ${isSelected ? 'font-medium text-primary' : ''}`}>
                        {level.label}
                      </span>
                      {isSelected && <Check className="h-3.5 w-3.5 text-primary shrink-0" />}
                    </div>
                    <p className="text-xs text-muted-foreground leading-snug mt-0.5">
                      {level.description}
                    </p>
                  </div>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>

        <Button
          variant="outline"
          size="sm"
          className={`flex-1 ${topic.isBookmarked ? 'text-yellow-600' : ''}`}
          onClick={toggleBookmark}
          disabled={actionLoading.bookmark || isBanned}
          title={
            isBanned
              ? '账号已被封禁，无法收藏'
              : topic.isBookmarked
                ? '取消收藏'
                : '收藏话题'
          }
        >
          {actionLoading.bookmark ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Bookmark
              className={`h-4 w-4 ${topic.isBookmarked ? 'fill-current' : ''}`}
            />
          )}
          <span className="text-xs">{topic.isBookmarked ? '取消收藏' : '收藏'}</span>
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="w-9 px-0 shrink-0"
              disabled={isBanned}
              onClick={(e) => {
                if (!isAuthenticated) {
                  e.preventDefault();
                  openLoginDialog();
                }
              }}
              aria-label="更多话题操作"
              title={isBanned ? '账号已被封禁，无法进行此类操作' : '更多操作'}
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            {canEdit && (
              <DropdownMenuItem onClick={() => setIsEditDialogOpen(true)}>
                <Edit className="h-4 w-4" />
                编辑话题
              </DropdownMenuItem>
            )}
            {canPin && !topic.isPinned && (
              <>
                <DropdownMenuItem onClick={() => setPinState(true, 'category')}>
                  <Pin className="h-4 w-4" />
                  版块置顶
                </DropdownMenuItem>
                {canPinGlobal && (
                  <DropdownMenuItem onClick={() => setPinState(true, 'global')}>
                    <Pin className="h-4 w-4 text-primary" />
                    全站置顶
                  </DropdownMenuItem>
                )}
              </>
            )}
            {canPin && topic.isPinned && (
              <>
                {topic.pinScope === 'category' ? (
                  canPinGlobal && (
                    <DropdownMenuItem onClick={() => setPinState(true, 'global')}>
                      <Pin className="h-4 w-4 text-primary" />
                      切换为全站置顶
                    </DropdownMenuItem>
                  )
                ) : (
                  <DropdownMenuItem onClick={() => setPinState(true, 'category')}>
                    <Pin className="h-4 w-4" />
                    切换为版块置顶
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={() => setPinState(false)}>
                  <Pin className="h-4 w-4 fill-current" />
                  取消置顶
                </DropdownMenuItem>
              </>
            )}
            {canPin && (
              <DropdownMenuItem onClick={() => setSlowModeDialogOpen(true)}>
                <Clock className="h-4 w-4" />
                {topic.slowModeSeconds > 0
                  ? `慢速模式 (${topic.slowModeSeconds}s)`
                  : '设置慢速模式'}
              </DropdownMenuItem>
            )}
            {canPin && (
              <DropdownMenuItem onClick={() => setMergeDialogOpen(true)}>
                <GitMerge className="h-4 w-4" />
                合并到其他话题
              </DropdownMenuItem>
            )}
            {canClose && (
              <DropdownMenuItem onClick={toggleTopicStatus}>
                <Lock className="h-4 w-4" />
                {topic.isClosed ? '重新开启' : '关闭话题'}
              </DropdownMenuItem>
            )}
            {canDelete && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onClick={async (e) => {
                    const confirmed = await confirm(e, {
                      title: '确认删除话题',
                      description: '删除后话题将不再显示，此操作可以恢复。',
                      confirmText: '删除',
                      variant: 'destructive',
                    });
                    if (confirmed) {
                      deleteTopic();
                    }
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                  删除话题
                </DropdownMenuItem>
              </>
            )}
            {(canEdit || canPin || canClose || canDelete) && <DropdownMenuSeparator />}
            <DropdownMenuItem onClick={() => setReportDialogOpen(true)}>
              <Flag className="h-4 w-4" />
              举报话题
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* 编辑话题对话框 */}
      <FormDialog
        open={isEditDialogOpen}
        onOpenChange={setIsEditDialogOpen}
        title="编辑话题"
        description="修改话题的标题、内容和分类"
        maxWidth="sm:max-w-[95vw] lg:max-w-7xl"
        footer={null}
      >
        <TopicForm
          initialData={{
            id: topic.id,
            title: topic.pendingRevision?.title ?? topic.title,
            content: topic.pendingRevision?.content ?? topic.content,
            categoryId: topic.pendingRevision?.categoryId ?? topic.categoryId,
            tags:
              Array.isArray(topic.pendingRevision?.tags)
                ? topic.pendingRevision.tags
                : topic.tags?.map((tag) => tag.name) || [],
          }}
          onSubmit={handleEditTopic}
          onCancel={() => setIsEditDialogOpen(false)}
          isSubmitting={editLoading}
          submitButtonText="保存修改"
          isEditMode={true}
          stickyTop="lg:top-4"
        />
      </FormDialog>

      {/* 慢速模式配置对话框 */}
      <FormDialog
        open={slowModeDialogOpen}
        onOpenChange={setSlowModeDialogOpen}
        title="慢速模式"
        description="开启后普通成员在该话题下连续回复需满足时间间隔，版主与管理员不受限。"
        maxWidth="sm:max-w-md"
        footer={null}
      >
        <div className="space-y-1.5 py-1">
          {SLOW_MODE_PRESETS.map((preset) => {
            const isActive = (topic.slowModeSeconds || 0) === preset.value;
            return (
              <button
                key={preset.value}
                type="button"
                disabled={slowModeLoading}
                onClick={async () => {
                  await handleSetSlowMode(preset.value);
                  setSlowModeDialogOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg border text-left transition-colors ${
                  isActive
                    ? 'border-primary bg-primary/5 text-primary'
                    : 'border-border hover:bg-muted/60'
                }`}
              >
                <div>
                  <div className="text-sm font-medium">{preset.label}</div>
                  <div className="text-xs text-muted-foreground">{preset.desc}</div>
                </div>
                {isActive && <Check className="h-4 w-4 shrink-0 text-primary" />}
              </button>
            );
          })}
        </div>
      </FormDialog>

      {/* 合并话题对话框 */}
      <FormDialog
        open={mergeDialogOpen}
        onOpenChange={(open) => {
          setMergeDialogOpen(open);
          if (!open) setTargetTopicId('');
        }}
        title="合并到其他话题"
        description="将当前话题的所有内容与回复按时间顺序迁移到目标话题，并自动关闭当前话题。"
        submitText="确认合并"
        onSubmit={handleMergeSubmit}
        loading={mergeLoading}
        disabled={!targetTopicId.trim()}
        maxWidth="sm:max-w-md"
      >
        <div className="space-y-2 py-2">
          <Label htmlFor="merge-target-topic-id">目标话题 ID</Label>
          <Input
            id="merge-target-topic-id"
            type="number"
            min={1}
            placeholder="例如：123（可在目标话题 URL /topic/123 中查看）"
            value={targetTopicId}
            onChange={(e) => setTargetTopicId(e.target.value)}
            disabled={mergeLoading}
          />
          <p className="text-xs text-muted-foreground">
            当前话题 ID：<span className="font-mono font-medium">#{topic.id}</span>。合并操作不可直接撤销，请仔细核对目标话题。
          </p>
        </div>
      </FormDialog>

      {/* 举报对话框 */}
      <ReportDialog
        open={reportDialogOpen}
        onOpenChange={setReportDialogOpen}
        reportType="topic"
        targetId={topic.id}
        targetTitle={topic.title}
      />
    </>
  );
}
