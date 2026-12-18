import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { useAssetObjectUrl } from '../../lib/db/assets';

export interface ImageLightboxProps {
  src: string | null;
  assetId?: string | null;
  onClose: () => void;
}

export const ImageLightbox: React.FC<ImageLightboxProps> = ({
  src,
  assetId,
  onClose
}) => {
  const resolvedSrc = useAssetObjectUrl(assetId, src);

  useEffect(() => {
    if (!resolvedSrc) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [resolvedSrc, onClose]);

  if (!resolvedSrc) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="查看题目图片原图"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <button
        type="button"
        aria-label="关闭大图预览"
        onClick={onClose}
        className="fixed right-4 top-4 inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/90 text-slate-800 shadow-md transition-colors hover:bg-white"
      >
        <X className="h-5 w-5" />
      </button>
      <img
        src={resolvedSrc}
        alt="题目截图放大预览"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[86dvh] max-w-[94vw] rounded-2xl bg-white object-contain shadow-2xl"
      />
    </div>
  );
};
