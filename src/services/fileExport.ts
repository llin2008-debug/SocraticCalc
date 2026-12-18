import { isCapacitorNative } from './apiEndpoint';

export interface FileExportOptions {
  content: string | Blob;
  fileName: string;
  mimeType: string;
  shareTitle?: string;
}

export interface FileExportResult {
  ok: boolean;
  fileName: string;
  platform: 'web' | 'capacitor';
  bytes: number;
}

/**
 * 清理文件名中的非法字符并补全扩展名
 */
export function sanitizeExportFilename(rawName: string, extension: string): string {
  const cleanExt = extension.startsWith('.') ? extension : `.${extension}`;
  const cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_');
  const base = cleaned || 'socraticcalc-export';
  return base.toLowerCase().endsWith(cleanExt.toLowerCase())
    ? base
    : `${base}${cleanExt}`;
}

/**
 * 通用文件导出统一收口层（供 JSON 全量备份与 Markdown 导出共用，严禁触碰成员 B 的 exportHtml.ts）
 * - Web / PWA：Blob + URL.createObjectURL 触发下载并及时 revokeObjectURL
 * - 原生 App：预留 isCapacitorNative() 分支（@capacitor/filesystem + @capacitor/share）
 */
export async function exportFile(
  options: FileExportOptions
): Promise<FileExportResult> {
  const { content, fileName, mimeType, shareTitle } = options;

  if (isCapacitorNative()) {
    // TODO(Capacitor): 切换为 @capacitor/filesystem 写入缓存目录并调用 @capacitor/share 唤起原生分享面板
    void shareTitle;
    throw new Error('当前版本暂未启用原生 Capacitor 文件分享，请使用 Web/PWA 下载。');
  }

  const blob =
    content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);

  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } finally {
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 10_000);
  }

  return {
    ok: true,
    fileName,
    platform: 'web',
    bytes: blob.size
  };
}
