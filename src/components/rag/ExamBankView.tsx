import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookMarked,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crop,
  FileText,
  FolderOpen,
  Layers,
  Library,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  X,
  ZoomIn
} from 'lucide-react';
import { useAssetObjectUrl } from '../../lib/db/assets';
import {
  deleteExamSet,
  deleteQuestion,
  ensureDemoExamSet,
  listExamSetsWithStats,
  listQuestionsByExamSet,
  updateExamSet,
  updateQuestion
} from '../../lib/db/examSetRepo';
import { chunkExamWithAiOrFallback } from '../../lib/rag/aiExamChunker';
import {
  deleteExamDocumentAsync,
  getAllExamChunks,
  getChunksForDocument,
  importMarkdownExamAsync,
  loadExamDocumentsAsync,
  restorePresetExamDocumentsAsync,
  toggleExamDocumentEnabledAsync,
  updateExamDocumentSubjectAsync,
  type StoredExamDocument
} from '../../lib/rag/examStorage';
import { loadSubjects } from '../../lib/subjects/subjectStorage';
import type { SubjectDefinition } from '../../types/subject';
import { FilterSortPopover } from '../common/FilterSortPopover';
import { SubjectBadgePicker } from '../common/SubjectBadgePicker';
import {
  DEFAULT_MIN_SCORE,
  getEffectiveWeights,
  retrieveExamChunks
} from '../../lib/rag/retriever';
import type {
  ExamSetWithStats,
  PendingExamQuestionLaunch,
  QuestionItem,
  QuestionStatus
} from '../../types/examSet';
import type { ExamChunk, ExamDocument, SubjectType } from '../../types/rag';
import type { ModelConfig } from '../../types/settings';
import { ImageLightbox } from '../chat/ImageLightbox';
import { MathMarkdown } from '../common/MathMarkdown';

const LazyExamCropWorkbench = React.lazy(() =>
  import('../exam/ExamCropWorkbench').then((m) => ({
    default: m.ExamCropWorkbench
  }))
);

export interface PendingExamProblem {
  id: string;
  subject: SubjectType;
  subjectId?: string;
  title: string;
  questionText: string;
  sourceDocTitle: string;
  sessionKind?: 'study' | 'creator';
  prefillOnly?: boolean;
}

export interface ExamBankNavigationState {
  subTab: 'exam-sets' | 'rag-docs';
  examSetId?: string | null;
  nonce: number;
}

export interface ExamBankViewProps {
  enableRag: boolean;
  modelConfig: ModelConfig;
  subjects?: ReadonlyArray<SubjectDefinition>;
  onToggleEnableRag: (next: boolean) => void;
  onStartProblemInChat: (problem: PendingExamProblem) => void;
  onStartExamQuestionInChat: (launch: PendingExamQuestionLaunch) => void;
  initialNavigation?: ExamBankNavigationState | null;
  pendingPdfFile?: File | null;
  onConsumePendingPdfFile?: () => void;
  storageRevision?: number;
  onExamSetsMutated?: () => void;
}

type UploadSubjectMode = 'auto' | SubjectType;
type SearchScope = 'all' | SubjectType;

interface NoticeState {
  tone: 'emerald' | 'rose' | 'amber';
  text: string;
}

const QUICK_TEST_QUERIES: ReadonlyArray<{
  label: string;
  scope: SearchScope;
  query: string;
}> = [
  {
    label: '高数根式换元',
    scope: 'calculus',
    query: '求不定积分 \\int \\frac{dx}{x\\sqrt{x^2-4}} 用三角换元还是倒代换？'
  },
  {
    label: '高数点火公式',
    scope: 'calculus',
    query: '对称区间定积分 \\int_{-\\pi/2}^{\\pi/2} \\sin^4 x dx 怎么用点火公式？'
  },
  {
    label: '线代实对称对角化',
    scope: 'linalg',
    query: '实对称矩阵正交对角化求正交矩阵 Q 使得 Q^T A Q 为对角阵'
  },
  {
    label: '防误命中短句',
    scope: 'all',
    query: '你好，直接给答案'
  }
];

