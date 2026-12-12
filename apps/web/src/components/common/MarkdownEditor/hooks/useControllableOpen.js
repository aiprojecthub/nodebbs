import { useState, useCallback } from 'react';

/**
 * 统一管理弹窗工具的「非受控（独立按钮）/ 受控（收纳进下拉菜单）」开关状态
 *
 * @param {boolean|undefined} controlledOpen
 * @param {(open: boolean) => void} [controlledOnOpenChange]
 * @returns {{ open: boolean, setOpen: (next: boolean) => void, isControlled: boolean }}
 */
export function useControllableOpen(controlledOpen, controlledOnOpenChange) {
  const isControlled = controlledOpen !== undefined;
  const [internalOpen, setInternalOpen] = useState(false);

  const open = isControlled ? controlledOpen : internalOpen;
  const setOpen = useCallback(
    (next) => {
      if (isControlled) {
        controlledOnOpenChange?.(next);
      } else {
        setInternalOpen(next);
      }
    },
    [isControlled, controlledOnOpenChange],
  );

  return { open, setOpen, isControlled };
}
