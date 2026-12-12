'use client';

import { useState, useEffect, useRef } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Loader2,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Smartphone,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import { authApi } from '@/lib/api';
import { toast } from 'sonner';

export function QRLoginTab({ onSuccess }) {
  const { setAuthData } = useAuth();
  const [qrData, setQrData] = useState(null);
  const [status, setStatus] = useState('loading'); // loading, pending, scanned, confirmed, cancelled, expired, error
  const [countdown, setCountdown] = useState(0);
  const pollingRef = useRef(null);
  const successTimeoutRef = useRef(null);
  const activeRequestIdRef = useRef(null);
  const generationSeqRef = useRef(0);
  const isMountedRef = useRef(true);
  const pollingInFlightRef = useRef(false);
  const completedRef = useRef(false);

  const stopPolling = () => {
    if (pollingRef.current) {
      clearInterval(pollingRef.current);
      pollingRef.current = null;
    }
    pollingInFlightRef.current = false;
  };

  const clearSuccessTimeout = () => {
    if (successTimeoutRef.current) {
      clearTimeout(successTimeoutRef.current);
      successTimeoutRef.current = null;
    }
  };

  // 生成二维码
  const generateQRCode = async () => {
    const seq = ++generationSeqRef.current;

    try {
      stopPolling();
      clearSuccessTimeout();
      completedRef.current = false;
      activeRequestIdRef.current = null;
      setStatus('loading');
      setCountdown(0);

      const data = await authApi.generateQRLogin();

      // 忽略已卸载或已被更新一次刷新取代的旧响应
      if (!isMountedRef.current || generationSeqRef.current !== seq) {
        return;
      }

      activeRequestIdRef.current = data.requestId;
      setQrData(data);

      // 优先使用服务端返回的剩余秒数，避免客户端系统时钟偏差导致误判过期
      const initialSeconds =
        typeof data.expiresIn === 'number' && data.expiresIn > 0
          ? Math.floor(data.expiresIn)
          : Math.max(0, Math.floor((new Date(data.expiresAt) - new Date()) / 1000));

      setCountdown(initialSeconds);

      if (initialSeconds <= 0) {
        setStatus('expired');
        return;
      }

      setStatus('pending');

      // 开始轮询状态（携带本次生成的 pollToken，避免多标签页 Cookie 互踩）
      startPolling(data.requestId, data.pollToken);
    } catch (error) {
      if (!isMountedRef.current || generationSeqRef.current !== seq) {
        return;
      }
      console.error('生成二维码失败:', error);
      setStatus('error');
      toast.error(error.message || '生成二维码失败');
    }
  };

  // 轮询登录状态
  const startPolling = (requestId, pollToken) => {
    stopPolling();

    pollingRef.current = setInterval(async () => {
      if (!isMountedRef.current || pollingInFlightRef.current || completedRef.current) {
        return;
      }
      pollingInFlightRef.current = true;

      try {
        const data = await authApi.getQRLoginStatus(requestId, pollToken);

        // 忽略已卸载、已切换或已完成的旧请求响应
        if (
          !isMountedRef.current ||
          activeRequestIdRef.current !== requestId ||
          completedRef.current
        ) {
          return;
        }

        if (data.status === 'confirmed') {
          stopPolling();

          if (data.token && data.user) {
            // 登录成功
            completedRef.current = true;
            setStatus('confirmed');

            // 保存 token 和用户信息
            // 注意：Cookie 已经由后端 Set-Cookie 设置，这里只需要更新 Context 状态。
            // setAuthData 内部会重新拉 /auth/me——本接口返回的 data.user 是被响应
            // schema 裁剪过的精简版，缺 isBanned 与 RBAC 数据，不能直接用。
            setAuthData();

            toast.success('扫码登录成功！');

            // 延迟关闭对话框以显示成功状态
            clearSuccessTimeout();
            successTimeoutRef.current = setTimeout(() => {
              if (isMountedRef.current) {
                onSuccess?.();
              }
            }, 1000);
          } else {
            // 极端兜底：发起端凭证校验未通过时停止空轮询并引导刷新
            setStatus('error');
            toast.error('登录凭证校验失败，请刷新二维码重试');
          }
        } else if (data.status === 'scanned') {
          setStatus('scanned');
        } else if (data.status === 'cancelled') {
          setStatus('cancelled');
          stopPolling();
        } else if (data.status === 'expired' || data.status === 'used') {
          setStatus('expired');
          stopPolling();
        }
      } catch (error) {
        console.error('轮询状态失败:', error);
      } finally {
        pollingInFlightRef.current = false;
      }
    }, 2000); // 每2秒轮询一次
  };

  // 倒计时递减（保持 updater 纯净，不嵌套其他 state 更新或副作用）
  useEffect(() => {
    if (status !== 'pending' && status !== 'scanned') {
      return;
    }

    const timer = setInterval(() => {
      setCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);

    return () => clearInterval(timer);
  }, [status]);

  // 倒计时归零后统一转入过期态并停止轮询
  useEffect(() => {
    if ((status === 'pending' || status === 'scanned') && countdown <= 0) {
      stopPolling();
      setStatus('expired');
    }
  }, [status, countdown]);

  // 组件加载时生成二维码
  useEffect(() => {
    isMountedRef.current = true;
    generateQRCode();

    return () => {
      isMountedRef.current = false;
      generationSeqRef.current += 1;
      activeRequestIdRef.current = null;
      stopPolling();
      clearSuccessTimeout();
    };
  }, []);

  // 格式化倒计时
  const formatCountdown = (seconds) => {
    const minutes = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${minutes}:${secs.toString().padStart(2, '0')}`;
  };

  const isActive = status === 'pending' || status === 'scanned';

  return (
    <div className="flex flex-col items-center space-y-6 py-4">
      <div className="relative">
        {/* 二维码加载中 */}
        {status === 'loading' && (
          <div className="flex items-center justify-center w-64 h-64 bg-muted rounded-lg">
            <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
          </div>
        )}

        {/* 显示二维码 */}
        {status === 'pending' && qrData && (
          <div className="relative">
            <QRCodeSVG
              value={qrData.qrCodeUrl}
              size={256}
              level="H"
              includeMargin
              className="border-4 border-border rounded-lg"
            />
          </div>
        )}

        {/* 已扫码，等待手机端确认 */}
        {status === 'scanned' && (
          <div className="flex flex-col items-center justify-center w-64 h-64 bg-blue-50 dark:bg-blue-950/20 rounded-lg px-4 text-center">
            <Smartphone className="w-14 h-14 text-blue-600 dark:text-blue-400 mb-3" />
            <p className="text-blue-700 dark:text-blue-300 font-medium mb-1">
              扫描成功
            </p>
            <p className="text-xs text-muted-foreground mb-4">
              请在手机 App 上确认登录
            </p>
            <Button onClick={generateQRCode} variant="outline" size="sm">
              <RefreshCw className="w-4 h-4" />
              重新获取二维码
            </Button>
          </div>
        )}

        {/* 登录成功 */}
        {status === 'confirmed' && (
          <div className="flex flex-col items-center justify-center w-64 h-64 bg-green-50 dark:bg-green-950/20 rounded-lg">
            <CheckCircle2 className="w-16 h-16 text-green-600 mb-2" />
            <p className="text-green-700 dark:text-green-400 font-medium">登录成功</p>
          </div>
        )}

        {/* 取消、过期或错误 */}
        {(status === 'cancelled' || status === 'expired' || status === 'error') && (
          <div className="flex flex-col items-center justify-center w-64 h-64 bg-muted rounded-lg">
            <XCircle className="w-16 h-16 text-destructive mb-2" />
            <p className="text-muted-foreground font-medium mb-4">
              {status === 'cancelled'
                ? '已在手机端取消登录'
                : status === 'expired'
                  ? '二维码已过期'
                  : '加载失败'}
            </p>
            <Button onClick={generateQRCode} variant="outline" size="sm">
              <RefreshCw className="w-4 h-4" />
              刷新二维码
            </Button>
          </div>
        )}
      </div>

      <div className="text-center space-y-2">
        <p className="text-sm text-muted-foreground">
          {status === 'scanned'
            ? '等待手机端确认登录'
            : '请使用手机App扫描二维码登录'}
        </p>
        {isActive && countdown > 0 && (
          <p className="text-xs text-muted-foreground">
            二维码将在 {formatCountdown(countdown)} 后失效
          </p>
        )}
      </div>
    </div>
  );
}