function formatPercent(value: number): string {
  return `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;
}

function getSubjectMeta(subject: SubjectType): {
  short: string;
  full: string;
  badgeClass: string;
} {
  if (subject === 'calculus') {
    return {
      short: '高数',
      full: '高等数学',
      badgeClass: 'bg-accent-soft text-accent ring-1 ring-inset ring-accent/25'
    };
  }
  return {
    short: '线代',
    full: '线性代数',
    badgeClass: 'bg-surface text-ink/85 ring-1 ring-inset ring-slate-200/80'
  };
}

function makeProblemLaunchId(chunkId: string): string {
  return `launch_${chunkId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

const QUESTION_STATUS_META: Record<
  QuestionStatus,
  { label: string; badgeClass: string }
> = {
  todo: {
    label: '未做',
    badgeClass: 'bg-surface text-ink/85 ring-1 ring-inset ring-slate-200/80'
  },
  stuck: {
    label: '卡壳',
    badgeClass: 'bg-amber-500/10 text-amber-800 dark:text-amber-300 ring-1 ring-inset ring-amber-200/80'
  },
  done: {
    label: '已完成',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-1 ring-inset ring-emerald-200/80'
  }
};

interface ExamQuestionCardProps {
  question: QuestionItem;
  onLaunch: (question: QuestionItem) => void;
  onStatusChange: (questionId: string, status: QuestionStatus) => void;
  onDelete: (question: QuestionItem) => void;
  onOpenLightbox: (src: string, assetId?: string) => void;
}

const ExamQuestionCard: React.FC<ExamQuestionCardProps> = ({
  question,
  onLaunch,
  onStatusChange,
  onDelete,
  onOpenLightbox
}) => {
  const thumbUrl = useAssetObjectUrl(question.assetId);
  const statusMeta = QUESTION_STATUS_META[question.status];

  return (
    <article className="min-w-0 rounded-2xl border border-ink/10 bg-canvas p-3.5 shadow-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        {thumbUrl ? (
          <button
            type="button"
            onClick={() => onOpenLightbox(thumbUrl, question.assetId)}
            className="group relative h-28 w-full shrink-0 overflow-hidden rounded-xl border border-ink/15 bg-surface sm:h-24 sm:w-36"
            title="点击放大查看题目原图"
          >
            <img
              src={thumbUrl}
              alt={question.label}
              className="h-full w-full object-contain"
            />
            <span className="absolute right-1.5 bottom-1.5 inline-flex items-center gap-0.5 rounded bg-slate-900/70 px-1.5 py-0.5 text-[10px] font-medium text-white">
              <ZoomIn className="h-2.5 w-2.5" />
              <span>放大</span>
            </span>
          </button>
        ) : (
          <div className="flex h-24 w-full shrink-0 items-center justify-center rounded-xl border border-dashed border-ink/15 bg-surface text-xs text-muted/80 sm:w-36">
            加载题图中…
          </div>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-md bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-muted">
                  #{question.order}
                </span>
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${statusMeta.badgeClass}`}
                >
                  {statusMeta.label}
                </span>
                <h4 className="min-w-0 break-words text-sm font-semibold text-ink">
                  {question.label}
                </h4>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                aria-label={`删除 ${question.label}`}
                onClick={() => onDelete(question)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted/80 transition-colors hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                title="删除此题"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={() => onLaunch(question)}
                className="inline-flex items-center gap-1 rounded-xl bg-accent px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover"
              >
                <span>{question.sessionId ? '继续刷这道题' : '开始刷这道题'}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {question.extractedText?.trim() && (
            <div className="mt-2 rounded-xl border border-ink/10 bg-surface/70 px-2.5 py-1.5">
              <MathMarkdown
                content={question.extractedText}
                className="text-xs leading-6 text-ink/85"
              />
            </div>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-1">
            {(['todo', 'stuck', 'done'] as const).map((statusId) => {
              const active = question.status === statusId;
              return (
                <button
                  key={statusId}
                  type="button"
                  onClick={() => onStatusChange(question.id, statusId)}
                  className={`rounded-lg border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    active
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-ink/15 bg-canvas text-muted hover:bg-surface'
                  }`}
                >
                  {QUESTION_STATUS_META[statusId].label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </article>
  );
};

export const ExamBankView: React.FC<ExamBankViewProps> = ({
  enableRag,
  modelConfig,
  subjects: subjectsProp,
  onToggleEnableRag,
  onStartProblemInChat,
  onStartExamQuestionInChat,
  initialNavigation,
  pendingPdfFile,
  onConsumePendingPdfFile,
  storageRevision = 0,
  onExamSetsMutated
}) => {
  const subjects = useMemo(
    () => subjectsProp ?? loadSubjects(),
    [subjectsProp]
  );
  const [subTab, setSubTab] = useState<'exam-sets' | 'rag-docs'>('exam-sets');
  const [examSetsHydrated, setExamSetsHydrated] = useState(false);
  const [examSets, setExamSets] = useState<ExamSetWithStats[]>([]);
  const [activeExamSetId, setActiveExamSetId] = useState<string | null>(null);
  const [activeQuestions, setActiveQuestions] = useState<QuestionItem[]>([]);
  const [questionFilter, setQuestionFilter] = useState<'all' | QuestionStatus>('all');
  const [subjectFilterId, setSubjectFilterId] = useState<string>('all');
  const [workbenchOpen, setWorkbenchOpen] = useState(false);
  const [workbenchTargetSetId, setWorkbenchTargetSetId] = useState<string | null>(
    null
  );
  const [examNotice, setExamNotice] = useState<NoticeState | null>(null);
  const [lightboxState, setLightboxState] = useState<{
    src: string | null;
    assetId?: string | null;
  }>({ src: null, assetId: null });

  const [isHydrated, setIsHydrated] = useState(false);
  const [docs, setDocs] = useState<StoredExamDocument[]>([]);
  const [uploadSubjectMode, setUploadSubjectMode] =
    useState<UploadSubjectMode>('auto');
  const [notice, setNotice] = useState<NoticeState | null>(null);

  const [expandedDocIds, setExpandedDocIds] = useState<Record<string, boolean>>({});
  const [debugQuery, setDebugQuery] = useState('');
  const [searchScope, setSearchScope] = useState<SearchScope>('all');
  const [useAiChunking, setUseAiChunking] = useState(false);
  const [isAiChunkingBusy, setIsAiChunkingBusy] = useState(false);

  const canUseAiChunking =
    !modelConfig.demoMode &&
    modelConfig.apiKey.trim().length > 0 &&
    modelConfig.baseUrl.trim().length > 0 &&
    modelConfig.model.trim().length > 0;

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const refreshExamSets = useCallback(async () => {
    await ensureDemoExamSet(modelConfig.demoMode);
    const loaded = await listExamSetsWithStats();
    setExamSets(loaded);
    setExamSetsHydrated(true);
  }, [modelConfig.demoMode]);

  useEffect(() => {
    let cancelled = false;
    setExamSetsHydrated(false);
    void ensureDemoExamSet(modelConfig.demoMode)
      .then(() => listExamSetsWithStats())
      .then((loaded) => {
        if (cancelled) return;
        setExamSets(loaded);
        setExamSetsHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, [modelConfig.demoMode, storageRevision]);

  useEffect(() => {
    if (!activeExamSetId) {
      setActiveQuestions([]);
      return;
    }
    let cancelled = false;
    void listQuestionsByExamSet(activeExamSetId).then((items) => {
      if (cancelled) return;
      setActiveQuestions(items);
    });
    return () => {
      cancelled = true;
    };
  }, [activeExamSetId, storageRevision]);

  useEffect(() => {
    if (!initialNavigation) return;
    setSubTab(initialNavigation.subTab);
    if (initialNavigation.examSetId !== undefined) {
      setActiveExamSetId(initialNavigation.examSetId ?? null);
    }
  }, [initialNavigation]);

  useEffect(() => {
    if (!pendingPdfFile) return;
    setSubTab('exam-sets');
    setActiveExamSetId(null);
    setWorkbenchTargetSetId(null);
    setWorkbenchOpen(true);
  }, [pendingPdfFile]);

  useEffect(() => {
    let cancelled = false;
    setIsHydrated(false);
    void loadExamDocumentsAsync().then((loaded) => {
      if (cancelled) return;
      setDocs(loaded);
      setIsHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, [storageRevision]);

  const docMap = useMemo(() => {
    const map = new Map<string, ExamDocument>();
    for (const doc of docs) {
      map.set(doc.id, doc);
    }
    return map;
  }, [docs]);

  const stats = useMemo(() => {
    const enabledDocs = docs.filter((d) => d.enabled);
    const totalChunks = docs.reduce((sum, d) => sum + d.chunkCount, 0);
    const enabledChunks = enabledDocs.reduce((sum, d) => sum + d.chunkCount, 0);
    return {
      totalDocs: docs.length,
      enabledDocsCount: enabledDocs.length,
      totalChunks,
      enabledChunks
    };
  }, [docs]);

  const enabledChunks = useMemo(
    () => getAllExamChunks(docs, { onlyEnabled: true }),
    [docs]
  );

  // 实时伪向量三通道检索调试（含耗时统计，验证 <200ms 性能指标）
  const debugRetrieval = useMemo(() => {
    const trimmed = debugQuery.trim();
    const subjectOption = searchScope === 'all' ? undefined : searchScope;
    const weights = getEffectiveWeights({ subject: subjectOption }, trimmed);

    if (!trimmed) {
      return {
        hasQuery: false,
        elapsedMs: 0,
        weights,
        results: []
      };
    }

    const start =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    const results = retrieveExamChunks(trimmed, enabledChunks, {
      subject: subjectOption,
      topK: 3,
      minScore: DEFAULT_MIN_SCORE
    });
    const end =
      typeof performance !== 'undefined' ? performance.now() : Date.now();

    return {
      hasQuery: true,
      elapsedMs: Math.max(0.1, Number((end - start).toFixed(1))),
      weights,
      results
    };
  }, [debugQuery, searchScope, enabledChunks]);

  const handleToggleDoc = async (docId: string) => {
    if (!isHydrated) return;
    const nextDocs = await toggleExamDocumentEnabledAsync(docs, docId);
    setDocs(nextDocs);
  };

  const handleDeleteDoc = async (doc: ExamDocument) => {
    if (!isHydrated || doc.isPreset) return;
    const nextDocs = await deleteExamDocumentAsync(docs, doc.id);
    setDocs(nextDocs);
    setNotice({
      tone: 'amber',
      text: `已删除自传真题卷「${doc.title}」。`
    });
  };

  const handleRestorePresets = async () => {
    if (!isHydrated) return;
    const nextDocs = await restorePresetExamDocumentsAsync(docs);
    setDocs(nextDocs);
    setNotice({
      tone: 'emerald',
      text: '已恢复高数与线代 2 份默认期末样卷（您自传的真题卷已保留）。'
    });
  };

  const handleUploadFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0 || !isHydrated) return;

    let currentDocs = docs;
    let importedCount = 0;
    let importedChunks = 0;
    let lastSubjectText = '';
    let firstError: string | null = null;
    let aiFallbackTip: string | null = null;
    let aiUsedCount = 0;
    const importedIds: string[] = [];

    const shouldTryAi = canUseAiChunking && useAiChunking;
    if (shouldTryAi) {
      setIsAiChunkingBusy(true);
    }

    try {
      for (const file of files) {
        try {
          const originalText = await file.text();
          let effectiveMarkdown = originalText;

          if (shouldTryAi) {
            const aiRes = await chunkExamWithAiOrFallback({
              fileName: file.name,
              rawContent: originalText,
              subjectMode: uploadSubjectMode,
              modelConfig
            });
            effectiveMarkdown = aiRes.markdown;
            if (aiRes.usedAi) {
              aiUsedCount += 1;
            } else if (aiRes.fallbackReason && !aiFallbackTip) {
              aiFallbackTip = aiRes.fallbackReason;
            }
          }

          const result = await importMarkdownExamAsync(currentDocs, {
            fileName: file.name,
            rawContent: effectiveMarkdown,
            subjectMode: uploadSubjectMode
          });

          if (result.ok) {
            currentDocs = result.nextDocs;
            importedCount += 1;
            importedChunks += result.chunks.length;
            lastSubjectText = getSubjectMeta(result.addedDoc.subject).full;
            importedIds.push(result.addedDoc.id);
          } else if (!firstError) {
            firstError = result.error;
          }
        } catch {
          if (!firstError) {
            firstError = `读取文件「${file.name}」失败，请确认文件为 UTF-8 编码 Markdown 或文本文件。`;
          }
        }
      }
    } finally {
      if (shouldTryAi) {
        setIsAiChunkingBusy(false);
      }
    }

    if (importedCount > 0) {
      setDocs(currentDocs);
      setExpandedDocIds((prev) => {
        const next = { ...prev };
        for (const id of importedIds) {
          next[id] = true;
        }
        return next;
      });
      const aiSuffix =
        aiUsedCount > 0
          ? `（含 ${aiUsedCount} 份 AI 智能拆题打标）`
          : aiFallbackTip
            ? `（${aiFallbackTip}）`
            : '';
      setNotice({
        tone: firstError || aiFallbackTip ? 'amber' : 'emerald',
        text: firstError
          ? `已成功导入 ${importedCount} 份真题（共 ${importedChunks} 题）${aiSuffix}；另有文件失败：${firstError}`
          : `已导入 ${importedCount} 份真题卷，自动切分出 ${importedChunks} 道真题（归类：${lastSubjectText}${uploadSubjectMode === 'auto' ? ' · 自动识别' : ''}）${aiSuffix}。`
      });
    } else if (firstError) {
      setNotice({
        tone: 'rose',
        text: firstError
      });
    }
  };

  const toggleExpandDoc = (docId: string) => {
    setExpandedDocIds((prev) => ({
      ...prev,
      [docId]: !prev[docId]
    }));
  };

  const handleLaunchProblem = (chunk: ExamChunk) => {
    const sourceDoc = docMap.get(chunk.docId);
    onStartProblemInChat({
      id: makeProblemLaunchId(chunk.id),
      subject: chunk.subject,
      title: chunk.title,
      // 严禁携带解析/答案或 hintSummary，仅传纯净题干 questionText
      questionText: chunk.questionText,
      sourceDocTitle: sourceDoc?.title ?? chunk.sourceFile
    });
  };

  const activeExamSet = useMemo(
    () => examSets.find((s) => s.id === activeExamSetId) ?? null,
    [examSets, activeExamSetId]
  );

  const filteredQuestions = useMemo(() => {
    if (questionFilter === 'all') return activeQuestions;
    return activeQuestions.filter((q) => q.status === questionFilter);
  }, [activeQuestions, questionFilter]);

  const handleOpenWorkbench = (targetSetId: string | null = null) => {
    setWorkbenchTargetSetId(targetSetId);
    setWorkbenchOpen(true);
  };

  const handleWorkbenchArchived = async (result: {
    examSet: { id: string; title: string };
    addedCount: number;
  }) => {
    setWorkbenchOpen(false);
    await refreshExamSets();
    onExamSetsMutated?.();
    setActiveExamSetId(result.examSet.id);
    const items = await listQuestionsByExamSet(result.examSet.id);
    setActiveQuestions(items);
    setExamNotice({
      tone: 'emerald',
      text: `已成功归档 ${result.addedCount} 道题目至「${result.examSet.title}」。`
    });
  };

  const handleDeleteExamSet = async (setItem: ExamSetWithStats) => {
    await deleteExamSet(setItem.id);
    if (activeExamSetId === setItem.id) {
      setActiveExamSetId(null);
      setActiveQuestions([]);
    }
    await refreshExamSets();
    onExamSetsMutated?.();
    setExamNotice({
      tone: 'amber',
      text: `已删除试卷「${setItem.title}」及其下属切题与图片缓存。`
    });
  };

  const handleQuestionStatusChange = async (
    questionId: string,
    status: QuestionStatus
  ) => {
    const updated = await updateQuestion(questionId, { status });
    if (!updated) return;
    setActiveQuestions((prev) =>
      prev.map((q) => (q.id === questionId ? updated : q))
    );
    await refreshExamSets();
    onExamSetsMutated?.();
  };

  const handleDeleteQuestion = async (question: QuestionItem) => {
    await deleteQuestion(question.id);
    setActiveQuestions((prev) => prev.filter((q) => q.id !== question.id));
    await refreshExamSets();
    onExamSetsMutated?.();
    setExamNotice({
      tone: 'amber',
      text: `已删除题目「${question.label}」。`
    });
  };

  const handleLaunchExamQuestion = (question: QuestionItem) => {
    onStartExamQuestionInChat({
      launchId: `qlaunch_${question.id}_${Date.now()}`,
      examSetId: question.examSetId,
      questionId: question.id
    });
  };

  return (
    <div className="min-h-full bg-canvas text-ink">
      <div className="mx-auto w-full max-w-6xl px-4 pb-12 pt-4 sm:px-6 sm:pt-5">
        {/* 无框直接落于画布的简洁页头 + 单条底线（对齐错题本视觉基准） */}
        <header className="border-b border-border/80 pb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 space-y-1">
              <h1
                className="truncate text-xl tracking-tight text-ink sm:text-2xl"
                style={{ fontFamily: 'var(--font-display)', fontWeight: 600 }}
              >
                真题库与整卷刷题
              </h1>
              <p className="tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                <span>{examSets.length} 套试卷</span>
                <span aria-hidden="true" className="opacity-45">·</span>
                <span>启用 {stats.enabledDocsCount}/{stats.totalDocs} 份真题文档</span>
                <span aria-hidden="true" className="opacity-45">·</span>
                <span>可检索 {stats.enabledChunks} 题</span>
                <span aria-hidden="true" className="opacity-45">·</span>
                <span>本地离线存储</span>
              </p>
            </div>

            <div
              role="tablist"
              aria-label="真题库功能切换"
              className="inline-flex w-full shrink-0 gap-1 rounded-xl bg-surface/85 p-1 sm:w-auto"
            >
              <button
                type="button"
                role="tab"
                aria-selected={subTab === 'exam-sets'}
                onClick={() => setSubTab('exam-sets')}
                className={`inline-flex min-h-[32px] flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition-all sm:flex-none ${
                  subTab === 'exam-sets'
                    ? 'bg-canvas text-ink shadow-sm ring-1 ring-ink/[0.06]'
                    : 'text-muted hover:text-ink'
                }`}
              >
                <Layers className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">整卷刷题</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={subTab === 'rag-docs'}
                onClick={() => setSubTab('rag-docs')}
                className={`inline-flex min-h-[32px] flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition-all sm:flex-none ${
                  subTab === 'rag-docs'
                    ? 'bg-canvas text-ink shadow-sm ring-1 ring-ink/[0.06]'
                    : 'text-muted hover:text-ink'
                }`}
              >
                <Library className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">RAG 真题文档</span>
              </button>
            </div>
          </div>
        </header>

        <div className="mt-4 flex min-w-0 flex-col gap-4">
      {subTab === 'exam-sets' ? (
        <>
          {!examSetsHydrated ? (
            <div className="rounded-2xl border border-border/80 bg-surface/40 p-5">
              <div className="flex items-center gap-2 text-xs font-medium text-muted">
                <Loader2 className="h-4 w-4 animate-spin text-accent" />
                <span>正在从本地 IndexedDB 加载我的试卷与切题列表…</span>
              </div>
            </div>
          ) : activeExamSet ? (
            /* 试卷详情页：进度条 + 状态筛选 + 逐题卡片 */
            <>
              <section className="min-w-0 rounded-2xl border border-border/80 bg-canvas p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2.5">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveExamSetId(null);
                        setQuestionFilter('all');
                      }}
                      className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-border bg-surface/60 text-muted transition-colors hover:bg-surface hover:text-ink"
                      title="返回我的试卷列表"
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </button>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                            getSubjectMeta(activeExamSet.course).badgeClass
                          }`}
                        >
                          {getSubjectMeta(activeExamSet.course).short}
                        </span>
                        {activeExamSet.year && (
                          <span className="rounded-md bg-surface px-1.5 py-0.5 text-[10px] font-medium text-muted">
                            {activeExamSet.year}
                          </span>
                        )}
                        {activeExamSet.isDemo && (
                          <span className="inline-flex items-center gap-0.5 rounded-md bg-[var(--success-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--success)]">
                            <Sparkles className="h-2.5 w-2.5" />
                            内置演示卷
                          </span>
                        )}
                      </div>
                      <h2 className="mt-1 break-words text-sm font-semibold text-ink sm:text-base">
                        {activeExamSet.title}
                      </h2>
                      <p className="tabular-nums mt-0.5 text-xs text-muted">
                        已完成 {activeExamSet.doneCount} / {activeExamSet.totalCount} 题
                        {activeExamSet.stuckCount > 0
                          ? ` · 卡壳 ${activeExamSet.stuckCount} 题`
                          : ''}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleOpenWorkbench(activeExamSet.id)}
                    className="sc-btn-primary inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium shadow-sm"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>追加切题</span>
                  </button>
                </div>

                {/* 完成进度条 */}
                <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-surface">
                  <div
                    className="h-full rounded-full bg-[var(--success)] transition-all"
                    style={{
                      width: `${
                        activeExamSet.totalCount > 0
                          ? Math.round(
                              (activeExamSet.doneCount / activeExamSet.totalCount) *
                                100
                            )
                          : 0
                      }%`
                    }}
                  />
                </div>

                {/* 状态筛选（对齐错题本浅灰槽分段） */}
                <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-border/70 pt-3">
                  <div className="inline-flex max-w-full shrink-0 flex-wrap rounded-xl bg-surface/80 p-0.5">
                    {(
                      [
                        { id: 'all', label: `全部 (${activeQuestions.length})` },
                        {
                          id: 'todo',
                          label: `未做 (${activeExamSet.todoCount})`
                        },
                        {
                          id: 'stuck',
                          label: `卡壳 (${activeExamSet.stuckCount})`
                        },
                        {
                          id: 'done',
                          label: `已完成 (${activeExamSet.doneCount})`
                        }
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setQuestionFilter(f.id)}
                        className={`tabular-nums min-h-[28px] whitespace-nowrap rounded-lg px-2.5 text-xs font-medium transition-all ${
                          questionFilter === f.id
                            ? 'bg-canvas text-ink shadow-sm ring-1 ring-ink/[0.06]'
                            : 'text-muted hover:text-ink'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {examNotice && (
                  <div
                    role="status"
                    className={`mt-3 flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                      examNotice.tone === 'emerald'
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                        : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    <span>{examNotice.text}</span>
                    <button
                      type="button"
                      aria-label="关闭提示"
                      onClick={() => setExamNotice(null)}
                      className="shrink-0 opacity-70 hover:opacity-100"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </section>

              {filteredQuestions.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border bg-surface/30 p-8 text-center text-xs text-muted">
                  当前筛选条件下暂无题目，点击右上角「追加切题」可继续从 PDF 或图片裁入题目。
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredQuestions.map((q) => (
                    <ExamQuestionCard
                      key={q.id}
                      question={q}
                      onLaunch={handleLaunchExamQuestion}
                      onStatusChange={(id, st) =>
                        void handleQuestionStatusChange(id, st)
                      }
                      onDelete={(item) => void handleDeleteQuestion(item)}
                      onOpenLightbox={(src, assetId) =>
                        setLightboxState({ src, assetId: assetId ?? null })
                      }
                    />
                  ))}
                </div>
              )}
            </>
          ) : (
            /* 我的试卷列表页：无框平铺工具栏 + 单层试卷卡片 */
            <>
              <section className="flex flex-wrap items-center justify-between gap-2.5">
                <p className="text-xs text-muted">
                  导入 PDF 整卷、拍照或 Ctrl+V 截图，在画布框选切题并离线断点续刷
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  <FilterSortPopover
                    subjects={subjects}
                    selectedSubjectId={subjectFilterId}
                    onChangeSelectedSubjectId={setSubjectFilterId}
                    buttonLabel="学科筛选"
                    compact={false}
                    testId="exam-sets"
                  />
                  <button
                    type="button"
                    onClick={() => handleOpenWorkbench(null)}
                    className="sc-btn-primary inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium shadow-sm sm:text-[13px]"
                  >
                    <Crop className="h-3.5 w-3.5" />
                    <span>导入试卷 / 切题</span>
                  </button>
                </div>
              </section>

              {examNotice && (
                <div
                  role="status"
                  className={`flex items-start justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                    examNotice.tone === 'emerald'
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                      : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  <span>{examNotice.text}</span>
                  <button
                    type="button"
                    aria-label="关闭提示"
                    onClick={() => setExamNotice(null)}
                    className="shrink-0 opacity-70 hover:opacity-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {examSets.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border bg-surface/30 p-8 text-center">
                  <FolderOpen className="mx-auto h-8 w-8 text-muted/50" />
                  <p className="mt-2 text-xs font-semibold text-ink/85 sm:text-sm">
                    暂无已导入试卷
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    点击上方「导入试卷 / 切题」导入期末 PDF 或照片，或开启「演示模式」体验内置示例卷。
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {examSets
                    .filter((item) => {
                      if (subjectFilterId === 'all') return true;
                      const effectiveId = item.subjectId || item.course;
                      return effectiveId === subjectFilterId;
                    })
                    .map((setItem) => {
                    const pct =
                      setItem.totalCount > 0
                        ? Math.round(
                            (setItem.doneCount / setItem.totalCount) * 100
                          )
                        : 0;

                    return (
                      <article
                        key={setItem.id}
                        className="min-w-0 rounded-2xl border border-border/80 bg-canvas p-4 transition-colors hover:border-accent/35 sm:p-5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2.5">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <SubjectBadgePicker
                                subjects={subjects}
                                subjectId={setItem.subjectId}
                                fallbackSubject={setItem.course}
                                onSelect={(nextSubjectId, nextBase) => {
                                  void updateExamSet(setItem.id, {
                                    course: nextBase,
                                    subjectId: nextSubjectId
                                  }).then((updated) => {
                                    if (!updated) return;
                                    setExamSets((prev) =>
                                      prev.map((es) =>
                                        es.id === setItem.id
                                          ? {
                                              ...es,
                                              course: updated.course,
                                              subjectId: updated.subjectId
                                            }
                                          : es
                                      )
                                    );
                                    onExamSetsMutated?.();
                                  });
                                }}
                              />
                              {setItem.year && (
                                <span className="tabular-nums rounded-md bg-surface px-1.5 py-0.5 text-[11px] font-medium text-muted">
                                  {setItem.year}
                                </span>
                              )}
                              {setItem.isDemo && (
                                <span className="inline-flex items-center gap-0.5 rounded-md bg-[var(--success-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--success)]">
                                  <Sparkles className="h-2.5 w-2.5" />
                                  内置演示卷
                                </span>
                              )}
                            </div>

                            <h3 className="mt-2 break-words text-sm font-semibold text-ink sm:text-base">
                              {setItem.title}
                            </h3>

                            {setItem.tags.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                {setItem.tags.map((t) => (
                                  <span
                                    key={t}
                                    className="rounded-md bg-surface/80 px-2 py-0.5 text-[11px] text-muted"
                                  >
                                    #{t}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              aria-label={`删除试卷 ${setItem.title}`}
                              onClick={() => void handleDeleteExamSet(setItem)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted/80 transition-colors hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                              title="删除整套试卷"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setQuestionFilter('all');
                                setActiveExamSetId(setItem.id);
                              }}
                              className="sc-btn-primary inline-flex min-h-[34px] items-center gap-1 rounded-xl px-3.5 py-1.5 text-xs font-medium shadow-sm"
                            >
                              <span>进入刷题</span>
                              <ArrowRight className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="mt-3.5">
                          <div className="tabular-nums mb-1.5 flex items-center justify-between text-xs text-muted">
                            <span>
                              已完成{' '}
                              <strong className="font-medium text-ink">
                                {setItem.doneCount} / {setItem.totalCount}
                              </strong>{' '}
                              题
                            </span>
                            <span>
                              未做 {setItem.todoCount} · 卡壳 {setItem.stuckCount}
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface">
                            <div
                              className="h-full rounded-full bg-[var(--success)] transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </>
      ) : !isHydrated ? (
        <div className="rounded-2xl border border-ink/10 bg-canvas p-5 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-medium text-muted">
            <Loader2 className="h-4 w-4 animate-spin text-accent" />
            <span>正在从本地 IndexedDB 加载真题库与切片索引…</span>
          </div>
          <div className="mt-3 h-4 w-2/3 animate-pulse rounded bg-surface" />
          <div className="mt-2 h-4 w-1/2 animate-pulse rounded bg-surface" />
        </div>
      ) : (
        <>
      {/* 1. 无框平铺真题库上传与对话联动工具栏 */}
      <section className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="上传试卷学科归属"
              className="inline-flex max-w-full shrink-0 flex-wrap items-center rounded-xl bg-surface/80 p-0.5 text-xs font-medium"
            >
              {(
                [
                  { id: 'auto', label: '自动识别' },
                  { id: 'calculus', label: '高数' },
                  { id: 'linalg', label: '线代' }
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setUploadSubjectMode(opt.id)}
                  className={`min-h-[28px] whitespace-nowrap rounded-lg px-2.5 transition-all ${
                    uploadSubjectMode === opt.id
                      ? 'bg-canvas font-medium text-ink shadow-sm ring-1 ring-ink/[0.06]'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept=".md,.markdown,.txt,text/markdown,text/plain"
              multiple
              onChange={(e) => void handleUploadFiles(e)}
              className="hidden"
            />

            <button
              type="button"
              disabled={isAiChunkingBusy}
              onClick={() => fileInputRef.current?.click()}
              className="sc-btn-primary inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium shadow-sm disabled:opacity-55"
            >
              {isAiChunkingBusy ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>{isAiChunkingBusy ? 'AI 拆题中…' : '上传 .md / .txt 真题'}</span>
            </button>

            <button
              type="button"
              data-ai-chunk-toggle="true"
              disabled={!canUseAiChunking || isAiChunkingBusy}
              aria-pressed={canUseAiChunking && useAiChunking}
              onClick={() => setUseAiChunking((prev) => !prev)}
              title={
                canUseAiChunking
                  ? '开启后将按 3000 字分段调用模型拆题并自动打标知识点与难度（失败自动回退本地切分）'
                  : '配置真实非空 API Key 并关闭演示模式后可用'
              }
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                canUseAiChunking && useAiChunking
                  ? 'border-accent/45 bg-accent-soft text-accent'
                  : 'border-border bg-canvas text-ink/85 hover:border-accent/35 hover:bg-surface/70'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span>AI 智能拆题</span>
            </button>

            <button
              type="button"
              onClick={() => void handleRestorePresets()}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-border bg-canvas px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:border-accent/35 hover:bg-surface/70 hover:text-ink"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" />
              <span>恢复默认样卷</span>
            </button>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={enableRag}
            onClick={() => onToggleEnableRag(!enableRag)}
            className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
              enableRag
                ? 'border-[var(--success)]/35 bg-[var(--success-soft)] text-[var(--success)]'
                : 'border-border bg-surface/50 text-muted'
            }`}
            title="控制解题对话时是否自动检索本地真题库"
          >
            <BookMarked className="h-3.5 w-3.5 shrink-0" />
            <span>{enableRag ? '对话联动已开' : '对话联动已关'}</span>
          </button>
        </div>

        {notice && (
          <div
            role="status"
            className={`flex items-start justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
              notice.tone === 'emerald'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                : notice.tone === 'rose'
                  ? 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300'
            }`}
          >
            <div className="flex min-w-0 items-start gap-1.5">
              {notice.tone === 'emerald' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--success)]" />
              ) : (
                <AlertCircle
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    notice.tone === 'rose' ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600'
                  }`}
                />
              )}
              <span className="min-w-0 break-words">{notice.text}</span>
            </div>
            <button
              type="button"
              aria-label="关闭提示"
              onClick={() => setNotice(null)}
              className="shrink-0 rounded p-0.5 opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </section>

      {/* 2. 实时三通道伪向量检索调试台 */}
      <section className="min-w-0 rounded-2xl border border-border/80 bg-canvas p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Search className="h-4 w-4 shrink-0 text-accent" />
            <h3 className="text-sm font-semibold text-ink">
              模拟检索测试台（三路分数拆解）
            </h3>
          </div>
          <div className="inline-flex items-center gap-0.5 rounded-xl bg-surface/80 p-0.5 text-xs font-medium">
            {(
              [
                { id: 'all', label: '全部' },
                { id: 'calculus', label: '高数' },
                { id: 'linalg', label: '线代' }
              ] as const
            ).map((scope) => (
              <button
                key={scope.id}
                type="button"
                onClick={() => setSearchScope(scope.id)}
                className={`min-h-[26px] rounded-lg px-2.5 transition-all ${
                  searchScope === scope.id
                    ? 'bg-canvas text-ink shadow-sm ring-1 ring-ink/[0.06]'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {scope.label}
              </button>
            ))}
          </div>
        </div>

        {/* 检索输入栏 */}
        <div className="relative mt-3">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted/80" />
          <input
            type="text"
            value={debugQuery}
            onChange={(e) => setDebugQuery(e.target.value)}
            placeholder="输入高数/线代题干、LaTeX 公式或考点关键词，实时查看三通道得分…"
            className="min-h-[36px] w-full rounded-xl border border-border bg-surface/40 py-1.5 pr-8 pl-9 text-xs text-ink placeholder:text-muted/65 focus:border-accent/55 focus:bg-canvas focus:outline-none focus:ring-2 focus:ring-accent/10 sm:text-sm"
          />
          {debugQuery && (
            <button
              type="button"
              aria-label="清空检索输入"
              onClick={() => setDebugQuery('')}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded-lg p-1 text-muted/80 hover:bg-surface hover:text-ink/85"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* 课堂演示快捷测试词条 */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-muted/80">快捷测试：</span>
          {QUICK_TEST_QUERIES.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setSearchScope(preset.scope);
                setDebugQuery(preset.query);
              }}
              className="rounded-lg bg-surface px-2.5 py-1 text-[11px] font-medium text-muted transition-colors hover:bg-accent-soft hover:text-accent"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* 实时检索结果与三通道得分拆解 */}
        {debugRetrieval.hasQuery && (
          <div className="mt-3.5 space-y-2.5 border-t border-border/70 pt-3.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-muted">
              <span className="tabular-nums">
                命中{' '}
                <strong className="font-semibold text-ink">
                  {debugRetrieval.results.length}
                </strong>{' '}
                条真题 · 耗时{' '}
                <strong className="font-semibold text-[var(--success)]">
                  {debugRetrieval.elapsedMs} ms
                </strong>
              </span>
              <span className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted">
                权重 词法 {debugRetrieval.weights.lexical.toFixed(2)} / 算子{' '}
                {debugRetrieval.weights.math.toFixed(2)} / 标签{' '}
                {debugRetrieval.weights.tag.toFixed(2)}
              </span>
            </div>

            {debugRetrieval.results.length === 0 ? (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-300">
                {stats.enabledChunks === 0
                  ? '当前没有已启用的真题卷，请在下方开启至少一份试卷后再检索。'
                  : `未达到最低相关度阈值（minScore = ${DEFAULT_MIN_SCORE}），防误命中保护已拦截无关短句，不会向对话误挂真题。`}
              </div>
            ) : (
              <div className="space-y-2.5">
                {debugRetrieval.results.map((result, idx) => {
                  const sourceDoc = docMap.get(result.chunk.docId);
                  const subjectMeta = getSubjectMeta(result.chunk.subject);

                  return (
                    <article
                      key={result.chunk.id}
                      className="min-w-0 rounded-xl border border-ink/15 bg-surface/50 p-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-accent text-[11px] font-bold text-white">
                              {idx + 1}
                            </span>
                            <span
                              className={`inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${subjectMeta.badgeClass}`}
                            >
                              {subjectMeta.short}
                            </span>
                            <h4 className="min-w-0 break-words text-xs font-semibold text-ink sm:text-sm">
                              {result.chunk.title}
                            </h4>
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-muted">
                            来源：{sourceDoc?.title ?? result.chunk.sourceFile}
                            {result.chunk.year ? ` · ${result.chunk.year}` : ''}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className="rounded-lg bg-emerald-500/15 px-2 py-0.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 ring-1 ring-inset ring-emerald-200/80">
                            {formatPercent(result.score)} 匹配
                          </span>
                          <button
                            type="button"
                            onClick={() => handleLaunchProblem(result.chunk)}
                            className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-accent-hover"
                          >
                            <span>去解题</span>
                            <ArrowRight className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      {/* 三路混合打分拆解条 */}
                      <div className="mt-2.5 grid grid-cols-3 gap-2">
                        <div className="rounded-lg border border-ink/10 bg-canvas px-2 py-1.5">
                          <div className="flex items-center justify-between text-[10px] text-muted">
                            <span>词法 lexical</span>
                            <span className="font-semibold text-accent tabular-nums">
                              {result.breakdown.lexicalScore.toFixed(2)}
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface">
                            <div
                              className="h-full rounded-full bg-accent"
                              style={{
                                width: formatPercent(result.breakdown.lexicalScore)
                              }}
                            />
                          </div>
                        </div>

                        <div className="rounded-lg border border-ink/10 bg-canvas px-2 py-1.5">
                          <div className="flex items-center justify-between text-[10px] text-muted">
                            <span>算子 math</span>
                            <span className="font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                              {result.breakdown.mathScore.toFixed(2)}
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface">
                            <div
                              className="h-full rounded-full bg-emerald-500/150"
                              style={{
                                width: formatPercent(result.breakdown.mathScore)
                              }}
                            />
                          </div>
                        </div>

                        <div className="rounded-lg border border-ink/10 bg-canvas px-2 py-1.5">
                          <div className="flex items-center justify-between text-[10px] text-muted">
                            <span>标签 tag</span>
                            <span className="font-semibold text-amber-700 dark:text-amber-300 tabular-nums">
                              {result.breakdown.tagScore.toFixed(2)}
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface">
                            <div
                              className="h-full rounded-full bg-amber-500/100"
                              style={{
                                width: formatPercent(result.breakdown.tagScore)
                              }}
                            />
                          </div>
                        </div>
                      </div>

                      {/* 命中特征解释芯片 */}
                      {(result.matchedOperators.length > 0 ||
                        result.matchedTags.length > 0 ||
                        result.matchedTerms.length > 0) && (
                        <div className="mt-2 flex flex-wrap gap-1.5 text-[10px]">
                          {result.matchedOperators.map((op) => (
                            <span
                              key={`op_${op}`}
                              className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 font-mono font-medium text-emerald-800 dark:text-emerald-200 ring-1 ring-inset ring-emerald-200/70"
                            >
                              算子 {op}
                            </span>
                          ))}
                          {result.matchedTags.map((tag) => (
                            <span
                              key={`tag_${tag}`}
                              className="rounded-md bg-amber-500/10 px-1.5 py-0.5 font-medium text-amber-800 dark:text-amber-300 ring-1 ring-inset ring-amber-200/70"
                            >
                              #{tag}
                            </span>
                          ))}
                          {result.matchedTerms.slice(0, 4).map((term) => (
                            <span
                              key={`term_${term}`}
                              className="rounded-md bg-accent-soft px-1.5 py-0.5 font-medium text-accent ring-1 ring-inset ring-accent/25"
                            >
                              词:{term}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* 防剧透核心思路摘要 */}
                      <div className="mt-2 rounded-lg border border-amber-500/25 bg-amber-500/100/10 px-2.5 py-1.5">
                        <p className="mb-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                          防剧透思路摘要（注入给助教的引导提示）：
                        </p>
                        <MathMarkdown
                          content={result.chunk.hintSummary}
                          className="text-xs leading-6 text-ink/85"
                        />
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 3. 真题试卷列表与单题切片展开预览 */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-xs font-semibold text-muted">
            试卷目录（点击展开查看公式切片并一键「去解题」）
          </h3>
          <span className="text-[11px] text-muted/80">
            共 {docs.length} 份试卷
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2">
            <FilterSortPopover
              subjects={subjects}
              selectedSubjectId={subjectFilterId}
              onChangeSelectedSubjectId={setSubjectFilterId}
              buttonLabel="学科筛选"
              compact={false}
              align="left"
              testId="rag-docs"
            />
          </div>
        </div>

        {docs
          .filter((doc) => {
            if (subjectFilterId === 'all') return true;
            const effectiveId = doc.subjectId || doc.subject;
            return effectiveId === subjectFilterId;
          })
          .map((doc) => {
          const isExpanded = Boolean(expandedDocIds[doc.id]);
          const chunks = isExpanded ? getChunksForDocument(doc) : [];

          return (
            <article
              key={doc.id}
              className={`min-w-0 overflow-hidden rounded-2xl border bg-canvas shadow-sm transition-colors ${
                doc.enabled
                  ? 'border-ink/10'
                  : 'border-ink/10 opacity-75'
              }`}
            >
              {/* 试卷摘要顶栏 */}
              <div className="flex items-start justify-between gap-2 p-3.5 sm:p-4">
                <button
                  type="button"
                  onClick={() => toggleExpandDoc(doc.id)}
                  className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                >
                  <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-surface text-muted">
                    <FileText className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <SubjectBadgePicker
                        subjects={subjects}
                        subjectId={doc.subjectId}
                        fallbackSubject={doc.subject}
                        onSelect={(nextSubjectId, nextBase) => {
                          void updateExamDocumentSubjectAsync(
                            docs,
                            doc.id,
                            nextBase,
                            nextSubjectId
                          ).then((nextDocs) => setDocs(nextDocs));
                        }}
                      />
                      {doc.isPreset ? (
                        <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                          <Sparkles className="h-2.5 w-2.5" />
                          内置样卷
                        </span>
                      ) : (
                        <span className="inline-flex shrink-0 items-center rounded-md bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent">
                          自传试卷
                        </span>
                      )}
                      <span className="text-[11px] font-medium text-muted">
                        {doc.chunkCount} 题
                      </span>
                    </div>
                    <h4 className="mt-1 break-words text-sm font-semibold text-ink">
                      {doc.title}
                    </h4>
                    <p className="mt-0.5 truncate text-[11px] text-muted/80">
                      {doc.fileName}
                    </p>
                  </div>
                </button>

                {/* 启用开关、删除与展开箭头 */}
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={doc.enabled}
                    aria-label={`${doc.enabled ? '停用' : '启用'}试卷 ${doc.title}`}
                    onClick={() => void handleToggleDoc(doc.id)}
                    className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                      doc.enabled
                        ? 'justify-end bg-emerald-500/150'
                        : 'justify-start bg-ink/25'
                    }`}
                    title={doc.enabled ? '已启用检索，点击停用' : '已停用，点击启用'}
                  >
                    <span className="h-4 w-4 rounded-full bg-canvas shadow-sm" />
                  </button>

                  {!doc.isPreset && (
                    <button
                      type="button"
                      aria-label={`删除试卷 ${doc.title}`}
                      onClick={() => void handleDeleteDoc(doc)}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted/80 transition-colors hover:bg-rose-500/100/10 hover:text-rose-600 dark:text-rose-400"
                      title="删除自传试卷"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}

                  <button
                    type="button"
                    aria-label={isExpanded ? '收起真题列表' : '展开真题列表'}
                    onClick={() => toggleExpandDoc(doc.id)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface hover:text-ink"
                  >
                    {isExpanded ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              {/* 展开后的真题切片列表 */}
              {isExpanded && (
                <div className="space-y-2.5 border-t border-ink/10 bg-surface/60 p-3 sm:p-3.5">
                  {chunks.map((chunk, idx) => (
                    <div
                      key={chunk.id}
                      className="min-w-0 rounded-xl border border-ink/10 bg-canvas p-3 shadow-sm"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-md bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-muted">
                              第 {idx + 1} 题
                            </span>
                            {chunk.year && (
                              <span className="rounded-md bg-surface px-1.5 py-0.5 text-[10px] font-medium text-muted">
                                {chunk.year}
                              </span>
                            )}
                            <h5 className="min-w-0 break-words text-xs font-semibold text-ink sm:text-sm">
                              {chunk.title}
                            </h5>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleLaunchProblem(chunk)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-accent px-2.5 py-1 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover"
                          title="带着纯净题干前往解题对话（不剧透解析与答案）"
                        >
                          <span>去解题</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {/* 纯净题干渲染（MathMarkdown 保护矩阵换行与横向滚动） */}
                      <div className="mt-2 min-w-0">
                        <MathMarkdown
                          content={chunk.questionText}
                          className="text-[14px] leading-7 text-ink"
                        />
                      </div>

                      {/* 考点标签与抽取的数学算子 */}
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                        {chunk.tags.map((tag) => (
                          <span
                            key={tag}
                            className="inline-flex items-center gap-0.5 rounded-md bg-accent-soft px-1.5 py-0.5 font-medium text-accent"
                          >
                            <Tag className="h-2.5 w-2.5" />
                            {tag}
                          </span>
                        ))}
                        {chunk.mathOperators.slice(0, 6).map((op) => (
                          <code
                            key={op}
                            className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted"
                          >
                            {op}
                          </code>
                        ))}
                      </div>

                      {/* 防剧透核心思路摘要 */}
                      <div className="mt-2 rounded-lg border border-amber-500/25 bg-amber-500/100/10 px-2.5 py-1.5">
                        <p className="text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                          防剧透核心思路（绝不含最终答案）：
                        </p>
                        <MathMarkdown
                          content={chunk.hintSummary}
                          className="mt-0.5 text-xs leading-6 text-ink/85"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </article>
          );
        })}
      </section>
        </>
      )}

      {workbenchOpen && (
        <React.Suspense
          fallback={
            <div className="fixed inset-0 z-40 flex items-center justify-center bg-surface/90 text-xs font-medium text-muted">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-accent" />
              <span>正在加载整卷切题工作台…</span>
            </div>
          }
        >
          <LazyExamCropWorkbench
            open={workbenchOpen}
            modelConfig={modelConfig}
            existingExamSets={examSets}
            initialTargetExamSetId={workbenchTargetSetId}
            initialPdfFile={pendingPdfFile}
            onConsumeInitialPdfFile={onConsumePendingPdfFile}
            onRagDocsMutated={() => {
              void loadExamDocumentsAsync().then((loaded) => setDocs(loaded));
            }}
            onClose={() => setWorkbenchOpen(false)}
            onArchived={(result) => void handleWorkbenchArchived(result)}
          />
        </React.Suspense>
      )}

      <ImageLightbox
        src={lightboxState.src}
        assetId={lightboxState.assetId}
        onClose={() => setLightboxState({ src: null, assetId: null })}
      />
        </div>
      </div>
    </div>
  );
};
