'use client';

import dynamic from 'next/dynamic';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import CategorySelector from '@/modules/forum/components/topic/CategorySelector';
import TagSelect from '@/modules/forum/components/topic/TagSelect';
import { AlertCircle, Loader2, Folder, Tag, Info, Send, RotateCcw, Check } from 'lucide-react';
import { useTopicForm } from '@/modules/forum/hooks/topic/useTopicForm';
import { useDraftAutosave } from '@/modules/forum/hooks/topic/useDraftAutosave';
import { usePermission } from '@/hooks/usePermission';
import { confirm } from '@/components/common/ConfirmPopover';

const MarkdownEditor = dynamic(
  () => import('@/components/common/MarkdownEditor'),
  { ssr: false }
);

// 话题编辑器工具栏（低频与扩展插入项收纳在「+ 插入」菜单中）
const TOPIC_TOOLBAR = [
  'heading', '|',
  'bold', 'italic', 'strike',
  '|',
  'code', 'quote', 'codeBlock',
  '|',
  'bulletList', 'orderedList', 'checklist',
  '|',
  'link', 'image', 'emoji',
  {
    type: 'insert',
    items: ['table', 'video', 'audio', 'horizontalRule', '|', 'protected', 'poll', 'lottery', 'attachment'],
  },
];

/**
 * 话题表单组件 - 用于创建和编辑话题
 * 纯 UI 组件，消费 useTopicForm Hook
 */
