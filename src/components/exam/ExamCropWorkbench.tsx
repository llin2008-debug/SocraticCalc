import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Crop,
  Download,
  FileText,
  FileUp,
  Hand,
  ImagePlus,
  Loader2,
  Sparkles,
  Trash2,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import { extractImageFileFromClipboard } from '../chat/imageUtils';
import { blobToDataUrl, dataUrlToBlob } from '../../lib/db/assets';
import {
  addQuestionsBatch,
  createDemoFullExamPageBlob,
  createExamSet
} from '../../lib/db/examSetRepo';
import {
  clearCanvasMemory,
  disposePdfDocument,
  loadPdfDocument,
  renderPdfPageToCanvas,
  type PdfHandle
} from '../../lib/exam/pdfRenderer';
import { extractQuestionTextFromImage } from '../../lib/exam/questionOcr';
import { createStudyDocAsync } from '../../lib/rag/examStorage';
import { exportFile, sanitizeExportFilename } from '../../services/fileExport';
import type { ExamSet } from '../../types/examSet';
import type { SubjectType } from '../../types/rag';
import type { ModelConfig } from '../../types/settings';
import { MathMarkdown } from '../common/MathMarkdown';

export interface ExamCropWorkbenchProps {
  open: boolean;
  modelConfig: ModelConfig;
  existingExamSets: ExamSet[];
  initialTargetExamSetId?: string | null;
  initialPdfFile?: File | null;
  onConsumeInitialPdfFile?: () => void;
  onRagDocsMutated?: () => void;
  onClose: () => void;
  onArchived: (result: { examSet: ExamSet; addedCount: number }) => void;
}

interface NormalizedBox {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  extractedText: string;
}

interface StagedCropItem {
  id: string;
  label: string;
  blob: Blob;
  previewUrl: string;
  width: number;
  height: number;
  extractedText: string;
  pageLabel: string;
}

type WorkbenchMode = 'crop' | 'pan';
type CornerHandle = 'nw' | 'ne' | 'sw' | 'se';
type SourceKind = 'none' | 'pdf' | 'images';

type PointerDragState =
  | {
      kind: 'draw';
      pointerId: number;
      startX: number;
      startY: number;
      currentX: number;
      currentY: number;
    }
  | {
      kind: 'move';
      pointerId: number;
      boxId: string;
      startPointerX: number;
      startPointerY: number;
      originBox: NormalizedBox;
    }
  | {
      kind: 'resize';
      pointerId: number;
      boxId: string;
      corner: CornerHandle;
      startPointerX: number;
      startPointerY: number;
      originBox: NormalizedBox;
    }
  | {
      kind: 'pan';
      pointerId: number;
      startClientX: number;
      startClientY: number;
      originPanX: number;
      originPanY: number;
    };

const MIN_BOX_NORM = 0.035;
const MAX_CROP_DIMENSION = 1400;
const CROP_JPEG_QUALITY = 0.85;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function makeTempId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function stripExtension(fileName: string): string {
  return fileName.replace(/\.[^/.]+$/, '').trim();
}

function parseTagsInput(raw: string): string[] {
  return raw
    .split(/[,，、\s]+/)
    .map((t) => t.trim())
    .filter((t, idx, arr) => t.length > 0 && arr.indexOf(t) === idx)
    .slice(0, 8);
}

async function cropCanvasBoxToBlob(
  sourceCanvas: HTMLCanvasElement,
  box: NormalizedBox
): Promise<{ blob: Blob; width: number; height: number }> {
  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;
  if (srcW <= 0 || srcH <= 0) {
    throw new Error('当前画布尚未渲染完成，无法裁剪。');
  }

  const sx = Math.max(0, Math.floor(box.x * srcW));
  const sy = Math.max(0, Math.floor(box.y * srcH));
  const sw = Math.max(8, Math.min(srcW - sx, Math.round(box.width * srcW)));
  const sh = Math.max(8, Math.min(srcH - sy, Math.round(box.height * srcH)));

  const longest = Math.max(sw, sh);
  const scale = longest > MAX_CROP_DIMENSION ? MAX_CROP_DIMENSION / longest : 1;
  const outW = Math.max(1, Math.round(sw * scale));
  const outH = Math.max(1, Math.round(sh * scale));

  const tempCanvas = document.createElement('canvas');
  tempCanvas.width = outW;
  tempCanvas.height = outH;

  try {
    const ctx = tempCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('浏览器画布初始化失败，无法导出裁剪图片。');
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, outW, outH);

    const blob = await new Promise<Blob | null>((resolve) => {
      if (typeof tempCanvas.toBlob === 'function') {
        tempCanvas.toBlob((res) => resolve(res), 'image/jpeg', CROP_JPEG_QUALITY);
      } else {
        resolve(null);
      }
    });

    if (blob) {
      return { blob, width: outW, height: outH };
    }

    const fallbackUrl = tempCanvas.toDataURL('image/jpeg', CROP_JPEG_QUALITY);
    return {
      blob: dataUrlToBlob(fallbackUrl).blob,
      width: outW,
      height: outH
    };
  } finally {
    tempCanvas.width = 0;
    tempCanvas.height = 0;
  }
}

