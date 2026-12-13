'use client';

import { Wallet, List as ListIcon, Coins, Package } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader } from '@/components/common/PageHeader';
import { isExtensionEnabled } from '@/extensions';
import { LedgerOverview } from '@/extensions/ledger/components/admin/LedgerOverview';
import { LedgerTransactions } from '@/extensions/ledger/components/admin/LedgerTransactions';
import { LedgerCurrencies } from '@/extensions/ledger/components/admin/LedgerCurrencies';
import { LedgerRechargePackages } from '@/extensions/ledger/components/admin/LedgerRechargePackages';

export default function LedgerAdminPage() {
  const paymentEnabled = isExtensionEnabled('payment');

  return (
    <div className="space-y-6">
      <PageHeader
        title="货币管理"
        description={
          paymentEnabled
            ? '管理系统货币类型、交易流水与法币充值套餐'
            : '管理系统货币类型与交易流水'
        }
      />

      <Tabs defaultValue="overview" className="space-y-6">
        <TabsList>
          <TabsTrigger value="overview" className="gap-2">
            <Wallet className="h-4 w-4" />
            概览
          </TabsTrigger>
          <TabsTrigger value="transactions" className="gap-2">
            <ListIcon className="h-4 w-4" />
            交易记录
          </TabsTrigger>
          <TabsTrigger value="currencies" className="gap-2">
            <Coins className="h-4 w-4" />
            货币管理
          </TabsTrigger>
          {paymentEnabled && (
            <TabsTrigger value="packages" className="gap-2">
              <Package className="h-4 w-4" />
              充值套餐
            </TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="overview">
          <LedgerOverview />
        </TabsContent>

        <TabsContent value="transactions">
          <LedgerTransactions />
        </TabsContent>

        <TabsContent value="currencies">
          <LedgerCurrencies />
        </TabsContent>

        {paymentEnabled && (
          <TabsContent value="packages">
            <LedgerRechargePackages />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
