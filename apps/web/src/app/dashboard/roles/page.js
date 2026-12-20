'use client';

import { useState, useRef } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader } from '@/components/common/PageHeader';
import { RolesTab } from './components/RolesTab';
import { PermissionsTab } from './components/PermissionsTab';

export default function RolesManagementPage() {
  const [activeTab, setActiveTab] = useState('roles');
  const rolesTabRef = useRef(null);
  const permissionsTabRef = useRef(null);

  return (
    <div className="space-y-6">
      <PageHeader
        title="角色与权限"
        description="管理用户角色和系统权限配置"
      />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="roles">角色管理</TabsTrigger>
            <TabsTrigger value="permissions">权限管理</TabsTrigger>
          </TabsList>

          {activeTab === 'roles' ? (
            <Button size="sm" onClick={() => rolesTabRef.current?.openCreate()}>
              <Plus className="h-4 w-4" />
              创建角色
            </Button>
          ) : (
            <Button size="sm" onClick={() => permissionsTabRef.current?.openCreate()}>
              <Plus className="h-4 w-4" />
              创建权限
            </Button>
          )}
        </div>

        <TabsContent value={activeTab} className="mt-4">
          {activeTab === 'roles' ? (
            <RolesTab ref={rolesTabRef} />
          ) : (
            <PermissionsTab ref={permissionsTabRef} />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