export const ExamCropWorkbench: React.FC<ExamCropWorkbenchProps> = ({
  open,
  modelConfig,
  existingExamSets,
  initialTargetExamSetId,
  initialPdfFile,
  onConsumeInitialPdfFile,
  onRagDocsMutated,
  onClose,
  onArchived
}) => {
  // 目标试卷设置
  const [targetMode, setTargetMode] = useState<'create' | 'append'>('create');
  const [selectedExamSetId, setSelectedExamSetId] = useState<string>('');
  const [examTitle, setExamTitle] = useState('');
  const [examCourse, setExamCourse] = useState<SubjectType>('calculus');
  const [examYear, setExamYear] = useState('');
  const [examTagsRaw, setExamTagsRaw] = useState('');

  // 来源状态：PDF（单页懒渲染）或多图队列
  const [sourceKind, setSourceKind] = useState<SourceKind>('none');
  const [sourceTitle, setSourceTitle] = useState('');
  const [pdfPageCount, setPdfPageCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [imagePages, setImagePages] = useState<File[]>([]);
  const [isRenderingPage, setIsRenderingPage] = useState(false);
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0
  });

  // 框选与缩放平移状态
  const [mode, setMode] = useState<WorkbenchMode>('crop');
  const [zoom, setZoom] = useState(1);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [activeBoxes, setActiveBoxes] = useState<NormalizedBox[]>([]);
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null);
  const [draftBox, setDraftBox] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  // 已暂存题目列表（跨页保留）
  const [stagedCrops, setStagedCrops] = useState<StagedCropItem[]>([]);
  const [expandedTextIds, setExpandedTextIds] = useState<Record<string, boolean>>({});
  const [ocrLoadingId, setOcrLoadingId] = useState<string | null>(null);
  const [mdPreviewModal, setMdPreviewModal] = useState<{
    title: string;
    subject: SubjectType;
    markdown: string;
    saving: boolean;
  } | null>(null);
  const [isArchiving, setIsArchiving] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusTip, setStatusTip] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const pdfHandleRef = useRef<PdfHandle | null>(null);
  const renderAbortRef = useRef<AbortController | null>(null);
  const ocrAbortRef = useRef<AbortController | null>(null);
  const dragRef = useRef<PointerDragState | null>(null);
  const pinchStateRef = useRef<{
    initialDistance: number;
    initialZoom: number;
  } | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const stagedCropsRef = useRef<StagedCropItem[]>([]);

  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const multiImageInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  stagedCropsRef.current = stagedCrops;

  const revokeAllStagedPreviews = useCallback((items: StagedCropItem[]) => {
    for (const item of items) {
      URL.revokeObjectURL(item.previewUrl);
    }
  }, []);

  const resetWorkbenchResources = useCallback(() => {
    renderAbortRef.current?.abort();
    renderAbortRef.current = null;
    ocrAbortRef.current?.abort();
    ocrAbortRef.current = null;

    if (pdfHandleRef.current) {
      void disposePdfDocument(pdfHandleRef.current);
      pdfHandleRef.current = null;
    }
    clearCanvasMemory(canvasRef.current);
    revokeAllStagedPreviews(stagedCropsRef.current);
    stagedCropsRef.current = [];
  }, [revokeAllStagedPreviews]);

  // 打开或关闭弹窗时初始化/清理状态与内存
  useEffect(() => {
    if (!open) {
      resetWorkbenchResources();
      setSourceKind('none');
      setSourceTitle('');
      setPdfPageCount(0);
      setCurrentPage(1);
      setImagePages([]);
      setCanvasSize({ width: 0, height: 0 });
      setActiveBoxes([]);
      setSelectedBoxId(null);
      setDraftBox(null);
      setStagedCrops([]);
      setExpandedTextIds({});
      setZoom(1);
      setPanOffset({ x: 0, y: 0 });
      setMode('crop');
      setStatusError(null);
      setStatusTip(null);
      setMdPreviewModal(null);
      return;
    }

    if (initialTargetExamSetId && existingExamSets.some((s) => s.id === initialTargetExamSetId)) {
      setTargetMode('append');
      setSelectedExamSetId(initialTargetExamSetId);
    } else if (existingExamSets.length > 0 && targetMode === 'append' && !selectedExamSetId) {
      setSelectedExamSetId(existingExamSets[0].id);
    } else if (existingExamSets.length === 0) {
      setTargetMode('create');
    }
  }, [open, initialTargetExamSetId, existingExamSets]);

  // 卸载兜底释放
  useEffect(() => {
    return () => {
      resetWorkbenchResources();
    };
  }, [resetWorkbenchResources]);

  const totalPages =
    sourceKind === 'pdf'
      ? pdfPageCount
      : sourceKind === 'images'
        ? imagePages.length
        : 0;

  // 渲染当前 PDF 页或图片页到唯一 Canvas
  useEffect(() => {
    if (!open || sourceKind === 'none' || totalPages === 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    renderAbortRef.current?.abort();
    const controller = new AbortController();
    renderAbortRef.current = controller;

    setIsRenderingPage(true);
    setCanvasSize({ width: 0, height: 0 });
    setStatusError(null);
    clearCanvasMemory(canvas);

    const run = async () => {
      if (sourceKind === 'pdf') {
        const handle = pdfHandleRef.current;
        if (!handle) return;
        const size = await renderPdfPageToCanvas(handle, currentPage, canvas, {
          maxWidth: 1600,
          signal: controller.signal
        });
        if (!controller.signal.aborted) {
          setCanvasSize(size);
        }
        return;
      }

      const file = imagePages[currentPage - 1];
      if (!file) return;
      const tempUrl = URL.createObjectURL(file);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error(`图片「${file.name}」解码失败。`));
          el.src = tempUrl;
        });
        if (controller.signal.aborted) return;

        const naturalW = img.naturalWidth || img.width;
        const naturalH = img.naturalHeight || img.height;
        const maxSide = 1800;
        const longest = Math.max(naturalW, naturalH);
        const scale = longest > maxSide ? maxSide / longest : 1;
        const targetW = Math.max(1, Math.round(naturalW * scale));
        const targetH = Math.max(1, Math.round(naturalH * scale));

        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('浏览器画布初始化失败。');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        setCanvasSize({ width: targetW, height: targetH });
      } finally {
        URL.revokeObjectURL(tempUrl);
      }
    };

    void run()
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setStatusError(err instanceof Error ? err.message : '页面渲染失败，请重试。');
      })
      .finally(() => {
        if (renderAbortRef.current === controller) {
          setIsRenderingPage(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [open, sourceKind, currentPage, totalPages, imagePages]);

  const nextQuestionSequence = useMemo(
    () => stagedCrops.length + activeBoxes.length + 1,
    [stagedCrops.length, activeBoxes.length]
  );

  // 把当前页选框裁剪压缩进 stagedCrops（用于翻页保留 & 防止旧页 Canvas 占内存）
  const stageCurrentPageBoxes = useCallback(async (): Promise<StagedCropItem[]> => {
    const canvas = canvasRef.current;
    if (!canvas || activeBoxes.length === 0) return [];

    const pageLabel =
      totalPages > 1 ? `第 ${currentPage} 页` : sourceTitle || '当前页';
    const created: StagedCropItem[] = [];

    for (const box of activeBoxes) {
      const { blob, width, height } = await cropCanvasBoxToBlob(canvas, box);
      const previewUrl = URL.createObjectURL(blob);
      created.push({
        id: box.id,
        label: box.label,
        blob,
        previewUrl,
        width,
        height,
        extractedText: box.extractedText,
        pageLabel
      });
    }

    setStagedCrops((prev) => [...prev, ...created]);
    setActiveBoxes([]);
    setSelectedBoxId(null);
    return created;
  }, [activeBoxes, currentPage, sourceTitle, totalPages]);

  const handleImportPdf = async (file: File) => {
    setStatusError(null);
    setStatusTip(null);

    try {
      if (activeBoxes.length > 0) {
        await stageCurrentPageBoxes();
      }
      if (pdfHandleRef.current) {
        await disposePdfDocument(pdfHandleRef.current);
        pdfHandleRef.current = null;
      }

      setIsRenderingPage(true);
      const handle = await loadPdfDocument(file);
      pdfHandleRef.current = handle;
      setSourceKind('pdf');
      setSourceTitle(file.name);
      setImagePages([]);
      setPdfPageCount(handle.numPages);
      setCurrentPage(1);
      setZoom(1);
      setPanOffset({ x: 0, y: 0 });
      if (!examTitle.trim()) {
        setExamTitle(stripExtension(file.name));
      }
      setStatusTip(`已载入 PDF「${file.name}」（共 ${handle.numPages} 页），在画布拖动即可框选多道题。`);
    } catch (err) {
      setIsRenderingPage(false);
      setStatusError(
        err instanceof Error ? err.message : 'PDF 加载失败，请确认文件未加密或未损坏。'
      );
    }
  };

  useEffect(() => {
    if (!open || !initialPdfFile) return;
    onConsumeInitialPdfFile?.();
    void handleImportPdf(initialPdfFile);
  }, [open, initialPdfFile]);

  const handleAppendImages = useCallback(
    async (files: File[], tipPrefix: string) => {
      const validImages = files.filter((f) => f.type.startsWith('image/'));
      if (validImages.length === 0) {
        setStatusError('未检测到有效图片文件（支持 PNG / JPG / WebP）。');
        return;
      }

      setStatusError(null);

      try {
        if (activeBoxes.length > 0) {
          await stageCurrentPageBoxes();
        }
        if (pdfHandleRef.current) {
          await disposePdfDocument(pdfHandleRef.current);
          pdfHandleRef.current = null;
        }

        setSourceKind('images');
        setPdfPageCount(0);

        if (sourceKind === 'images' && imagePages.length > 0) {
          const nextStartPage = imagePages.length + 1;
          setImagePages((prev) => [...prev, ...validImages]);
          setCurrentPage(nextStartPage);
        } else {
          setImagePages(validImages);
          setCurrentPage(1);
          setSourceTitle(validImages[0].name);
          if (!examTitle.trim()) {
            setExamTitle(stripExtension(validImages[0].name));
          }
        }

        setZoom(1);
        setPanOffset({ x: 0, y: 0 });
        setStatusTip(`${tipPrefix} ${validImages.length} 张试卷图片，可逐页框选切题。`);
      } catch (err) {
        setStatusError(err instanceof Error ? err.message : '图片导入失败。');
      }
    },
    [activeBoxes.length, examTitle, imagePages.length, sourceKind, stageCurrentPageBoxes]
  );

  // 工作台激活时监听 Ctrl+V 剪贴板直贴图片
  useEffect(() => {
    if (!open) return;
    const handlePaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
      ) {
        return;
      }
      const imageFile = extractImageFileFromClipboard(event.clipboardData);
      if (!imageFile) return;
      event.preventDefault();
      void handleAppendImages([imageFile], '已从剪贴板粘贴');
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [open, handleAppendImages]);

  const handleLoadDemoPage = async () => {
    try {
      const demoFile = await createDemoFullExamPageBlob();
      await handleAppendImages([demoFile], '已加载演示试卷页');
      if (!examTitle.trim()) {
        setExamTitle('2026 高数期末模拟切题卷（演示）');
      }
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : '加载演示卷页失败。');
    }
  };

  const handleChangePage = async (targetPage: number) => {
    if (targetPage < 1 || targetPage > totalPages || targetPage === currentPage) {
      return;
    }
    try {
      if (activeBoxes.length > 0) {
        await stageCurrentPageBoxes();
      }
      setZoom(1);
      setPanOffset({ x: 0, y: 0 });
      setCurrentPage(targetPage);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : '翻页暂存选框失败。');
    }
  };

  const getNormalizedPoint = (clientX: number, clientY: number): { x: number; y: number } => {
    const overlay = overlayRef.current;
    if (!overlay) return { x: 0, y: 0 };
    const rect = overlay.getBoundingClientRect();
    const x = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const y = clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1);
    return { x, y };
  };

  const handleCanvasPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (isRenderingPage || canvasSize.width === 0) return;

    activePointersRef.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY
    });

    // 双指捏合缩放检测
    if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      pinchStateRef.current = {
        initialDistance: Math.max(1, dist),
        initialZoom: zoom
      };
      dragRef.current = null;
      setDraftBox(null);
      return;
    }

    if (event.button !== 0 && event.pointerType === 'mouse') return;

    event.currentTarget.setPointerCapture(event.pointerId);

    if (mode === 'pan') {
      dragRef.current = {
        kind: 'pan',
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        originPanX: panOffset.x,
        originPanY: panOffset.y
      };
      return;
    }

    const pt = getNormalizedPoint(event.clientX, event.clientY);
    setSelectedBoxId(null);
    dragRef.current = {
      kind: 'draw',
      pointerId: event.pointerId,
      startX: pt.x,
      startY: pt.y,
      currentX: pt.x,
      currentY: pt.y
    };
    setDraftBox({ x: pt.x, y: pt.y, width: 0, height: 0 });
  };

  const handleBoxPointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
    box: NormalizedBox
  ) => {
    if (mode !== 'crop') return;
    event.stopPropagation();
    overlayRef.current?.setPointerCapture(event.pointerId);
    setSelectedBoxId(box.id);

    const pt = getNormalizedPoint(event.clientX, event.clientY);
    dragRef.current = {
      kind: 'move',
      pointerId: event.pointerId,
      boxId: box.id,
      startPointerX: pt.x,
      startPointerY: pt.y,
      originBox: box
    };
  };

  const handleCornerPointerDown = (
    event: React.PointerEvent<HTMLButtonElement>,
    box: NormalizedBox,
    corner: CornerHandle
  ) => {
    if (mode !== 'crop') return;
    event.stopPropagation();
    overlayRef.current?.setPointerCapture(event.pointerId);
    setSelectedBoxId(box.id);

    const pt = getNormalizedPoint(event.clientX, event.clientY);
    dragRef.current = {
      kind: 'resize',
      pointerId: event.pointerId,
      boxId: box.id,
      corner,
      startPointerX: pt.x,
      startPointerY: pt.y,
      originBox: box
    };
  };

  const handleCanvasPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (activePointersRef.current.has(event.pointerId)) {
      activePointersRef.current.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY
      });
    }

    if (activePointersRef.current.size === 2 && pinchStateRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const ratio = dist / pinchStateRef.current.initialDistance;
      setZoom(clamp(Number((pinchStateRef.current.initialZoom * ratio).toFixed(2)), 1, 3));
      return;
    }

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    if (drag.kind === 'pan') {
      const dx = event.clientX - drag.startClientX;
      const dy = event.clientY - drag.startClientY;
      setPanOffset({
        x: clamp(drag.originPanX + dx, -480, 480),
        y: clamp(drag.originPanY + dy, -480, 480)
      });
      return;
    }

    const pt = getNormalizedPoint(event.clientX, event.clientY);

    if (drag.kind === 'draw') {
      drag.currentX = pt.x;
      drag.currentY = pt.y;
      setDraftBox({
        x: Math.min(drag.startX, pt.x),
        y: Math.min(drag.startY, pt.y),
        width: Math.abs(pt.x - drag.startX),
        height: Math.abs(pt.y - drag.startY)
      });
      return;
    }

    if (drag.kind === 'move') {
      const dx = pt.x - drag.startPointerX;
      const dy = pt.y - drag.startPointerY;
      const nextX = clamp(drag.originBox.x + dx, 0, 1 - drag.originBox.width);
      const nextY = clamp(drag.originBox.y + dy, 0, 1 - drag.originBox.height);
      setActiveBoxes((prev) =>
        prev.map((b) =>
          b.id === drag.boxId ? { ...b, x: nextX, y: nextY } : b
        )
      );
      return;
    }

    if (drag.kind === 'resize') {
      const orig = drag.originBox;
      let left = orig.x;
      let top = orig.y;
      let right = orig.x + orig.width;
      let bottom = orig.y + orig.height;

      if (drag.corner === 'nw' || drag.corner === 'sw') {
        left = clamp(pt.x, 0, right - MIN_BOX_NORM);
      }
      if (drag.corner === 'ne' || drag.corner === 'se') {
        right = clamp(pt.x, left + MIN_BOX_NORM, 1);
      }
      if (drag.corner === 'nw' || drag.corner === 'ne') {
        top = clamp(pt.y, 0, bottom - MIN_BOX_NORM);
      }
      if (drag.corner === 'sw' || drag.corner === 'se') {
        bottom = clamp(pt.y, top + MIN_BOX_NORM, 1);
      }

      setActiveBoxes((prev) =>
        prev.map((b) =>
          b.id === drag.boxId
            ? {
                ...b,
                x: left,
                y: top,
                width: right - left,
                height: bottom - top
              }
            : b
        )
      );
    }
  };

  const handleCanvasPointerUpOrCancel = (
    event: React.PointerEvent<HTMLDivElement>
  ) => {
    activePointersRef.current.delete(event.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStateRef.current = null;
    }

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;

    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // 忽略释放异常
    }

    if (drag.kind === 'draw') {
      const x = Math.min(drag.startX, drag.currentX);
      const y = Math.min(drag.startY, drag.currentY);
      const width = Math.abs(drag.currentX - drag.startX);
      const height = Math.abs(drag.currentY - drag.startY);
      setDraftBox(null);

      if (width >= MIN_BOX_NORM && height >= MIN_BOX_NORM) {
        const newBox: NormalizedBox = {
          id: makeTempId('crop'),
          label: `第 ${nextQuestionSequence} 题`,
          x,
          y,
          width,
          height,
          extractedText: ''
        };
        setActiveBoxes((prev) => [...prev, newBox]);
        setSelectedBoxId(newBox.id);
      }
    }
  };

  const handleUpdateCropLabel = (id: string, isStaged: boolean, nextLabel: string) => {
    if (isStaged) {
      setStagedCrops((prev) =>
        prev.map((item) => (item.id === id ? { ...item, label: nextLabel } : item))
      );
    } else {
      setActiveBoxes((prev) =>
        prev.map((box) => (box.id === id ? { ...box, label: nextLabel } : box))
      );
    }
  };

  const handleUpdateCropText = (id: string, isStaged: boolean, nextText: string) => {
    if (isStaged) {
      setStagedCrops((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, extractedText: nextText } : item
        )
      );
    } else {
      setActiveBoxes((prev) =>
        prev.map((box) =>
          box.id === id ? { ...box, extractedText: nextText } : box
        )
      );
    }
  };

  const handleDeleteCropItem = (id: string, isStaged: boolean) => {
    if (isStaged) {
      setStagedCrops((prev) => {
        const target = prev.find((item) => item.id === id);
        if (target) {
          URL.revokeObjectURL(target.previewUrl);
        }
        return prev.filter((item) => item.id !== id);
      });
    } else {
      setActiveBoxes((prev) => prev.filter((box) => box.id !== id));
      if (selectedBoxId === id) {
        setSelectedBoxId(null);
      }
    }
  };

  const handleRunOcrForItem = async (
    id: string,
    isStaged: boolean,
    indexHint: number
  ) => {
    if (ocrLoadingId) return;
    setStatusError(null);
    setOcrLoadingId(id);

    ocrAbortRef.current?.abort();
    const controller = new AbortController();
    ocrAbortRef.current = controller;

    try {
      let blob: Blob;
      if (isStaged) {
        const found = stagedCrops.find((s) => s.id === id);
        if (!found) return;
        blob = found.blob;
      } else {
        const box = activeBoxes.find((b) => b.id === id);
        const canvas = canvasRef.current;
        if (!box || !canvas) return;
        const cropped = await cropCanvasBoxToBlob(canvas, box);
        blob = cropped.blob;
      }

      const dataUrl = await blobToDataUrl(blob);
      const res = await extractQuestionTextFromImage({
        modelConfig,
        imageDataUrl: dataUrl,
        demoIndex: indexHint,
        signal: controller.signal
      });

      if (controller.signal.aborted) return;
      handleUpdateCropText(id, isStaged, res.text);
      setExpandedTextIds((prev) => ({ ...prev, [id]: true }));
      setStatusTip(
        res.isDemo
          ? '演示模式已回显预置题干，可直接微调上下标后归档。'
          : '已识别并回显题干文本，可按需手动微调上下标。'
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      setStatusError(
        err instanceof Error ? err.message : '识图提取题干失败，请检查模型设置。'
      );
    } finally {
      if (ocrAbortRef.current === controller) {
        setOcrLoadingId(null);
      }
    }
  };

  const handleOcrToMarkdown = async (
    id: string,
    isStaged: boolean,
    label: string,
    indexHint: number
  ) => {
    if (ocrLoadingId) return;
    setStatusError(null);
    setOcrLoadingId(id);

    ocrAbortRef.current?.abort();
    const controller = new AbortController();
    ocrAbortRef.current = controller;

    try {
      let blob: Blob;
      if (isStaged) {
        const found = stagedCrops.find((s) => s.id === id);
        if (!found) return;
        blob = found.blob;
      } else {
        const box = activeBoxes.find((b) => b.id === id);
        const canvas = canvasRef.current;
        if (!box || !canvas) return;
        const cropped = await cropCanvasBoxToBlob(canvas, box);
        blob = cropped.blob;
      }

      const dataUrl = await blobToDataUrl(blob);
      const res = await extractQuestionTextFromImage({
        modelConfig,
        imageDataUrl: dataUrl,
        demoIndex: indexHint,
        signal: controller.signal
      });
      if (controller.signal.aborted) return;

      const docTitle = `${examTitle.trim() || sourceTitle || '切题转Markdown'} · ${label}`;
      const formattedMd = `# ${docTitle}\n\n## ${label}\n\n${res.text.trim()}\n`;
      handleUpdateCropText(id, isStaged, res.text);
      setMdPreviewModal({
        title: docTitle,
        subject: examCourse,
        markdown: formattedMd,
        saving: false
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      setStatusError(
        err instanceof Error ? err.message : '识别为 Markdown 失败，请检查模型配置。'
      );
    } finally {
      if (ocrAbortRef.current === controller) {
        setOcrLoadingId(null);
      }
    }
  };

  const handleSaveMdPreviewToRag = async () => {
    if (!mdPreviewModal || mdPreviewModal.saving) return;
    setMdPreviewModal((prev) => (prev ? { ...prev, saving: true } : null));
    try {
      const res = await createStudyDocAsync({
        title: mdPreviewModal.title.trim() || '切题识别题目',
        markdown: mdPreviewModal.markdown,
        subjectMode: mdPreviewModal.subject
      });
      if (!res.ok) {
        setStatusError(res.error);
        setMdPreviewModal((prev) => (prev ? { ...prev, saving: false } : null));
        return;
      }
      onRagDocsMutated?.();
      setMdPreviewModal(null);
      setStatusTip(`已将「${res.doc.title}」存入本地真题库（共 ${res.chunks.length} 块），可立即被 RAG 检索。`);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : '存入真题库失败。');
      setMdPreviewModal((prev) => (prev ? { ...prev, saving: false } : null));
    }
  };

  const handleExportMdPreview = async () => {
    if (!mdPreviewModal) return;
    const fileName = sanitizeExportFilename(mdPreviewModal.title || 'cropped-problem', '.md');
    await exportFile({
      content: mdPreviewModal.markdown,
      fileName,
      mimeType: 'text/markdown;charset=utf-8',
      shareTitle: mdPreviewModal.title
    });
  };

  const totalSelectedCount = stagedCrops.length + activeBoxes.length;

  const handleArchiveAll = async () => {
    if (totalSelectedCount === 0 || isArchiving) return;

    if (targetMode === 'append' && !selectedExamSetId) {
      setStatusError('请先选择要追加的目标试卷。');
      return;
    }

    setIsArchiving(true);
    setStatusError(null);

    try {
      const pendingItems: Array<{
        label: string;
        blob: Blob;
        width: number;
        height: number;
        extractedText: string;
      }> = stagedCrops.map((item) => ({
        label: item.label,
        blob: item.blob,
        width: item.width,
        height: item.height,
        extractedText: item.extractedText
      }));

      if (activeBoxes.length > 0) {
        const canvas = canvasRef.current;
        if (!canvas) {
          throw new Error('当前画布尚未就绪，无法归档当前页选框。');
        }
        for (const box of activeBoxes) {
          const cropped = await cropCanvasBoxToBlob(canvas, box);
          pendingItems.push({
            label: box.label,
            blob: cropped.blob,
            width: cropped.width,
            height: cropped.height,
            extractedText: box.extractedText
          });
        }
      }

      if (pendingItems.length === 0) {
        throw new Error('请先在试卷画布上框选至少 1 道题目。');
      }

      let targetSet: ExamSet;
      if (targetMode === 'append') {
        const found = existingExamSets.find((s) => s.id === selectedExamSetId);
        if (!found) {
          throw new Error('所选目标试卷不存在，请改用「新建试卷」。');
        }
        targetSet = found;
      } else {
        targetSet = await createExamSet({
          title: examTitle.trim() || sourceTitle || '未命名期末试卷',
          course: examCourse,
          year: examYear.trim() || undefined,
          tags: parseTagsInput(examTagsRaw)
        });
      }

      await addQuestionsBatch(
        targetSet.id,
        pendingItems.map((item) => ({
          label: item.label,
          blob: item.blob,
          width: item.width,
          height: item.height,
          extractedText: item.extractedText,
          status: 'todo'
        }))
      );

      // 资源清理交由父组件关闭工作台后（open=false）统一释放，避免已卸载前撤回预览 ObjectURL 触发 ERR_FILE_NOT_FOUND
      onArchived({ examSet: targetSet, addedCount: pendingItems.length });
    } catch (err) {
      setStatusError(
        err instanceof Error ? err.message : '归档题目失败，请稍后重试。'
      );
    } finally {
      setIsArchiving(false);
    }
  };

  if (!open) return null;

  const selectedBox = activeBoxes.find((b) => b.id === selectedBoxId) ?? null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="整卷导入与多题框选切题工作台"
      className="fixed inset-0 z-40 flex flex-col bg-surface text-ink"
    >
      {/* 顶部栏 */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-ink/10 bg-canvas px-3 py-2.5 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <Crop className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold text-ink sm:text-base">
              整卷导入与画布切题工作台
            </h2>
            <p className="hidden truncate text-[11px] text-muted sm:block">
              支持 PDF 逐页渲染、多图、拍照与 Ctrl+V 贴图 · 框选后离线压缩归档
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
        >
          <X className="h-4 w-4" />
          <span>关闭</span>
        </button>
      </header>

      {/* 主体滚动容器 */}
      <div className="flex-1 overflow-y-auto px-3 py-3 sm:px-4">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-3">
          {/* 1. 目标试卷配置 + 来源导入按钮 */}
          <section className="rounded-2xl border border-ink/10 bg-canvas p-3.5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-xl border border-ink/15 bg-surface p-0.5 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setTargetMode('create')}
                  className={`rounded-lg px-2.5 py-1 transition-colors ${
                    targetMode === 'create'
                      ? 'bg-canvas font-semibold text-accent shadow-sm'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  新建试卷
                </button>
                <button
                  type="button"
                  disabled={existingExamSets.length === 0}
                  onClick={() => {
                    setTargetMode('append');
                    if (!selectedExamSetId && existingExamSets[0]) {
                      setSelectedExamSetId(existingExamSets[0].id);
                    }
                  }}
                  className={`rounded-lg px-2.5 py-1 transition-colors disabled:opacity-45 ${
                    targetMode === 'append'
                      ? 'bg-canvas font-semibold text-accent shadow-sm'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  追加到已有试卷
                </button>
              </div>

              {modelConfig.demoMode && sourceKind === 'none' && (
                <button
                  type="button"
                  onClick={() => void handleLoadDemoPage()}
                  className="inline-flex items-center gap-1 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300 transition-colors hover:bg-emerald-100"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>加载演示试卷页</span>
                </button>
              )}
            </div>

            {targetMode === 'create' ? (
              <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-12">
                <input
                  type="text"
                  value={examTitle}
                  onChange={(e) => setExamTitle(e.target.value)}
                  placeholder="试卷名称（如：2025 高数上期末真题）"
                  className="rounded-xl border border-ink/15 bg-surface/70 px-3 py-1.5 text-xs text-ink placeholder:text-muted/80 focus:border-accent focus:bg-canvas focus:outline-none sm:col-span-5"
                />
                <div className="grid grid-cols-2 gap-1.5 sm:col-span-3">
                  {(['calculus', 'linalg'] as const).map((courseId) => (
                    <button
                      key={courseId}
                      type="button"
                      onClick={() => setExamCourse(courseId)}
                      className={`rounded-xl border px-2 py-1.5 text-xs font-semibold transition-colors ${
                        examCourse === courseId
                          ? 'border-accent bg-accent-soft text-accent'
                          : 'border-ink/15 bg-canvas text-muted'
                      }`}
                    >
                      {courseId === 'calculus' ? '高等数学' : '线性代数'}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={examYear}
                  onChange={(e) => setExamYear(e.target.value)}
                  placeholder="年份（选填）"
                  className="rounded-xl border border-ink/15 bg-surface/70 px-2.5 py-1.5 text-xs text-ink placeholder:text-muted/80 focus:border-accent focus:bg-canvas focus:outline-none sm:col-span-2"
                />
                <input
                  type="text"
                  value={examTagsRaw}
                  onChange={(e) => setExamTagsRaw(e.target.value)}
                  placeholder="标签（空格/逗号分隔）"
                  className="rounded-xl border border-ink/15 bg-surface/70 px-2.5 py-1.5 text-xs text-ink placeholder:text-muted/80 focus:border-accent focus:bg-canvas focus:outline-none sm:col-span-2"
                />
              </div>
            ) : (
              <div className="mt-2.5">
                <select
                  value={selectedExamSetId}
                  onChange={(e) => setSelectedExamSetId(e.target.value)}
                  className="w-full rounded-xl border border-ink/15 bg-surface/70 px-3 py-2 text-xs font-medium text-ink focus:border-accent focus:bg-canvas focus:outline-none"
                >
                  {existingExamSets.map((setItem) => (
                    <option key={setItem.id} value={setItem.id}>
                      {setItem.title}（{setItem.course === 'calculus' ? '高数' : '线代'}）
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* 多来源导入按钮条 */}
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-ink/10 pt-3">
              <input
                ref={pdfInputRef}
                type="file"
                accept=".pdf,application/pdf"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleImportPdf(file);
                }}
                className="hidden"
              />
              <input
                ref={multiImageInputRef}
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  if (files.length > 0) void handleAppendImages(files, '已添加');
                }}
                className="hidden"
              />
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  if (files.length > 0) void handleAppendImages(files, '已拍照导入');
                }}
                className="hidden"
              />

              <button
                type="button"
                onClick={() => pdfInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover"
              >
                <FileUp className="h-3.5 w-3.5" />
                <span>导入 PDF 整卷</span>
              </button>

              <button
                type="button"
                onClick={() => multiImageInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-ink/15 bg-canvas px-3 py-1.5 text-xs font-semibold text-ink/85 transition-colors hover:bg-surface"
              >
                <ImagePlus className="h-3.5 w-3.5 text-accent" />
                <span>选择多张图片</span>
              </button>

              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-ink/15 bg-canvas px-3 py-1.5 text-xs font-semibold text-ink/85 transition-colors hover:bg-surface"
              >
                <Camera className="h-3.5 w-3.5 text-accent" />
                <span>拍照切题</span>
              </button>

              <span className="inline-flex items-center gap-1 text-[11px] text-muted">
                <ClipboardPaste className="h-3.5 w-3.5 text-muted/80" />
                <span>支持 Ctrl+V 直接粘贴截图</span>
              </span>
            </div>

            {statusError && (
              <div
                role="alert"
                className="mt-2.5 flex items-start gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-800 dark:text-rose-200"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                <span className="min-w-0 flex-1 break-words">{statusError}</span>
              </div>
            )}

            {statusTip && !statusError && (
              <p className="mt-2 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                {statusTip}
              </p>
            )}
          </section>

          {/* 2. 画布框选交互区 */}
          <section className="rounded-2xl border border-ink/10 bg-canvas p-3 shadow-sm sm:p-4">
            {/* 模式切换 + 缩放 + 翻页工具栏 */}
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <div
                  role="group"
                  aria-label="画布交互模式"
                  className="inline-flex rounded-xl border border-ink/15 bg-surface p-0.5 text-xs font-semibold"
                >
                  <button
                    type="button"
                    onClick={() => setMode('crop')}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 transition-colors ${
                      mode === 'crop'
                        ? 'bg-accent text-white shadow-sm'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    <Crop className="h-3.5 w-3.5" />
                    <span>框选模式</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('pan')}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 transition-colors ${
                      mode === 'pan'
                        ? 'bg-accent text-white shadow-sm'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    <Hand className="h-3.5 w-3.5" />
                    <span>缩放平移</span>
                  </button>
                </div>

                <div className="inline-flex items-center rounded-xl border border-ink/15 bg-canvas text-xs">
                  <button
                    type="button"
                    aria-label="缩小画布"
                    onClick={() =>
                      setZoom((z) => clamp(Number((z - 0.25).toFixed(2)), 1, 3))
                    }
                    className="p-1.5 text-muted hover:bg-surface"
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setZoom(1);
                      setPanOffset({ x: 0, y: 0 });
                    }}
                    className="px-1.5 text-[11px] font-medium tabular-nums text-ink/85"
                    title="点击重置缩放"
                  >
                    {Math.round(zoom * 100)}%
                  </button>
                  <button
                    type="button"
                    aria-label="放大画布"
                    onClick={() =>
                      setZoom((z) => clamp(Number((z + 0.25).toFixed(2)), 1, 3))
                    }
                    className="p-1.5 text-muted hover:bg-surface"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {totalPages > 0 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={currentPage <= 1 || isRenderingPage}
                    onClick={() => void handleChangePage(currentPage - 1)}
                    className="inline-flex items-center gap-0.5 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1 text-xs font-medium text-ink/85 transition-colors hover:bg-surface disabled:opacity-45"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    <span>上一页</span>
                  </button>
                  <span className="px-1 text-xs font-semibold tabular-nums text-ink/85">
                    第 {currentPage} / {totalPages} 页
                  </span>
                  <button
                    type="button"
                    disabled={currentPage >= totalPages || isRenderingPage}
                    onClick={() => void handleChangePage(currentPage + 1)}
                    className="inline-flex items-center gap-0.5 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1 text-xs font-medium text-ink/85 transition-colors hover:bg-surface disabled:opacity-45"
                  >
                    <span>下一页</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Canvas 视口容器 */}
            <div className="relative flex min-h-[280px] w-full items-center justify-center overflow-hidden rounded-xl border border-ink/15 bg-surface/80 p-2 sm:min-h-[380px]">
              {sourceKind === 'none' ? (
                <div className="flex max-w-sm flex-col items-center gap-2 py-10 text-center">
                  <Crop className="h-8 w-8 text-muted/80" />
                  <p className="text-xs font-semibold text-ink/85 sm:text-sm">
                    请导入 PDF 整卷、图片或使用 Ctrl+V 粘贴试卷截图
                  </p>
                  <p className="text-[11px] leading-relaxed text-muted">
                    导入后可在画布连续拖出多道题目的裁剪框，手机端可切换「缩放平移」放大看清公式后再切回「框选模式」。
                  </p>
                </div>
              ) : (
                <div
                  className="relative inline-block max-w-full select-none"
                  style={{
                    transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${zoom})`,
                    transformOrigin: 'center center'
                  }}
                >
                  <canvas
                    ref={canvasRef}
                    className="block max-h-[60dvh] w-auto max-w-full rounded-lg bg-white shadow-sm"
                  />

                  {/* Pointer Events 框选覆盖层（touch-action: none 防页面误滚动；仅在页面渲染完成后挂载） */}
                  {canvasSize.width > 0 && !isRenderingPage && (
                    <div
                      ref={overlayRef}
                      data-testid="crop-overlay"
                      style={{ touchAction: 'none' }}
                      onPointerDown={handleCanvasPointerDown}
                      onPointerMove={handleCanvasPointerMove}
                      onPointerUp={handleCanvasPointerUpOrCancel}
                      onPointerCancel={handleCanvasPointerUpOrCancel}
                      className={`absolute inset-0 ${
                        mode === 'crop' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
                      }`}
                    >
                      {activeBoxes.map((box) => {
                        const isSelected = box.id === selectedBoxId;
                        return (
                          <div
                            key={box.id}
                            onPointerDown={(e) => handleBoxPointerDown(e, box)}
                            style={{
                              left: `${box.x * 100}%`,
                              top: `${box.y * 100}%`,
                              width: `${box.width * 100}%`,
                              height: `${box.height * 100}%`
                            }}
                            className={`absolute rounded border-2 transition-colors ${
                              isSelected
                                ? 'border-accent bg-accent/15 ring-2 ring-accent/30'
                                : 'border-emerald-600 bg-emerald-500/150/10 hover:border-indigo-500'
                            }`}
                          >
                            <span
                              className={`pointer-events-none absolute -top-5 left-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-bold text-white shadow-sm ${
                                isSelected ? 'bg-accent' : 'bg-emerald-600'
                              }`}
                            >
                              {box.label}
                            </span>

                            {/* 选中框四角 ≥ 44×44px 触控热区手柄 */}
                            {isSelected &&
                              mode === 'crop' &&
                              (
                                [
                                  {
                                    corner: 'nw' as const,
                                    posClass: '-left-[22px] -top-[22px] cursor-nwse-resize'
                                  },
                                  {
                                    corner: 'ne' as const,
                                    posClass: '-right-[22px] -top-[22px] cursor-nesw-resize'
                                  },
                                  {
                                    corner: 'sw' as const,
                                    posClass: '-bottom-[22px] -left-[22px] cursor-nesw-resize'
                                  },
                                  {
                                    corner: 'se' as const,
                                    posClass: '-bottom-[22px] -right-[22px] cursor-nwse-resize'
                                  }
                                ] as const
                              ).map(({ corner, posClass }) => (
                                <button
                                  key={corner}
                                  type="button"
                                  aria-label={`调整 ${box.label} ${corner} 角`}
                                  data-crop-handle={corner}
                                  onPointerDown={(e) =>
                                    handleCornerPointerDown(e, box, corner)
                                  }
                                  className={`absolute z-10 flex h-11 w-11 items-center justify-center ${posClass}`}
                                >
                                  <span className="h-3.5 w-3.5 rounded-full border-2 border-white bg-accent shadow" />
                                </button>
                              ))}
                          </div>
                        );
                      })}

                      {draftBox && draftBox.width > 0 && draftBox.height > 0 && (
                        <div
                          style={{
                            left: `${draftBox.x * 100}%`,
                            top: `${draftBox.y * 100}%`,
                            width: `${draftBox.width * 100}%`,
                            height: `${draftBox.height * 100}%`
                          }}
                          className="pointer-events-none absolute rounded border-2 border-dashed border-accent bg-accent-soft0/15"
                        />
                      )}
                    </div>
                  )}
                </div>
              )}

              {isRenderingPage && (
                <div className="absolute inset-0 flex items-center justify-center bg-canvas/85 backdrop-blur-[1px]">
                  <div className="flex items-center gap-2 rounded-xl border border-ink/15 bg-canvas px-3.5 py-2 text-xs font-medium text-ink/85 shadow-sm">
                    <Loader2 className="h-4 w-4 animate-spin text-accent" />
                    <span>正在渲染试卷页面…</span>
                  </div>
                </div>
              )}
            </div>

            {selectedBox && (
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/25 bg-accent-soft/60 px-3 py-2 text-xs">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="shrink-0 font-semibold text-accent">当前选中：</span>
                  <input
                    type="text"
                    value={selectedBox.label}
                    onChange={(e) =>
                      handleUpdateCropLabel(selectedBox.id, false, e.target.value)
                    }
                    className="min-w-0 max-w-[180px] rounded-lg border border-accent/30 bg-canvas px-2 py-1 text-xs font-medium text-ink focus:border-accent focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteCropItem(selectedBox.id, false)}
                  className="inline-flex items-center gap-1 rounded-lg bg-rose-500/10 px-2.5 py-1 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>删除此框</span>
                </button>
              </div>
            )}
          </section>

          {/* 3. 已框选题目列表 + 可选题干微调 & AI 识图提取 */}
          {totalSelectedCount > 0 && (
            <section className="rounded-2xl border border-ink/10 bg-canvas p-3.5 shadow-sm">
              <div className="mb-2.5 flex items-center justify-between">
                <h3 className="text-xs font-bold text-ink sm:text-sm">
                  待归档题目清单（共 {totalSelectedCount} 道）
                </h3>
                <span className="text-[11px] text-muted">
                  翻页已自动暂存前页选框 · 可选提取题干文本
                </span>
              </div>

              <div className="space-y-2.5">
                {[
                  ...stagedCrops.map((item, idx) => ({
                    id: item.id,
                    label: item.label,
                    extractedText: item.extractedText,
                    meta: `${item.pageLabel} · ${item.width}×${item.height}`,
                    previewUrl: item.previewUrl,
                    isStaged: true as const,
                    idx
                  })),
                  ...activeBoxes.map((box, idx) => ({
                    id: box.id,
                    label: box.label,
                    extractedText: box.extractedText,
                    meta: `当前页（第 ${currentPage || 1} 页）`,
                    previewUrl: null,
                    isStaged: false as const,
                    idx: stagedCrops.length + idx
                  }))
                ].map((entry) => {
                  const isExpanded = Boolean(
                    expandedTextIds[entry.id] || entry.extractedText.trim()
                  );
                  const isOcrBusy = ocrLoadingId === entry.id;

                  return (
                    <div
                      key={entry.id}
                      className="rounded-xl border border-ink/15 bg-surface/60 p-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          {entry.previewUrl && (
                            <img
                              src={entry.previewUrl}
                              alt={entry.label}
                              className="h-10 w-14 shrink-0 rounded-lg border border-ink/15 bg-canvas object-cover"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <input
                              type="text"
                              value={entry.label}
                              onChange={(e) =>
                                handleUpdateCropLabel(
                                  entry.id,
                                  entry.isStaged,
                                  e.target.value
                                )
                              }
                              className="w-full max-w-[220px] rounded-lg border border-ink/15 bg-canvas px-2 py-1 text-xs font-semibold text-ink focus:border-accent focus:outline-none"
                            />
                            <p className="mt-0.5 text-[10px] text-muted">
                              {entry.meta}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            disabled={Boolean(ocrLoadingId)}
                            onClick={() =>
                              void handleRunOcrForItem(
                                entry.id,
                                entry.isStaged,
                                entry.idx
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-accent/30 bg-accent-soft px-2 py-1 text-[11px] font-semibold text-accent transition-colors hover:bg-accent-soft disabled:opacity-50"
                          >
                            {isOcrBusy ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Sparkles className="h-3 w-3" />
                            )}
                            <span>AI 识图提取题干</span>
                          </button>

                          <button
                            type="button"
                            data-ocr-to-md-btn="true"
                            disabled={Boolean(ocrLoadingId)}
                            onClick={() =>
                              void handleOcrToMarkdown(
                                entry.id,
                                entry.isStaged,
                                entry.label,
                                entry.idx
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-ink/15 bg-canvas px-2 py-1 text-[11px] font-semibold text-ink/85 transition-colors hover:border-accent/45 hover:text-accent disabled:opacity-50"
                          >
                            <FileText className="h-3 w-3 text-accent" />
                            <span>识别为 Markdown 并入库</span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setExpandedTextIds((prev) => ({
                                ...prev,
                                [entry.id]: !isExpanded
                              }))
                            }
                            className="rounded-lg border border-ink/15 bg-canvas px-2 py-1 text-[11px] font-medium text-muted hover:bg-surface"
                          >
                            {isExpanded ? '收起文本' : '题干微调'}
                          </button>

                          <button
                            type="button"
                            aria-label={`删除 ${entry.label}`}
                            onClick={() =>
                              handleDeleteCropItem(entry.id, entry.isStaged)
                            }
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted/80 hover:bg-rose-500/100/10 hover:text-rose-600 dark:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <textarea
                          rows={2}
                          value={entry.extractedText}
                          onChange={(e) =>
                            handleUpdateCropText(
                              entry.id,
                              entry.isStaged,
                              e.target.value
                            )
                          }
                          placeholder="可选：手动补充或修正题干 LaTeX（如 \\int \\frac{dx}{x\\sqrt{x^2-1}}）…"
                          className="mt-2 w-full rounded-xl border border-ink/15 bg-canvas px-2.5 py-1.5 text-xs leading-relaxed text-ink placeholder:text-muted/80 focus:border-accent focus:outline-none"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>

      {/* 底部归档栏 */}
      <footer className="safe-bottom shrink-0 border-t border-ink/10 bg-canvas px-3 pt-2.5 sm:px-4">
        <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-2">
          <span className="text-xs text-muted">
            {totalSelectedCount > 0
              ? `已选中 ${totalSelectedCount} 道题目（JPEG 压缩 ≤1400px）`
              : '请在上方画布拖动框选题目'}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-ink/15 bg-canvas px-3 py-2 text-xs font-semibold text-muted hover:bg-surface"
            >
              取消
            </button>
            <button
              type="button"
              disabled={totalSelectedCount === 0 || isArchiving}
              onClick={() => void handleArchiveAll()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isArchiving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>正在归档…</span>
                </>
              ) : (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>归档已选题目（{totalSelectedCount} 道）</span>
                </>
              )}
            </button>
          </div>
        </div>
      </footer>

      {mdPreviewModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="预览并保存识别的 Markdown"
          data-ocr-md-modal="true"
          className="sc-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 backdrop-blur-[1px] sm:p-5"
          onClick={() => !mdPreviewModal.saving && setMdPreviewModal(null)}
        >
          <div
            className="sc-modal-panel flex max-h-[88dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-ink/15 bg-canvas text-ink shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-ink/10 px-4 py-3">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-accent" />
                <h3 className="text-sm font-bold text-ink">
                  识别为 Markdown 并入库
                </h3>
              </div>
              <button
                type="button"
                aria-label="关闭 Markdown 预览"
                disabled={mdPreviewModal.saving}
                onClick={() => setMdPreviewModal(null)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-surface hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  type="text"
                  value={mdPreviewModal.title}
                  onChange={(e) =>
                    setMdPreviewModal({ ...mdPreviewModal, title: e.target.value })
                  }
                  placeholder="文档标题"
                  className="rounded-xl border border-ink/15 bg-surface/65 px-3 py-1.5 text-xs text-ink focus:border-accent focus:outline-none sm:col-span-2"
                />
                <select
                  value={mdPreviewModal.subject}
                  onChange={(e) =>
                    setMdPreviewModal({
                      ...mdPreviewModal,
                      subject: e.target.value as SubjectType
                    })
                  }
                  className="rounded-xl border border-ink/15 bg-surface/65 px-3 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                >
                  <option value="calculus">高等数学</option>
                  <option value="linalg">线性代数</option>
                </select>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="space-y-1">
                  <span className="text-[11px] font-medium text-muted">
                    Markdown 源码（可手动微调公式）
                  </span>
                  <textarea
                    rows={10}
                    value={mdPreviewModal.markdown}
                    onChange={(e) =>
                      setMdPreviewModal({
                        ...mdPreviewModal,
                        markdown: e.target.value
                      })
                    }
                    className="w-full rounded-xl border border-ink/15 bg-surface/65 p-2.5 font-mono text-xs leading-relaxed text-ink focus:border-accent focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <span className="text-[11px] font-medium text-muted">
                    公式实时预览
                  </span>
                  <div className="h-[234px] overflow-y-auto rounded-xl border border-ink/10 bg-surface/40 p-3">
                    <MathMarkdown
                      content={mdPreviewModal.markdown}
                      className="text-xs leading-7 text-ink"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-ink/10 px-4 py-3">
              <button
                type="button"
                onClick={() => void handleExportMdPreview()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-ink/15 bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-canvas"
              >
                <Download className="h-3.5 w-3.5 text-accent" />
                <span>导出 .md</span>
              </button>
              <button
                type="button"
                disabled={mdPreviewModal.saving || !mdPreviewModal.markdown.trim()}
                onClick={() => void handleSaveMdPreviewToRag()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-accent-hover disabled:opacity-50"
              >
                {mdPreviewModal.saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                <span>直接存入真题库</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
