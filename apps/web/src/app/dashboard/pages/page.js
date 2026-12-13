'use client';

import { Check, Edit, ExternalLink, Plus, Trash2, X } from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { DataTable } from '@/components/common/DataTable';
import { ActionMenu } from '@/components/common/ActionMenu';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import Time from '@/components/common/Time';
import { usePageManagement } from '@/hooks/dashboard/usePageManagement';
import { PAGE_TYPE_META } from '@/app/dashboard/pages/constants';
import { PageFormDialog } from '@/app/dashboard/pages/components/PageFormDialog';

export default function PagesManagementPage() {
  const {
    items: pages,
    loading,
    search,
    setSearch,
    filters,
    setFilter,
    page,
    total,
    limit,
    submitting,
    showDialog,
    dialogMode,
    formData,
    setFormData,
    PAGE_TYPES,
    setShowDialog,
    openCreateDialog,
    openEditDialog,
    handleTypeChange,
    handleSubmit,
    handleDelete,
    handleTogglePublished,
    setPage,
  } = usePageManagement();

  const columns = [
    {
      key: 'title',
      label: '页面',
      render: (_, pageItem) => (
        <div className='space-y-1'>
          <div className='font-medium text-sm'>{pageItem.title}</div>
          <div className='flex items-center gap-2 text-xs text-muted-foreground'>
            <code className='bg-muted px-2 py-0.5 rounded'>{pageItem.slug}</code>
            <a
              href={`/${pageItem.slug}`}
              target='_blank'
              rel='noreferrer'
              className='inline-flex items-center gap-1 hover:text-foreground'
            >
              访问
              <ExternalLink className='h-3 w-3' />
            </a>
          </div>
        </div>
      ),
    },
    {
      key: 'type',
      label: '类型',
      width: 'w-30',
      render: (value, pageItem) => (
        <div className='flex items-center gap-1.5'>
          <Badge variant='secondary' className={PAGE_TYPE_META[value]?.badgeClassName || ''}>
            {value}
          </Badge>
          {pageItem.standalone && (
            <Badge variant='outline' className='text-xs'>
              独立页面
            </Badge>
          )}
        </div>
      ),
    },
    {
      key: 'isPublished',
      label: '状态',
      width: 'w-30',
      render: (value) => (
        <Badge variant={value ? 'default' : 'secondary'}>
          {value ? '已发布' : '草稿'}
        </Badge>
      ),
    },
    {
      key: 'updatedAt',
      label: '更新时间',
      width: 'w-45',
      render: (value) => (
        <Time date={value} format='YYYY-MM-DD HH:mm' className='text-sm text-muted-foreground' />
      ),
    },
    {
      key: 'actions',
      label: '操作',
      align: 'right',
      sticky: 'right',
      render: (_, pageItem) => (
        <ActionMenu
          items={[
            {
              label: '编辑',
              icon: Edit,
              onClick: () => openEditDialog(pageItem),
            },
            {
              label: pageItem.isPublished ? '设为草稿' : '立即发布',
              icon: pageItem.isPublished ? X : Check,
              onClick: () => handleTogglePublished(pageItem, !pageItem.isPublished),
              disabled: Boolean(pageItem._statusUpdating),
            },
            { separator: true },
            {
              label: '删除',
              icon: Trash2,
              variant: 'destructive',
              onClick: (e) => handleDelete(e, pageItem),
            },
          ]}
        />
      ),
    },
  ];

  return (
    <div className='space-y-6'>
      <PageHeader
        title='页面管理'
        description='管理 text、html、markdown、json 类型的自定义页面'
        actions={(
          <Button onClick={openCreateDialog}>
            <Plus className='h-4 w-4' />
            创建页面
          </Button>
        )}
      />

      <DataTable
        columns={columns}
        data={pages}
        loading={loading}
        emptyMessage='暂无页面'
        search={{
          value: search,
          onChange: setSearch,
          placeholder: '搜索页面标题...',
        }}
        filters={[
          {
            value: filters.typeFilter,
            onChange: (value) => setFilter('typeFilter', value),
            options: [
              { value: 'all', label: '全部类型' },
              ...PAGE_TYPES.map((type) => ({ value: type, label: type })),
            ],
          },
          {
            value: filters.statusFilter,
            onChange: (value) => setFilter('statusFilter', value),
            options: [
              { value: 'all', label: '全部状态' },
              { value: 'published', label: '已发布' },
              { value: 'draft', label: '草稿' },
            ],
          },
        ]}
        pagination={{
          page,
          total,
          limit,
          onPageChange: setPage,
        }}
      />

      <PageFormDialog
        open={showDialog}
        onOpenChange={setShowDialog}
        mode={dialogMode}
        pageTypes={PAGE_TYPES}
        formData={formData}
        setFormData={setFormData}
        onTypeChange={handleTypeChange}
        onSubmit={handleSubmit}
        submitting={submitting}
      />
    </div>
  );
}
