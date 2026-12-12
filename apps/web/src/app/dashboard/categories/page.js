'use client';

import { useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DataTable } from '@/components/common/DataTable';
import { ActionMenu } from '@/components/common/ActionMenu';
import { PageHeader } from '@/components/common/PageHeader';
import { Plus, Edit, Trash2, Lock, Sparkles } from 'lucide-react';
import FeaturedCategorySortable from './components/FeaturedCategorySortable';
import { CategoryFormDialog } from './components/CategoryFormDialog';
import { useCategoryManagement } from '@/modules/forum/hooks/dashboard/useCategoryManagement';

export default function CategoriesManagement() {
  const {
    categories,
    assignableRoles,
    flatCategories,
    featuredCategories,
    regularRootCategories,
    loading,
    activeTab,
    setActiveTab,
    showDialog,
    setShowDialog,
    dialogMode,
    selectedCategory,
    submitting,
    formData,
    setFormData,
    reordering,
    openCreateDialog,
    openEditDialog,
    handleSubmit,
    handleDeleteClick,
    handleReorder,
  } = useCategoryManagement();

  const roleNameMap = useMemo(
    () => new Map(assignableRoles.map((r) => [Number(r.id), r.name])),
    [assignableRoles]
  );

  const columns = [
    {
      key: 'name',
      label: '名称',
      render: (_, category) => {
        const parentCategory = category.parentId
          ? flatCategories.find((c) => c.id === category.parentId)
          : null;
        const allowedRoleIds = Array.isArray(category.allowedRoleIds)
          ? category.allowedRoleIds
          : [];
        const allowedRoleNames = allowedRoleIds
          .map((id) => roleNameMap.get(Number(id)))
          .filter(Boolean);
        const isInheritedPrivate = !category.isPrivate && category.effectiveIsPrivate;

        return (
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2 flex-wrap">
              {category.level > 0 && (
                <span
                  className="text-muted-foreground text-xs"
                  style={{ marginLeft: `${(category.level - 1) * 20}px` }}
                >
                  └─
                </span>
              )}
              <span className="font-medium text-sm">{category.name}</span>
              {category.isFeatured && (
                <Badge
                  variant="secondary"
                  className="h-5 px-1.5 gap-1 text-xs font-medium bg-primary/10 text-primary border-0"
                >
                  <Sparkles className="h-3 w-3" />
                  精选
                </Badge>
              )}
              {category.isPrivate && (
                <Badge
                  variant="outline"
                  className="h-5 px-1.5 gap-1 text-xs font-normal text-muted-foreground"
                  title={
                    allowedRoleNames.length > 0
                      ? `授权角色：${allowedRoleNames.join('、')}`
                      : '仅管理者可见'
                  }
                >
                  <Lock className="h-3 w-3 shrink-0" />
                  {allowedRoleNames.length > 0
                    ? `私有 · ${allowedRoleNames.slice(0, 2).join('、')}${allowedRoleNames.length > 2 ? ` +${allowedRoleNames.length - 2}` : ''}`
                    : '私有 · 仅管理者'}
                </Badge>
              )}
              {isInheritedPrivate && (
                <Badge
                  variant="outline"
                  className="h-5 px-1.5 gap-1 text-xs font-normal text-muted-foreground"
                  title="父分类为私有，自动继承访问限制"
                >
                  <Lock className="h-3 w-3 shrink-0" />
                  继承私有
                </Badge>
              )}
            </div>
            {parentCategory && (
              <div
                className="text-xs text-muted-foreground"
                style={{ marginLeft: `${category.level * 20 + 20}px` }}
              >
                父分类: {parentCategory.name}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'slug',
      label: 'Slug',
      width: 'w-50',
      render: (value) => (
        <code className="text-xs text-muted-foreground bg-muted px-2 py-1 rounded">
          {value}
        </code>
      ),
    },
    {
      key: 'color',
      label: '颜色',
      width: 'w-[150px]',
      render: (value) => (
        <div className="flex items-center gap-2">
          <div
            className="w-5 h-5 rounded border border-border"
            style={{ backgroundColor: value }}
          />
          <span className="text-xs text-muted-foreground font-mono">{value}</span>
        </div>
      ),
    },
    {
      key: 'topicCount',
      label: '话题数',
      width: 'w-25',
      render: (value) => <span className="text-sm tabular-nums">{value || 0}</span>,
    },
    {
      key: 'actions',
      label: '操作',
      align: 'right',
      sticky: 'right',
      render: (_, category) => (
        <ActionMenu
          mode="inline"
          items={[
            {
              label: '编辑',
              icon: Edit,
              onClick: () => openEditDialog(category),
            },
            {
              label: '删除',
              icon: Trash2,
              variant: 'destructive',
              onClick: (e) => handleDeleteClick(e, category),
            },
          ]}
        />
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="分类管理"
        description="管理论坛版块层级、精选导航顺序与角色级私有访问控制"
        actions={
          <Button onClick={openCreateDialog}>
            <Plus className="h-4 w-4" />
            创建分类
          </Button>
        }
      />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="all">全部分类</TabsTrigger>
          <TabsTrigger value="sorting" className="gap-2">
            版块排序
            {featuredCategories.length > 0 && (
              <Badge variant="secondary">{featuredCategories.length}</Badge>
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="all" className="mt-4">
          <DataTable
            columns={columns}
            data={flatCategories}
            loading={loading}
            emptyMessage="暂无分类"
          />
        </TabsContent>

        <TabsContent value="sorting" className="mt-4 space-y-8">
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              <h2 className="text-sm font-semibold text-foreground">精选版块排序</h2>
            </div>
            <FeaturedCategorySortable
              categories={featuredCategories}
              onReorder={handleReorder}
              loading={reordering}
              description="拖拽调整精选版块顺序，同步影响全站左侧导航栏与版块目录置顶顺序"
              emptyTitle="暂无精选版块"
              emptyDescription="在公开分类编辑中开启「精选分类」后即可在此排序"
            />
          </section>

          <section className="space-y-3 pt-4 border-t border-border">
            <h2 className="text-sm font-semibold text-foreground">普通主版块排序</h2>
            <FeaturedCategorySortable
              categories={regularRootCategories}
              onReorder={handleReorder}
              loading={reordering}
              description="拖拽调整非精选顶级版块在「版块导航」目录中的展示顺序"
              emptyTitle="暂无普通主版块"
              emptyDescription="所有顶级版块均已设为精选，或尚未创建顶级版块"
            />
          </section>
        </TabsContent>
      </Tabs>

      <CategoryFormDialog
        open={showDialog}
        onOpenChange={setShowDialog}
        mode={dialogMode}
        selectedCategory={selectedCategory}
        categories={categories}
        assignableRoles={assignableRoles}
        formData={formData}
        setFormData={setFormData}
        onSubmit={handleSubmit}
        submitting={submitting}
      />
    </div>
  );
}
