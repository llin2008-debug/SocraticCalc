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
      className="sc-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <button
        type="button"
        aria-label="关闭大图预览"
        onClick={onClose}
        className="fixed right-4 top-4 inline-flex h-9 w-9 items-center justify-center rounded-full border border-ink/15 bg-canvas/95 text-ink shadow-md transition-colors hover:bg-canvas"
      >
        <X className="h-5 w-5" />
      </button>
      <img
        src={resolvedSrc}
        alt="题目截图放大预览"
        onClick={(e) => e.stopPropagation()}
        className="sc-modal-panel max-h-[86dvh] max-w-[94vw] rounded-2xl border border-ink/15 bg-white object-contain shadow-2xl"
      />
    </div>
  );
};
