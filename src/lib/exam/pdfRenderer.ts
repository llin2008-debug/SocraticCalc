import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  RenderTask
} from 'pdfjs-dist';

type PdfJsModule = typeof import('pdfjs-dist');

let pdfJsPromise: Promise<PdfJsModule> | null = null;

/**
 * 动态懒加载 pdfjs-dist 与本地 Worker（严禁静态导入或请求外部 CDN）
 */
async function getPdfJs(): Promise<PdfJsModule> {
  if (!pdfJsPromise) {
    pdfJsPromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url')
    ]).then(([pdfjs, workerUrlMod]) => {
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrlMod.default;
      return pdfjs;
    });
  }
  return pdfJsPromise;
}

export interface PdfHandle {
  id: string;
  numPages: number;
  fileName?: string;
  /** @internal */
  _loadingTask: PDFDocumentLoadingTask;
  /** @internal */
  _doc: PDFDocumentProxy;
  /** @internal */
  _activeRenderTask: RenderTask | null;
  /** @internal */
  _disposed: boolean;
}

export interface RenderPdfPageOptions {
  maxWidth?: number;
  signal?: AbortSignal;
}

/**
 * 加载本地 PDF 文件并返回轻量文档句柄（支持通过 disposePdfDocument 释放内存）
 */
export async function loadPdfDocument(file: File | Blob): Promise<PdfHandle> {
  const pdfjs = await getPdfJs();
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true
  });

  const doc = await loadingTask.promise;
  return {
    id: `pdf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    numPages: doc.numPages,
    fileName: file instanceof File ? file.name : undefined,
    _loadingTask: loadingTask,
    _doc: doc,
    _activeRenderTask: null,
    _disposed: false
  };
}

/**
 * 释放 Canvas 位图内存，防止移动端 WebView 翻页累积 OOM
 */
export function clearCanvasMemory(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (ctx && canvas.width > 0 && canvas.height > 0) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * 单页懒渲染 PDF 到指定 Canvas（限制最大宽度以兼顾公式清晰度与安卓内存）
 */
export async function renderPdfPageToCanvas(
  handle: PdfHandle,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  options: RenderPdfPageOptions = {}
): Promise<{ width: number; height: number }> {
  if (handle._disposed) {
    throw new Error('PDF 文档已释放，请重新选择文件。');
  }
  if (pageNumber < 1 || pageNumber > handle.numPages) {
    throw new Error(`页码超出范围（1~${handle.numPages}）。`);
  }

  if (handle._activeRenderTask) {
    try {
      handle._activeRenderTask.cancel();
    } catch {
      // 忽略取消旧任务时的竞态异常
    }
    handle._activeRenderTask = null;
  }

  const page = await handle._doc.getPage(pageNumber);

  const onAbort = () => {
    try {
      handle._activeRenderTask?.cancel();
    } catch {
      // 忽略取消异常
    }
  };

  if (options.signal?.aborted) {
    page.cleanup();
    throw new DOMException('PDF render aborted', 'AbortError');
  }
  options.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const maxWidth = Math.max(480, options.maxWidth ?? 1600);
    const baseViewport = page.getViewport({ scale: 1 });
    const rawScale = maxWidth / Math.max(1, baseViewport.width);
    const scale = Math.max(0.5, Math.min(2.2, rawScale));
    const viewport = page.getViewport({ scale });

    const targetWidth = Math.max(1, Math.floor(viewport.width));
    const targetHeight = Math.max(1, Math.floor(viewport.height));

    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('无法获取 Canvas 2D 上下文，请刷新页面重试。');
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetWidth, targetHeight);

    const renderTask = page.render({
      canvas,
      canvasContext: ctx,
      viewport
    });
    handle._activeRenderTask = renderTask;

    try {
      await renderTask.promise;
    } catch (error) {
      const errName = (error as { name?: string } | null)?.name;
      if (errName === 'RenderingCancelledException' || options.signal?.aborted) {
        throw new DOMException('PDF render cancelled', 'AbortError');
      }
      throw error;
    } finally {
      if (handle._activeRenderTask === renderTask) {
        handle._activeRenderTask = null;
      }
    }

    return { width: targetWidth, height: targetHeight };
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    try {
      page.cleanup();
    } catch {
      // 忽略清理异常
    }
  }
}

/**
 * 彻底销毁 PDF 文档句柄并释放底层 Worker 内存
 */
export async function disposePdfDocument(
  handle: PdfHandle | null | undefined
): Promise<void> {
  if (!handle || handle._disposed) return;
  handle._disposed = true;

  if (handle._activeRenderTask) {
    try {
      handle._activeRenderTask.cancel();
    } catch {
      // 忽略取消异常
    }
    handle._activeRenderTask = null;
  }

  try {
    await handle._loadingTask.destroy();
  } catch {
    // 忽略销毁异常
  }
}
