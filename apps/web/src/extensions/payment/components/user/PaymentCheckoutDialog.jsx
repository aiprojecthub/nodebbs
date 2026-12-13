'use client';

import { useEffect, useState, useRef } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { CheckCircle2, ExternalLink, Loader2, RefreshCw, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { paymentApi } from '@/extensions/payment/api';
import { PAYMENT_PROVIDER_LABELS, formatFen } from '@/extensions/payment/utils/constants';

/**
 * 通用支付收银台弹窗（支持本地二维码渲染 + 跳转支付 + 自动轮询到账）
 */
export function PaymentCheckoutDialog({
  open,
  onOpenChange,
  order,
  payment,
  onSuccess,
  onCancelled,
}) {
  const [status, setStatus] = useState(order?.status || 'pending');
  const [checking, setChecking] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const notifiedRef = useRef(false);

  useEffect(() => {
    if (!open || !order) return;
    setStatus(order.status || 'pending');
    notifiedRef.current = false;

    const updateCountdown = () => {
      if (!order.expiresAt) return;
      const diff = Math.max(0, Math.floor((new Date(order.expiresAt).getTime() - Date.now()) / 1000));
      setRemainingSeconds(diff);
    };
    updateCountdown();
    const timer = setInterval(updateCountdown, 1000);
    return () => clearInterval(timer);
  }, [open, order]);

  // 轮询订单支付状态
  useEffect(() => {
    if (!open || !order?.orderNo || status !== 'pending') return;

    let stopped = false;
    const poll = async () => {
      if (stopped) return;
      try {
        const res = await paymentApi.getOrderStatus(order.orderNo);
        if (stopped) return;
        setStatus(res.status);
        if (res.status === 'paid' && !notifiedRef.current) {
          notifiedRef.current = true;
          toast.success('支付成功！');
          onSuccess?.(res);
        } else if (res.status === 'closed') {
          onCancelled?.(res);
        }
      } catch {
        // 轮询忽略瞬时网络错误
      }
    };

    const interval = setInterval(poll, 2500);
    return () => {
      stopped = true;
      clearInterval(interval);
    };
  }, [open, order?.orderNo, status, onSuccess, onCancelled]);

  if (!order) return null;

  const handleManualCheck = async () => {
    setChecking(true);
    try {
      const res = await paymentApi.getOrderStatus(order.orderNo);
      setStatus(res.status);
      if (res.status === 'paid' && !notifiedRef.current) {
        notifiedRef.current = true;
        toast.success('支付已确认！');
        onSuccess?.(res);
      } else if (res.status === 'pending') {
        toast.info('暂未检测到支付完成，请在手机端确认付款后稍候');
      }
    } catch (error) {
      toast.error(error.message || '查询支付状态失败');
    } finally {
      setChecking(false);
    }
  };

  const handleCancel = async () => {
    setCancelling(true);
    try {
      const res = await paymentApi.cancelOrder(order.orderNo);
      const nextStatus = res?.order?.status || 'closed';
      setStatus(nextStatus);
      if (nextStatus === 'paid' && !notifiedRef.current) {
        notifiedRef.current = true;
        toast.success('检测到该订单已完成支付！');
        onSuccess?.(res.order);
      } else {
        toast.info('订单已取消');
        onCancelled?.(res.order);
        onOpenChange?.(false);
      }
    } catch (error) {
      toast.error(error.message || '取消订单失败');
    } finally {
      setCancelling(false);
    }
  };

  const providerLabel = PAYMENT_PROVIDER_LABELS[order.provider] || order.provider;
  const minutes = Math.floor(remainingSeconds / 60);
  const seconds = remainingSeconds % 60;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span>{providerLabel}收银台</span>
            <Badge variant="outline" className="font-mono text-xs">
              ¥{formatFen(order.amount)}
            </Badge>
          </DialogTitle>
          <DialogDescription className="truncate">{order.subject}</DialogDescription>
        </DialogHeader>

        <div className="py-4 flex flex-col items-center justify-center gap-4">
          {status === 'paid' ? (
            <div className="flex flex-col items-center gap-2 py-6 text-center">
              <CheckCircle2 className="h-14 w-14 text-green-600" />
              <div className="text-lg font-semibold">支付成功</div>
              <p className="text-sm text-muted-foreground">订单 {order.orderNo} 已完成履约</p>
            </div>
          ) : status === 'closed' || status === 'failed' ? (
            <div className="flex flex-col items-center gap-2 py-6 text-center">
              <XCircle className="h-14 w-14 text-muted-foreground" />
              <div className="text-lg font-semibold">订单已关闭</div>
              <p className="text-sm text-muted-foreground">请重新发起支付</p>
            </div>
          ) : (
            <>
              {payment?.type === 'qr' && payment.qrCode ? (
                <div className="p-4 bg-white rounded-xl border shadow-xs">
                  <QRCodeSVG value={payment.qrCode} size={208} level="M" />
                </div>
              ) : payment?.type === 'url' && payment.redirectUrl ? (
                <div className="w-full flex flex-col items-center gap-3 py-4">
                  <p className="text-sm text-muted-foreground text-center">
                    请点击下方按钮前往 {providerLabel} 页面完成付款，付款完成后返回本页等待自动确认。
                  </p>
                  <Button asChild className="gap-2">
                    <a href={payment.redirectUrl} target="_blank" rel="noopener noreferrer">
                      <ExternalLink className="h-4 w-4" />
                      前往 {providerLabel} 付款
                    </a>
                  </Button>
                </div>
              ) : (
                <div className="text-sm text-muted-foreground py-6">正在准备支付通道...</div>
              )}

              <div className="text-center space-y-1">
                {payment?.type === 'qr' && (
                  <p className="text-sm font-medium">
                    请使用 <span className="text-primary">{providerLabel}</span> 扫一扫完成支付
                  </p>
                )}
                <p className="text-xs text-muted-foreground tabular-nums">
                  订单号：{order.orderNo}
                  {remainingSeconds > 0 && (
                    <span> · 剩余 {String(minutes).padStart(2, '0')}:{String(seconds).padStart(2, '0')}</span>
                  )}
                </p>
              </div>
            </>
          )}
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          {status === 'pending' ? (
            <>
              <Button variant="ghost" size="sm" onClick={handleCancel} disabled={cancelling}>
                {cancelling && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />}
                取消订单
              </Button>
              <Button variant="outline" size="sm" onClick={handleManualCheck} disabled={checking}>
                {checking ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5 mr-1" />
                )}
                我已完成支付
              </Button>
            </>
          ) : (
            <Button className="w-full" onClick={() => onOpenChange?.(false)}>
              完成
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
