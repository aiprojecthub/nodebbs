'use client';

import { useState, useRef } from 'react';
import {
  Wallet,
  List as ListIcon,
  Coins,
  Package,
  Plus,
  ArrowUpCircle,
  ArrowDownCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader } from '@/components/common/PageHeader';
import { isExtensionEnabled } from '@/extensions';
import { LedgerOverview } from '@/extensions/ledger/components/admin/LedgerOverview';
import { LedgerTransactions } from '@/extensions/ledger/components/admin/LedgerTransactions';
import { LedgerCurrencies } from '@/extensions/ledger/components/admin/LedgerCurrencies';
import { LedgerRechargePackages } from '@/extensions/ledger/components/admin/LedgerRechargePackages';

export default function LedgerAdminPage() {
  const paymentEnabled = isExtensionEnabled('payment');
  const [activeTab, setActiveTab] = useState('overview');
  const currenciesRef = useRef(null);
  const packagesRef = useRef(null);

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

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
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

          {activeTab === 'currencies' && (
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => currenciesRef.current?.openGrant()}
              >
                <ArrowUpCircle className="h-4 w-4" />
                充值
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => currenciesRef.current?.openDeduct()}
              >
                <ArrowDownCircle className="h-4 w-4" />
                扣除
              </Button>
              <Button size="sm" onClick={() => currenciesRef.current?.openCreate()}>
                <Plus className="h-4 w-4" />
                添加货币
              </Button>
            </div>
          )}

          {paymentEnabled && activeTab === 'packages' && (
            <Button size="sm" onClick={() => packagesRef.current?.openCreate()}>
              <Plus className="h-4 w-4" />
              新建套餐
            </Button>
          )}
        </div>

        <TabsContent value="overview">
          <LedgerOverview />
        </TabsContent>

        <TabsContent value="transactions">
          <LedgerTransactions />
        </TabsContent>

        <TabsContent value="currencies">
          <LedgerCurrencies ref={currenciesRef} />
        </TabsContent>

        {paymentEnabled && (
          <TabsContent value="packages">
            <LedgerRechargePackages ref={packagesRef} />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
