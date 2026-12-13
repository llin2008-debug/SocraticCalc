export const DEFAULT_MAX_IMAGE_DIMENSION = 1280;
export const DEFAULT_JPEG_QUALITY = 0.8;
export const MAX_RAW_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MB

export interface CompressImageOptions {
  maxDimension?: number;
  quality?: number;
}

export interface CompressedImageResult {
  dataUrl: string;
  width: number;
  height: number;
  approxBytes: number;
  mimeType: 'image/jpeg';
}

/**
 * 从粘贴事件 DataTransfer 中提取第一张图片文件，支持 Ctrl+V 直接贴图
 */
export function extractImageFileFromClipboard(
  clipboardData: DataTransfer | null
): File | null {
  if (!clipboardData) return null;

  if (clipboardData.items && clipboardData.items.length > 0) {
    for (let i = 0; i < clipboardData.items.length; i += 1) {
      const item = clipboardData.items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) return file;
      }
    }
  }

  if (clipboardData.files && clipboardData.files.length > 0) {
    for (let i = 0; i < clipboardData.files.length; i += 1) {
      const file = clipboardData.files[i];
      if (file.type.startsWith('image/')) {
        return file;
      }
    }
  }

  return null;
}

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl.length;
  const base64 = dataUrl.slice(commaIdx + 1);
  return Math.max(1, Math.round((base64.length * 3) / 4));
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码失败，请确认文件为常见图片格式。'));
    img.src = src;
  });
}

/**
 * 通过 Canvas 轻量压缩图片：
 * - 等比缩放至最长边 ≤ 1280px（小图不放大）
 * - 先填充纯白底色再绘制，防止透明底公式 PNG 转为 JPEG 后变黑底
 * - 输出 JPEG（质量 0.8）Base64 DataURL
 */
export async function compressImageFile(
  file: File,
  options: CompressImageOptions = {}
): Promise<CompressedImageResult> {
  if (!file.type || !file.type.startsWith('image/')) {
    throw new Error('仅支持上传或粘贴图片文件（PNG / JPG / WebP 等）。');
  }

  if (file.size > MAX_RAW_IMAGE_BYTES) {
    throw new Error('原始图片体积超过 20 MB，请裁剪后重新上传。');
  }

  const maxDimension = options.maxDimension ?? DEFAULT_MAX_IMAGE_DIMENSION;
  const quality = options.quality ?? DEFAULT_JPEG_QUALITY;
  const objectUrl = URL.createObjectURL(file);

  try {
    const img = await loadHtmlImage(objectUrl);
    const naturalWidth = img.naturalWidth || img.width;
    const naturalHeight = img.naturalHeight || img.height;

    if (!naturalWidth || !naturalHeight) {
      throw new Error('未能识别图片尺寸，请尝试重新截图或更换图片。');
    }

    const longestSide = Math.max(naturalWidth, naturalHeight);
    const scale = longestSide > maxDimension ? maxDimension / longestSide : 1;
    const targetWidth = Math.max(1, Math.round(naturalWidth * scale));
    const targetHeight = Math.max(1, Math.round(naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('浏览器画布初始化失败，无法压缩图片。');
    }

    // 先铺纯白底色，防止带透明通道的公式截图转 JPEG 后背景变黑
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      throw new Error('图片压缩输出异常，请重试。');
    }

    return {
      dataUrl,
      width: targetWidth,
      height: targetHeight,
      approxBytes: estimateDataUrlBytes(dataUrl),
      mimeType: 'image/jpeg'
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}
