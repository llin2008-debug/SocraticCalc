/**
 * 移动端传图入口复用悬浮菜单（零新增按钮/图标、零新增依赖）
 * - 通过 Portal 挂到 body 并动态夹紧视口边界，避免被输入框外层 overflow-hidden 裁切
 * - 点击「拍照」或「相册 / 文件」同步触发对应隐藏 input 的 .click()，满足浏览器用户手势要求
 */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, ImagePlus } from 'lucide-react';

export interface MobileMediaCapturePopoverProps {
  open: boolean;
  anchorRef: React.RefObject<HTMLElement | null>;
  pickerLabel: string;
  placement?: 'top' | 'bottom';
  onSelectCamera: () => void;
  onSelectPicker: () => void;
  onClose: () => void;
}

export const MobileMediaCapturePopover: React.FC<
  MobileMediaCapturePopoverProps
> = ({
  open,
  anchorRef,
  pickerLabel,
  placement = 'top',
  onSelectCamera,
  onSelectPicker,
  onClose
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor || typeof window === 'undefined') return;
    const rect = anchor.getBoundingClientRect();
    const menuEl = menuRef.current;
    const menuWidth = menuEl?.offsetWidth || 156;
    const menuHeight = menuEl?.offsetHeight || 88;
    const margin = 10;
    const gap = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const left = Math.max(margin, Math.min(rect.left, vw - menuWidth - margin));
    let top =
      placement === 'bottom'
        ? rect.bottom + gap
        : rect.top - menuHeight - gap;

    if (placement === 'top' && top < margin) {
      top = Math.min(vh - menuHeight - margin, rect.bottom + gap);
    } else if (placement === 'bottom' && top + menuHeight > vh - margin) {
      top = Math.max(margin, rect.top - menuHeight - gap);
    }

    setPos({
      top: Math.max(margin, Math.min(top, vh - menuHeight - margin)),
      left
    });
  }, [anchorRef, placement]);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (anchorRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      onClose();
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside, { passive: true });
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open, anchorRef, onClose]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label="选择图片来源"
      data-media-capture-popover="true"
      style={{
        top: pos ? `${pos.top}px` : '-9999px',
        left: pos ? `${pos.left}px` : '-9999px',
        visibility: pos ? 'visible' : 'hidden'
      }}
      className="sc-popover-enter fixed z-[68] min-w-[148px] rounded-xl border border-border bg-canvas p-1 text-ink shadow-xl"
    >
      <button
        type="button"
        role="menuitem"
        data-media-capture-camera="true"
        onClick={() => {
          onClose();
          onSelectCamera();
        }}
        className="sc-pressable flex min-h-[36px] w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ink transition-colors hover:bg-accent-soft hover:text-accent"
      >
        <Camera className="h-3.5 w-3.5 shrink-0 text-accent" />
        <span>拍照</span>
      </button>
      <button
        type="button"
        role="menuitem"
        data-media-capture-picker="true"
        onClick={() => {
          onClose();
          onSelectPicker();
        }}
        className="sc-pressable flex min-h-[36px] w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ink transition-colors hover:bg-surface hover:text-accent"
      >
        <ImagePlus className="h-3.5 w-3.5 shrink-0 text-muted" />
        <span>{pickerLabel}</span>
      </button>
    </div>,
    document.body
  );
};
