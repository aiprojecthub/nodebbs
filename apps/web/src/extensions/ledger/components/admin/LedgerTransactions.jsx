'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LedgerTransactionTable } from '@/extensions/ledger/components/common/LedgerTransactionTable';
import { UserSearchSelect } from '@/components/common/UserSearchSelect';
import { extensionRegistry } from '@/extensions';
import { ledgerApi } from '@/extensions/ledger/api';
import { buildTransactionFilterOptions } from '@/extensions/ledger/utils/transactionTypes';
import { toast } from 'sonner';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

export function LedgerTransactions({ initialType = 'all', initialKeyword = '' } = {}) {
  const transactionFilterOptions = useMemo(
    () => buildTransactionFilterOptions(extensionRegistry.getContributions('ledger.transactionTypes')),
    []
  );

  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [currencies, setCurrencies] = useState([]);

  // Filters
  const [filterUser, setFilterUser] = useState(null);
  const [filterCurrency, setFilterCurrency] = useState('all');
  const [filterType, setFilterType] = useState(initialType || 'all');
  const [keywordInput, setKeywordInput] = useState(initialKeyword || '');
  const [keyword, setKeyword] = useState(initialKeyword || '');
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0 });

  useEffect(() => {
    setFilterType(initialType || 'all');
    setKeywordInput(initialKeyword || '');
    setKeyword(initialKeyword || '');
    if (initialKeyword || (initialType && initialType !== 'all')) {
      setFilterUser(null);
      setFilterCurrency('all');
    }
    setPagination((prev) => ({ ...prev, page: 1 }));
  }, [initialType, initialKeyword]);

  // Load available currencies for filter
  useEffect(() => {
    const loadCurrencies = async () => {
      try {
        const data = await ledgerApi.getCurrencies();
        setCurrencies(data || []);
      } catch (error) {
        console.error('Failed to load currencies for filter', error);
      }
    };
    loadCurrencies();
  }, []);

  const fetchTransactions = useCallback(async () => {
    setLoading(true);
    try {
      const params = {
        page: pagination.page,
        limit: pagination.limit,
      };
      if (filterCurrency && filterCurrency !== 'all') {
        params.currency = filterCurrency;
      }
      if (filterType && filterType !== 'all') {
        params.type = filterType;
      }
      if (filterUser?.id) {
        params.userId = filterUser.id;
      }
      if (keyword) {
        params.keyword = keyword;
      }
      const data = await ledgerApi.getTransactions(params);
      setTransactions(data.items || []);
      setPagination((prev) => ({ ...prev, total: data.total || 0 }));
    } catch (error) {
      console.error(error);
      toast.error('获取资金流水失败');
    } finally {
      setLoading(false);
    }
  }, [pagination.page, pagination.limit, filterCurrency, filterType, filterUser, keyword]);

  useEffect(() => {
    fetchTransactions();
  }, [fetchTransactions]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 items-end justify-between">
        <div className="flex flex-wrap gap-3 items-end">
          <div className="w-full sm:w-64">
            <UserSearchSelect
              mode="admin"
              value={filterUser}
              onChange={(user) => {
                setFilterUser(user);
                setPagination((prev) => ({ ...prev, page: 1 }));
              }}
              label="选择用户"
            />
          </div>
          <div className="w-36 space-y-2">
            <Label>币种</Label>
            <Select
              value={filterCurrency}
              onValueChange={(v) => {
                setFilterCurrency(v);
                setPagination((prev) => ({ ...prev, page: 1 }));
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder="全部币种" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部币种</SelectItem>
                {currencies.map((c) => (
                  <SelectItem key={c.code} value={c.code}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="w-40 space-y-2">
            <Label>流水类型</Label>
            <Select
              value={filterType}
              onValueChange={(v) => {
                setFilterType(v);
                setPagination((prev) => ({ ...prev, page: 1 }));
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder="全部类型" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部类型</SelectItem>
                {transactionFilterOptions.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <form
            className="flex items-end gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              setPagination((prev) => ({ ...prev, page: 1 }));
              setKeyword(keywordInput.trim());
            }}
          >
            <div className="space-y-2">
              <Label>单号 / 关键词</Label>
              <Input
                value={keywordInput}
                onChange={(e) => setKeywordInput(e.target.value)}
                placeholder="流水 #ID / 关联单号 / 描述"
                className="w-56"
              />
            </div>
            <Button type="submit" variant="outline" size="sm" className="gap-1 h-9">
              <Search className="h-3.5 w-3.5" />
              搜索
            </Button>
            {keyword && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-9"
                onClick={() => {
                  setKeywordInput('');
                  setKeyword('');
                  setPagination((prev) => ({ ...prev, page: 1 }));
                }}
              >
                清空
              </Button>
            )}
          </form>
        </div>

        <Button variant="outline" size="sm" onClick={fetchTransactions}>
          <RefreshCw className="h-3.5 w-3.5 mr-1" />
          刷新
        </Button>
      </div>

      <LedgerTransactionTable
        transactions={transactions}
        loading={loading}
        pagination={{
          ...pagination,
          onPageChange: (page) => setPagination((prev) => ({ ...prev, page })),
        }}
        showUserColumn={true}
        isAdmin={true}
        compact={true}
      />
    </div>
  );
}
