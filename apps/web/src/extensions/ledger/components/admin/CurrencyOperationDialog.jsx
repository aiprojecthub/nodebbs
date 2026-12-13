import { useState } from 'react';
import { Loader2, Plus, Minus } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { SearchSelect } from '@/components/common/SearchSelect';
import { FormDialog } from '@/components/common/FormDialog';
import { userApi } from '@/lib/api';
import { parseCurrencyInput } from '@/extensions/ledger/utils/formatters';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';

/**
 * 用于管理员发放或扣除货币的操作对话框
 * @param {Object} props
 * @param {boolean} props.open - 对话框打开状态
 * @param {Function} props.onOpenChange - 打开状态改变时的回调
 * @param {Function} props.onSubmit - 表单提交时的回调 (data)
 * @param {boolean} props.submitting - 提交进行中
 * @param {'grant' | 'deduct'} props.mode - 操作模式
 * @param {Array} props.currencies - 货币列表
 */
export function CurrencyOperationDialog({ open, onOpenChange, onSubmit, submitting, mode = 'grant', currencies = [] }) {
    const [formData, setFormData] = useState({
        user: null,
        amount: '',
        currency: '',
        description: '',
    });

    const isGrant = mode === 'grant';

    const config = {
        grant: {
            title: '发放货币',
            description: '向指定用户发放货币',
            amountLabel: '数量',
            amountPlaceholder: '输入发放数量',
            reasonLabel: '操作原因',
            reasonPlaceholder: '输入发放原因（可选）',
            buttonText: '确认发放',
            icon: Plus,
            buttonVariant: 'default',
            showWarning: false,
        },
        deduct: {
            title: '扣除货币',
            description: '从指定用户扣除货币',
            amountLabel: '数量',
            amountPlaceholder: '输入扣除数量',
            reasonLabel: '操作原因',
            reasonPlaceholder: '输入扣除原因（可选）',
            buttonText: '确认扣除',
            icon: Minus,
            buttonVariant: 'destructive',
            showWarning: true,
        },
    };

    const currentConfig = config[mode];
    const selectedCurrency = currencies.find((c) => c.code === formData.currency);
    const selectedPrecision = selectedCurrency?.precision ?? 0;

    // 按当前选中币种精度将输入值换算为最小整数单位
    const minorAmount = formData.amount === '' ? 0 : parseCurrencyInput(formData.amount, selectedPrecision);
    const isAmountValid = formData.amount !== '' && Number.isSafeInteger(minorAmount) && minorAmount > 0;

    const handleSubmit = () => {
        if (!formData.user || !formData.currency || !isAmountValid) {
            return;
        }
        onSubmit({
            userId: formData.user.id,
            currency: formData.currency,
            amount: minorAmount,
            description: formData.description,
            type: mode,
        });
    };

    const handleClose = () => {
        setFormData({ user: null, amount: '', currency: '', description: '' });
        onOpenChange(false);
    };

    return (
        <FormDialog
            open={open}
            onOpenChange={handleClose}
            title={currentConfig.title}
            description={currentConfig.description}
            submitText={currentConfig.buttonText}
            loading={submitting}
            onSubmit={handleSubmit}
            disabled={!formData.user || !formData.currency || !isAmountValid}
            submitClassName={currentConfig.buttonVariant === 'destructive' ? 'bg-destructive hover:bg-destructive/90' : ''}
        >
            <div className="space-y-4">
                <SearchSelect
                    value={formData.user}
                    onChange={(user) => setFormData((prev) => ({ ...prev, user }))}
                    searchFn={async (query) => {
                      const data = await userApi.getList({ search: query, limit: 10 });
                      return data.items || [];
                    }}
                    transformData={(user) => ({ id: user.id, label: user.name || user.username, description: user.username })}
                    label="选择用户"
                    placeholder="搜索用户名或邮箱"
                  />

                <div className="space-y-2">
                    <Label htmlFor="currency">选择货币</Label>
                    <Select 
                        value={formData.currency} 
                        onValueChange={(val) => setFormData(prev => ({ ...prev, currency: val }))}
                    >
                        <SelectTrigger>
                            <SelectValue placeholder="选择货币" />
                        </SelectTrigger>
                        <SelectContent>
                            {currencies.map(c => (
                                <SelectItem key={c.code} value={c.code}>
                                    {c.name} ({c.code})
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>


                <div className="space-y-2">
                    <Label htmlFor="amount">
                        {currentConfig.amountLabel}
                        {selectedPrecision > 0 ? ` (${selectedPrecision}位小数)` : ''}
                    </Label>
                    <Input
                        id="amount"
                        type="number"
                        min="0"
                        step={selectedPrecision > 0 ? (1 / 10 ** selectedPrecision).toFixed(selectedPrecision) : '1'}
                        value={formData.amount}
                        onChange={(e) => setFormData((prev) => ({ ...prev, amount: e.target.value }))}
                        placeholder={currentConfig.amountPlaceholder}
                    />
                </div>

                <div className="space-y-2">
                    <Label htmlFor="description">{currentConfig.reasonLabel}</Label>
                    <Textarea
                        id="description"
                        value={formData.description}
                        onChange={(e) => setFormData((prev) => ({ ...prev, description: e.target.value }))}
                        placeholder={currentConfig.reasonPlaceholder}
                        rows={3}
                    />
                </div>

                {currentConfig.showWarning && (
                    <div className="p-3 border border-yellow-500/20 bg-yellow-500/5 rounded-lg">
                        <p className="text-sm text-yellow-600">
                            ⚠️ 注意：即使余额不足，管理员也可以强制扣除（导致负余额）
                        </p>
                    </div>
                )}
            </div>
        </FormDialog>
    );
}