export default function TopicForm({
  initialData = {},
  onSubmit,
  onCancel,
  isSubmitting = false,
  submitButtonText = '发布话题',
  isEditMode = false,
  stickyTop = 'lg:top-(--header-offset)',
}) {
  // 使用 Hook 管理表单逻辑
  const {
    formData,
    errors,
    handleSubmit,
    updateField,
    restoreFormData,
    isFormValid,
  } = useTopicForm({
    initialData,
    onSubmit: async (data) => {
      await onSubmit(data);
      if (!isEditMode) {
        await clearDraft();
      }
    },
  });

  const { draftStatus, restoredFromDraft, clearDraft } = useDraftAutosave({
    draftKey: 'new_topic',
    draftType: 'topic',
    enabled: !isEditMode,
    data: formData,
    onRestore: (draft) => {
      restoreFormData(draft);
    },
  });

  const handleDiscardDraft = async (e) => {
    const confirmed = await confirm(e, {
      title: '丢弃草稿？',
      description: '将清空当前已填写的标题、正文、分类与标签，此操作无法撤销。',
      confirmText: '确认丢弃',
      variant: 'destructive',
    });
    if (!confirmed) return;
    await clearDraft();
    updateField('title', '');
    updateField('content', '');
    updateField('categoryId', '');
    updateField('tags', []);
  };

  const handleEditorKeyDown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !isSubmitting) {
      e.preventDefault();
      handleSubmit(e);
    }
  };

  // 权限检查
  const { hasPermission } = usePermission();
  const canUseTags = hasPermission('tag.read');
  const canCreateTag = hasPermission('tag.create');
  const canUpload = hasPermission('upload.topics');

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_16rem] xl:grid-cols-[minmax(0,1fr)_18rem] gap-6">
        {/* 主内容区 */}
        <div className="min-w-0 space-y-4">
          {/* 标题输入 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="title" className="block text-sm font-semibold">
                标题 <span className="text-destructive">*</span>
              </label>
              <span className="text-xs text-muted-foreground tabular-nums">
                {formData.title.length} / 100
              </span>
            </div>
            <Input
              id="title"
              type="text"
              value={formData.title}
              onChange={(e) => updateField('title', e.target.value)}
              className="text-base"
              placeholder="输入一个清晰、简洁的标题..."
              maxLength={100}
              aria-invalid={!!errors.title}
              autoFocus={!isEditMode}
            />
            {errors.title && (
              <p className="text-sm text-destructive flex items-center gap-1">
                <AlertCircle className="h-3 w-3" />
                <span>{errors.title}</span>
              </p>
            )}
          </div>

          {/* 内容输入 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="content" className="text-sm font-semibold">
                内容 <span className="text-destructive">*</span>
              </label>
              {!isEditMode && (restoredFromDraft || draftStatus !== 'idle') && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    {draftStatus === 'saving' ? (
                      <>
                        <Loader2 className="h-3 w-3 animate-spin" />
                        保存草稿中...
                      </>
                    ) : (
                      <>
                        <Check className="h-3 w-3 text-primary" />
                        {restoredFromDraft ? '已恢复上次草稿' : '草稿已自动保存'}
                      </>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={handleDiscardDraft}
                    className="inline-flex items-center gap-1 text-destructive hover:underline cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    丢弃
                  </button>
                </div>
              )}
            </div>

            <MarkdownEditor
              value={formData.content}
              onChange={(value) => updateField('content', value)}
              placeholder="详细描述你的话题内容，支持 Markdown、@提及成员、行首 / 快捷命令..."
              className={errors.content ? 'border-destructive' : ''}
              editorClassName={
                isEditMode
                  ? 'min-h-60 max-h-[55dvh] lg:min-h-[clamp(280px,calc(100dvh-340px),420px)] lg:max-h-[clamp(420px,calc(100dvh-340px),75dvh)]'
                  : 'min-h-60 max-h-[55dvh] lg:min-h-[clamp(280px,calc(100dvh-520px),420px)] lg:max-h-[max(420px,calc(100dvh-520px))]'
              }
              toolbar={TOPIC_TOOLBAR}
              uploadType="topics"
              topicId={isEditMode ? initialData?.id : undefined}
              onKeyDown={handleEditorKeyDown}
            />

            {errors.content && (
              <p className="text-sm text-destructive flex items-center gap-1">
                <AlertCircle className="h-3 w-3" />
                <span>{errors.content}</span>
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              支持 Markdown 格式、@提及成员、/ 快捷插入、Ctrl/Cmd + Enter 发布{canUpload ? '，支持粘贴或拖拽上传图片' : ''}
            </p>
          </div>
        </div>

        {/* 右侧边栏 */}
        <div className="min-w-0">
          <aside className={`lg:sticky ${stickyTop} flex flex-col gap-5`}>
            {/* 分类与标签分组区块 */}
            <div className='flex flex-col gap-4 p-5 card-base'>
              {/* 分类选择 */}
              <div className='space-y-3'>
                <div className='flex items-center gap-2 text-sm font-medium text-foreground/80'>
                  <Folder className='w-4 h-4 text-primary/70' />
                  <h3>
                    分类 <span className='text-destructive'>*</span>
                  </h3>
                </div>
                <CategorySelector
                  value={formData.categoryId}
                  onChange={(value) => updateField('categoryId', value)}
                  placeholder='选择一个版块'
                  featuredFirst
                  allowClear={false}
                  className='w-full'
                />
                {(errors.categoryId || errors.category) && (
                  <p className="text-xs text-destructive flex items-center gap-1">
                    <AlertCircle className="h-3 w-3" />
                    <span>{errors.categoryId || errors.category}</span>
                  </p>
                )}
              </div>

              {/* 分割线 */}
              {canUseTags && <div className='h-px w-full bg-border/50' />}

              {/* 标签 */}
              {canUseTags && (
                <div className='space-y-3'>
                  <div className='flex items-center justify-between text-sm font-medium text-foreground/80'>
                    <div className='flex items-center gap-2'>
                      <Tag className='w-4 h-4 text-primary/70' />
                      <h3>标签</h3>
                    </div>
                    <span className='text-xs bg-primary/10 text-primary px-2 py-0.5 rounded-full'>
                      {formData.tags.length}/5
                    </span>
                  </div>
                  <TagSelect
                    value={formData.tags}
                    onChange={(tags) => updateField('tags', tags)}
                    maxTags={5}
                    canCreateTag={canCreateTag}
                  />
                  <p className='text-xs text-muted-foreground leading-relaxed'>
                    {canCreateTag
                      ? '搜索已有标签或创建新标签（限5个）'
                      : '搜索并选择已有标签（限5个）'}
                  </p>
                </div>
              )}
            </div>

            {/* 提交按钮区域 */}
            <div className='flex flex-col items-center gap-3 pt-1'>
              <Button
                type='submit'
                size='lg'
                className='w-full'
                disabled={isSubmitting}
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className='h-5 w-5 animate-spin mr-2' />
                    {isEditMode ? '保存中...' : '发布中...'}
                  </>
                ) : (
                  <>
                    <Send className='h-4 w-4 mr-2' />
                    <span className='font-semibold'>{submitButtonText}</span>
                  </>
                )}
              </Button>
              <Button
                type='button'
                variant='link'
                className='text-xs text-muted-foreground hover:text-destructive h-auto p-0 inline-block mt-1'
                disabled={isSubmitting}
                onClick={onCancel}
              >
                取消{isEditMode ? '编辑' : '发布'}
              </Button>
            </div>

            {/* 提示区块 */}
            <div className='p-5 rounded-lg border border-primary/10 bg-primary/5'>
              <div className='flex items-center gap-2 mb-3 text-sm font-medium text-primary'>
                <Info className='w-4 h-4' />
                <h3>{isEditMode ? '编辑提示' : '发布提示'}</h3>
              </div>
              <ul className='space-y-2.5 text-xs text-muted-foreground/90'>
                <li className='flex items-start gap-2'>
                  <span className='w-1 h-1 rounded-full bg-primary/50 mt-1.5 shrink-0' />
                  <span>使用清晰的标题描述你的话题</span>
                </li>
                <li className='flex items-start gap-2'>
                  <span className='w-1 h-1 rounded-full bg-primary/50 mt-1.5 shrink-0' />
                  <span>提供详细的背景信息和上下文</span>
                </li>
                <li className='flex items-start gap-2'>
                  <span className='w-1 h-1 rounded-full bg-primary/50 mt-1.5 shrink-0' />
                  <span>选择合适的分类便于他人查找</span>
                </li>
                <li className='flex items-start gap-2'>
                  <span className='w-1 h-1 rounded-full bg-primary/50 mt-1.5 shrink-0' />
                  <span>添加相关标签提高话题可见度</span>
                </li>
                {canUpload && (
                  <li className='flex items-start gap-2'>
                    <span className='w-1 h-1 rounded-full bg-primary/50 mt-1.5 shrink-0' />
                    <span>支持拖拽或粘贴上传图片</span>
                  </li>
                )}
              </ul>
            </div>
          </aside>
        </div>
      </div>
    </form>
  );
}
