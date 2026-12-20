import { Package, Award, Sparkles, Box, Trophy, KeyRound } from 'lucide-react';
import { ITEM_TYPES } from '@/extensions/shop/utils/itemTypes';

/**
 * Display appropriate icon for item type
 */
export function ItemTypeIcon({ type, className = 'h-5 w-5' }) {
  switch (type) {
    case ITEM_TYPES.AVATAR_FRAME:
      return <Package className={className} />;
    case ITEM_TYPES.BADGE:
      return <Award className={className} />;
    case ITEM_TYPES.DIGITAL_CODE:
      return <KeyRound className={className} />;
    case ITEM_TYPES.PHYSICAL:
      return <Box className={className} />;
    case ITEM_TYPES.PRIZE:
      return <Trophy className={className} />;
    default:
      return <Sparkles className={className} />;
  }
}
