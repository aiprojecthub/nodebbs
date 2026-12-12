'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from '@/components/common/Link';
import { ArrowLeft } from 'lucide-react';
import { topicApi } from '@/lib/api';
import { toast } from 'sonner';
import TopicForm from '@/modules/forum/components/topic/TopicForm';
import RequireAuth from '@/components/auth/RequireAuth';

export default function CreateTopicContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [submitting, setSubmitting] = useState(false);

  const initialCategoryId = searchParams.get('category') || '';
  const initialTag = searchParams.get('tag') || '';

  const handleSubmit = async (formData) => {
    setSubmitting(true);

    try {
      const response = await topicApi.create({
        title: formData.title,
        content: formData.content,
        categoryId: formData.categoryId,
        tags: formData.tags,
      });

      if (response.requiresApproval) {
        toast.success(
          response.message || '您的话题已提交，等待审核后将公开显示'
        );
        router.push('/profile/topics');
      } else {
        toast.success(response.message || '话题发布成功！');
        router.push(`/topic/${response.topic?.id}`);
      }
    } catch (err) {
      console.error('发布话题失败:', err);
      toast.error(err.message || '发布话题失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = () => {
    router.push('/');
  };

  return (
    <RequireAuth blockBanned>
      <div className="w-full min-w-0">
        {/* 面包屑与页面标题 */}
        <div className="mb-5">
          <Link
            href="/"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors mb-2"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回首页
          </Link>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">发布新话题</h1>
          <p className="text-sm text-muted-foreground mt-1">
            分享你的想法，开启一场精彩的讨论
          </p>
        </div>

        <TopicForm
          initialData={{
            ...(initialCategoryId ? { categoryId: Number(initialCategoryId) || initialCategoryId } : {}),
            ...(initialTag ? { tags: [initialTag] } : {}),
          }}
          onSubmit={handleSubmit}
          onCancel={handleCancel}
          isSubmitting={submitting}
          submitButtonText="发布话题"
        />
      </div>
    </RequireAuth>
  );
}
