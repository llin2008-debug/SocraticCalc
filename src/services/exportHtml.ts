export interface ExportHtmlOptions {
  /** 导出完成提示用标题（保留供后续原生分享面板使用） */
  shareTitle?: string;
}

export interface ExportHtmlResult {
  ok: boolean;
  fileName: string;
  platform: 'web' | 'capacitor';
  bytes: number;
}

/** 检测是否运行在 Capacitor 原生壳环境中 */
function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
  };
  return Boolean(win.Capacitor?.isNativePlatform?.());
}

/** 清理文件名中的非法字符并确保以 .html 结尾 */
function sanitizeHtmlFilename(rawName: string): string {
  const cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_');
  const base = cleaned || 'socratic-study-guide';
  return base.toLowerCase().endsWith('.html') ? base : `${base}.html`;
}

/**
 * HTML 学案导出统一收口层
 * - Web / PWA 环境：使用 Blob + ObjectURL 触发单文件下载
 * - 原生 App 环境：预留 @capacitor/filesystem + @capacitor/share 切换口
 */
export async function exportStudyGuideHtml(
  htmlContent: string,
  filename: string,
  options: ExportHtmlOptions = {}
): Promise<ExportHtmlResult> {
  const safeFileName = sanitizeHtmlFilename(filename);

  if (isCapacitorNative()) {
    // TODO(Capacitor): 切换为 @capacitor/filesystem 写入文件并调用 @capacitor/share 唤起原生分享
    void options.shareTitle;
    throw new Error('当前版本暂未启用原生 Capacitor 文件分享，请使用 Web/PWA 下载。');
  }

  const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = safeFileName;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } finally {
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  return {
    ok: true,
    fileName: safeFileName,
    platform: 'web',
    bytes: blob.size
  };
}
