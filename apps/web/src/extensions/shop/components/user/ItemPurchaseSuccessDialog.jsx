import {
  Dialog,
  DialogContent,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { motion } from 'framer-motion';
import confetti from 'canvas-confetti';
import { useEffect } from 'react';
import { ArrowRight, ShoppingBag, Sparkles, Loader2 } from 'lucide-react';
import CopyButton from '@/components/common/CopyButton';
import UserAvatar from '@/components/user/UserAvatar';
import { useAuth } from '@/contexts/AuthContext';
import { ITEM_TYPES, FULFILLMENT_MODES } from '@/extensions/shop/utils/itemTypes';

/**
 * 道具购买成功动画对话框
 * @param {Object} props
 * @param {boolean} props.open
 * @param {Function} props.onOpenChange
 * @param {Object} props.item - 购买的商品对象
 * @param {Function} props.onView - 点击"去查看"的回调
 * @param {Function} props.onStay - 点击"留在本页"的回调
 * @param {Function} [props.onEquipNow] - 头像框购买成功后一键佩戴回调
 * @param {boolean} [props.equipping] - 正在佩戴状态
 */
export function ItemPurchaseSuccessDialog({ 
  open, 
  onOpenChange, 
  item,
  codes = [],
  onView,
  onStay,
  onEquipNow,
  equipping = false,
}) {
  const { user } = useAuth();
  useEffect(() => {
    if (open) {
      const timer = setTimeout(() => {
        fireConfetti();
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [open]);

  const fireConfetti = () => {
    const count = 100;
    const defaults = {
      origin: { y: 0.7 },
      zIndex: 9999,
      colors: ['#10b981', '#14b8a6', '#84cc16'] // Emerald, Teal, Lime
    };

    function fire(particleRatio, opts) {
      confetti({
        ...defaults,
        ...opts,
        particleCount: Math.floor(count * particleRatio),
      });
    }

    fire(0.25, {
      spread: 26,
      startVelocity: 55,
    });
    fire(0.2, {
      spread: 60,
    });
    fire(0.35, {
      spread: 100,
      decay: 0.91,
      scalar: 0.8,
    });
  };

  if (!item) return null;

  const isAsyncManual = item.fulfillmentMode === FULFILLMENT_MODES.ASYNC_MANUAL;
  const isCodeDelivery = item.fulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY;
  const isAvatarFrame = item.type === ITEM_TYPES.AVATAR_FRAME;
  const deliveredCodes = Array.isArray(codes) ? codes : [];
  const allCodesText = deliveredCodes
    .map((c) => (c.secret ? `${c.code} / ${c.secret}` : c.code))
    .join('\n');

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md border-0 bg-transparent shadow-none" showCloseButton={false}>
        <div className="relative flex flex-col items-center justify-center p-6 bg-linear-to-br from-emerald-500/80 to-teal-600/80 backdrop-blur-xl border border-emerald-400/30 rounded-xl overflow-hidden shadow-2xl">
          
          {/* 光效 */}
          <div className="absolute inset-0 bg-linear-to-tr from-transparent via-white/10 to-transparent animate-pulse pointer-events-none" />

          {/* 道具动画 */}
          <motion.div
            initial={{ scale: 0, rotate: -10 }}
            animate={{ scale: 1, rotate: 0 }}
            transition={{
              type: "spring",
              stiffness: 260,
              damping: 20,
              duration: 0.5
            }}
            className="relative w-32 h-32 mb-6"
          >
            {/* 道具背后的发光 */}
            <div className="absolute inset-0 bg-white/20 blur-3xl rounded-full" />
            
            {isAvatarFrame ? (
              <div className="relative w-full h-full flex items-center justify-center">
                <UserAvatar
                  url={user?.avatar}
                  name={user?.name || user?.username || item.name}
                  size="xl"
                  frameMetadata={item.metadata}
                />
              </div>
            ) : item.imageUrl ? (
              <img
                src={item.imageUrl}
                alt={item.name}
                className="relative w-full h-full object-contain drop-shadow-2xl"
              />
            ) : (
                <div className="w-full h-full flex items-center justify-center bg-white/10 rounded-full border border-white/20">
                    <ShoppingBag className="w-16 h-16 text-white" />
                </div>
            )}
          </motion.div>

          {/* 文本内容 */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.3 }}
            className="text-center space-y-2 z-10"
          >
            <h2 className="text-2xl font-bold text-white tracking-wider drop-shadow-md">
              {isAsyncManual ? '下单成功！' : isCodeDelivery ? '卡密已发放！' : '购买成功！'}
            </h2>
            <h3 className="text-xl font-semibold text-emerald-50">
              {item.name}
            </h3>
            <p className="text-sm text-emerald-100/90 max-w-[260px] mx-auto font-medium">
              {isAsyncManual
                ? '订单已提交，请等待管理员发货或人工履约，可在订单记录中查看进度。'
                : isCodeDelivery
                  ? deliveredCodes.length > 0
                    ? '凭证已即时发放，请及时复制保存（也可随时在购买记录中查看）。'
                    : '凭证已发放到您的订单中，点击下方按钮前往订单列表查看并复制卡密。'
                  : '恭喜，你已成功购买此商品。'}
            </p>
          </motion.div>

          {isCodeDelivery && deliveredCodes.length > 0 && (
            <div className="mt-4 z-10 w-full max-w-xs rounded-lg bg-black/25 border border-white/20 p-3 space-y-2 text-left">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-emerald-100">
                  已发放卡密（{deliveredCodes.length} 条）
                </span>
                <CopyButton
                  value={allCodesText}
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-[11px] text-white hover:bg-white/15 hover:text-white"
                >
                  {({ copied }) => (copied ? '已复制' : '一键复制')}
                </CopyButton>
              </div>
              <div className="max-h-32 overflow-y-auto space-y-1.5 pr-1">
                {deliveredCodes.map((entry, idx) => (
                  <div
                    key={idx}
                    className="rounded bg-black/20 px-2 py-1.5 font-mono text-xs text-white break-all"
                  >
                    <div>{entry.code}</div>
                    {entry.secret && (
                      <div className="text-[11px] text-emerald-100/80 mt-0.5">
                        附加：{entry.secret}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 操作按钮 */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.6 }}
            className="mt-8 z-10 flex flex-col gap-3 w-full max-w-xs"
          >
             {isAvatarFrame && onEquipNow ? (
               <Button
                 className="w-full bg-white text-emerald-600 hover:bg-emerald-50 font-bold border-0 shadow-lg"
                 onClick={onEquipNow}
                 disabled={equipping}
               >
                 {equipping ? (
                   <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                 ) : (
                   <Sparkles className="mr-2 h-4 w-4" />
                 )}
                 {equipping ? '佩戴中...' : '立即佩戴'}
               </Button>
             ) : (
               <Button 
                 className="w-full bg-white text-emerald-600 hover:bg-emerald-50 font-bold border-0 shadow-lg"
                 onClick={onView}
               >
                 {isCodeDelivery ? '去查看卡密 / 订单' : isAsyncManual ? '查看我的订单' : '去查看我的道具'}
                 <ArrowRight className="ml-2 h-4 w-4" />
               </Button>
             )}

             {isAvatarFrame && onEquipNow && (
               <Button
                 variant="ghost"
                 className="w-full text-emerald-50 hover:text-white hover:bg-white/10"
                 onClick={onView}
               >
                 去我的头像框查看
                 <ArrowRight className="ml-1.5 h-4 w-4" />
               </Button>
             )}
             
             <Button 
                variant="ghost" 
                className="w-full text-emerald-100 hover:text-white hover:bg-white/10"
                onClick={onStay}
             >
                留在本页
             </Button>
          </motion.div>
        
        </div>
      </DialogContent>
    </Dialog>
  );
}
