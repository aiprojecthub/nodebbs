'use client';

import { useState } from 'react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { EmailSettings, SmsSettings } from '@/app/dashboard/settings/components/MessageProviderCard';
import { MessageLogsPanel } from '@/app/dashboard/settings/components/MessageLogsPanel';

/**
 * 发信通道设置
 * 包含 邮件服务、短信服务、发送日志 三个子 Tab
 */
export function MessageSettings() {
  const [subTab, setSubTab] = useState('email');

  return (
    <div className="space-y-4">
      <div className="text-sm text-muted-foreground mb-4">
        统一管理邮件与短信发送通道，并支持投递测试与发送日志排查。
      </div>

      <Tabs value={subTab} onValueChange={setSubTab}>
        <TabsList>
          <TabsTrigger value="email">邮件服务</TabsTrigger>
          <TabsTrigger value="sms">短信服务</TabsTrigger>
          <TabsTrigger value="logs">发送日志</TabsTrigger>
        </TabsList>

        <TabsContent value="email" className="mt-4">
          <EmailSettings />
        </TabsContent>

        <TabsContent value="sms" className="mt-4">
          <SmsSettings />
        </TabsContent>

        <TabsContent value="logs" className="mt-4">
          <MessageLogsPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}
