/**
 * 零依赖前端 Canvas 智能压图工具
 * - 默认长边上限 1600px，JPEG 质量 0.82
 * - 小图（< 200 KB 且最长边 <= 1600px）直接透传原图 Data URL 不二次劣化
 * - 透明底公式 PNG 转 JPEG 前铺 #FFFFFF 白底，防止黑底失真
 * - 压缩过程任意解码/画布异常自动降级 FileReader 读取原图，绝不阻塞发送
 */

export const DEFAULT_MAX_EDGE = 1600;
export const DEFAULT_JPEG_QUALITY = 0.82;
export const PASSTHROUGH_MAX_BYTES = 200 * 1024; // 200 KB
export const MAX_RAW_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MB

const PASSTHROUGH_MIME_TYPES = new Set<string>([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp'
]);

export interface CompressImageOptions {
  maxEdge?: number;
  quality?: number;
}

export interface CompressedImageData {
  dataUrl: string;
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
  passthrough?: boolean;
}

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl.length;
  const base64 = dataUrl.slice(commaIdx + 1);
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(1, Math.round((base64.length * 3) / 4) - padding);
}

function readFileAsDataUrl(file: File | Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.startsWith('data:image/')) {
        resolve(reader.result);
      } else {
        reject(new Error('未能读取图片内容，请确认文件未损坏。'));
      }
    };
    reader.onerror = () => reject(new Error('读取图片文件失败，请重试。'));
    reader.readAsDataURL(file);
  });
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
 * 智能压缩图片文件或 Blob：
 * - 非图片或超过 20 MB 直接抛错提示用户
 * - 其余情况下若 Canvas 不可用或压缩失败，降级回 FileReader 透传原图
 */
export async function compressImageFile(
  file: File | Blob,
  options: CompressImageOptions = {}
): Promise<CompressedImageData> {
  const mime = (file.type || '').toLowerCase();
  if (!mime.startsWith('image/')) {
    throw new Error('仅支持上传、粘贴或拖入图片文件（PNG / JPG / WebP 等）。');
  }

  const originalBytes = file.size;
  if (originalBytes > MAX_RAW_IMAGE_BYTES) {
    throw new Error('原始图片体积超过 20 MB，请裁剪后重新上传。');
  }

  const maxEdge = Math.max(320, Math.round(options.maxEdge ?? DEFAULT_MAX_EDGE));
  const quality = Math.max(0.4, Math.min(0.95, options.quality ?? DEFAULT_JPEG_QUALITY));

  let objectUrl: string | null = null;
  try {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      throw new Error('URL.createObjectURL unavailable');
    }
    objectUrl = URL.createObjectURL(file);
    const img = await loadHtmlImage(objectUrl);
    const naturalWidth = img.naturalWidth || img.width;
    const naturalHeight = img.naturalHeight || img.height;

    if (!naturalWidth || !naturalHeight) {
      throw new Error('Invalid image dimensions');
    }

    const longestSide = Math.max(naturalWidth, naturalHeight);

    // 原图已小于 200 KB 且长边 <= maxEdge 时直接透传，避免二次有损压缩劣化公式细节
    if (
      originalBytes < PASSTHROUGH_MAX_BYTES &&
      longestSide <= maxEdge &&
      PASSTHROUGH_MIME_TYPES.has(mime)
    ) {
      const rawDataUrl = await readFileAsDataUrl(file);
      return {
        dataUrl: rawDataUrl,
        originalBytes,
        compressedBytes: estimateDataUrlBytes(rawDataUrl),
        width: naturalWidth,
        height: naturalHeight,
        passthrough: true
      };
    }

    const scale = longestSide > maxEdge ? maxEdge / longestSide : 1;
    const targetWidth = Math.max(1, Math.round(naturalWidth * scale));
    const targetHeight = Math.max(1, Math.round(naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }

    // 先铺纯白底色，防止透明公式截图转 JPEG 后变黑底
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const compressedDataUrl = canvas.toDataURL('image/jpeg', quality);
    if (!compressedDataUrl || !compressedDataUrl.startsWith('data:image/')) {
      throw new Error('Invalid canvas output');
    }

    return {
      dataUrl: compressedDataUrl,
      originalBytes,
      compressedBytes: estimateDataUrlBytes(compressedDataUrl),
      width: targetWidth,
      height: targetHeight,
      passthrough: false
    };
  } catch {
    // 压缩失败时优雅降级回 FileReader 原图，绝不阻塞发送
    const fallbackDataUrl = await readFileAsDataUrl(file);
    return {
      dataUrl: fallbackDataUrl,
      originalBytes,
      compressedBytes: estimateDataUrlBytes(fallbackDataUrl),
      width: 0,
      height: 0,
      passthrough: true
    };
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}
