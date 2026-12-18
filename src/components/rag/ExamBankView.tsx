import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookMarked,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  Library,
  Loader2,
  RotateCcw,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import {
  deleteExamDocumentAsync,
  getAllExamChunks,
  getChunksForDocument,
  importMarkdownExamAsync,
  loadExamDocumentsAsync,
  restorePresetExamDocumentsAsync,
  toggleExamDocumentEnabledAsync
} from '../../lib/rag/examStorage';
import {
  DEFAULT_MIN_SCORE,
  getEffectiveWeights,
  retrieveExamChunks
} from '../../lib/rag/retriever';
import type { ExamChunk, ExamDocument, SubjectType } from '../../types/rag';
import { MathMarkdown } from '../common/MathMarkdown';

export interface PendingExamProblem {
  id: string;
  subject: SubjectType;
  title: string;
  questionText: string;
  sourceDocTitle: string;
}

export interface ExamBankViewProps {
  enableRag: boolean;
  onToggleEnableRag: (next: boolean) => void;
  onStartProblemInChat: (problem: PendingExamProblem) => void;
  storageRevision?: number;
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
      badgeClass: 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-200/80'
    };
  }
  return {
    short: '线代',
    full: '线性代数',
    badgeClass: 'bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200/80'
  };
}

function makeProblemLaunchId(chunkId: string): string {
  return `launch_${chunkId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

export const ExamBankView: React.FC<ExamBankViewProps> = ({
  enableRag,
  onToggleEnableRag,
  onStartProblemInChat,
  storageRevision = 0
}) => {
  const [isHydrated, setIsHydrated] = useState(false);
  const [docs, setDocs] = useState<ExamDocument[]>([]);
  const [uploadSubjectMode, setUploadSubjectMode] =
    useState<UploadSubjectMode>('auto');
  const [notice, setNotice] = useState<NoticeState | null>(null);

  const [expandedDocIds, setExpandedDocIds] = useState<Record<string, boolean>>({});
  const [debugQuery, setDebugQuery] = useState('');
  const [searchScope, setSearchScope] = useState<SearchScope>('all');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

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
    const importedIds: string[] = [];

    for (const file of files) {
      try {
        const rawContent = await file.text();
        const result = await importMarkdownExamAsync(currentDocs, {
          fileName: file.name,
          rawContent,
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
          firstError = `读取文件「${file.name}」失败，请确认文件为 UTF-8 编码 Markdown。`;
        }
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
      setNotice({
        tone: firstError ? 'amber' : 'emerald',
        text: firstError
          ? `已成功导入 ${importedCount} 份真题（共 ${importedChunks} 题）；另有文件失败：${firstError}`
          : `已导入 ${importedCount} 份真题卷，自动切分出 ${importedChunks} 道真题（归类：${lastSubjectText}${uploadSubjectMode === 'auto' ? ' · 自动识别' : ''}）。`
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

  if (!isHydrated) {
    return (
      <div className="flex min-w-0 flex-col gap-3 pb-4">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
            <span>正在从本地 IndexedDB 加载真题库与切片索引…</span>
          </div>
          <div className="mt-3 h-4 w-2/3 animate-pulse rounded bg-slate-100" />
          <div className="mt-2 h-4 w-1/2 animate-pulse rounded bg-slate-100" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-3 pb-4">
      {/* 1. 顶部真题库汇总与上传管理卡片 */}
      <section className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <Library className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-slate-900 sm:text-base">
                本地期末真题库（伪向量 RAG）
              </h2>
              <p className="text-[11px] text-slate-500">
                纯前端公式防截断切片 · 已启用{' '}
                <strong className="font-semibold text-slate-700">
                  {stats.enabledDocsCount}/{stats.totalDocs}
                </strong>{' '}
                卷 · 可检索{' '}
                <strong className="font-semibold text-indigo-600">
                  {stats.enabledChunks}
                </strong>{' '}
                / {stats.totalChunks} 题
              </p>
            </div>
          </div>

          {/* 快捷同步对话 RAG 总开关 */}
          <button
            type="button"
            role="switch"
            aria-checked={enableRag}
            onClick={() => onToggleEnableRag(!enableRag)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
              enableRag
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-slate-200 bg-slate-100 text-slate-600'
            }`}
            title="控制解题对话时是否自动检索本地真题库"
          >
            <BookMarked className="h-3.5 w-3.5 shrink-0" />
            <span>{enableRag ? '对话联动开' : '对话联动关'}</span>
          </button>
        </div>

        {/* 上传 .md 学科选择与操作条 */}
        <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <div
            role="group"
            aria-label="上传试卷学科归属"
            className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-medium"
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
                className={`rounded-lg px-2 py-1 transition-colors ${
                  uploadSubjectMode === opt.id
                    ? 'bg-white font-semibold text-indigo-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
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
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700"
          >
            <Upload className="h-3.5 w-3.5 shrink-0" />
            <span>上传 .md 真题</span>
          </button>

          <button
            type="button"
            onClick={() => void handleRestorePresets()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" />
            <span>恢复默认样卷</span>
          </button>
        </div>

        {notice && (
          <div
            role="status"
            className={`mt-3 flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-xs leading-relaxed ${
              notice.tone === 'emerald'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : notice.tone === 'rose'
                  ? 'border-rose-200 bg-rose-50 text-rose-800'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
            }`}
          >
            <div className="flex min-w-0 items-start gap-1.5">
              {notice.tone === 'emerald' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              ) : (
                <AlertCircle
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    notice.tone === 'rose' ? 'text-rose-600' : 'text-amber-600'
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
      <section className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Search className="h-4 w-4 shrink-0 text-indigo-600" />
            <h3 className="text-sm font-semibold text-slate-900">
              模拟检索测试台（三路分数拆解）
            </h3>
          </div>
          <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-medium">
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
                className={`rounded-lg px-2 py-0.5 transition-colors ${
                  searchScope === scope.id
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {scope.label}
              </button>
            ))}
          </div>
        </div>

        {/* 检索输入栏 */}
        <div className="relative mt-2.5">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={debugQuery}
            onChange={(e) => setDebugQuery(e.target.value)}
            placeholder="输入高数/线代题干、LaTeX 公式或考点关键词，实时查看三通道得分…"
            className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2 pr-8 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-600/15 sm:text-sm"
          />
          {debugQuery && (
            <button
              type="button"
              aria-label="清空检索输入"
              onClick={() => setDebugQuery('')}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* 课堂演示快捷测试词条 */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-slate-400">快捷测试：</span>
          {QUICK_TEST_QUERIES.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setSearchScope(preset.scope);
                setDebugQuery(preset.query);
              }}
              className="rounded-lg border border-slate-200/90 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 transition-colors hover:border-indigo-200 hover:bg-indigo-50/70 hover:text-indigo-700"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* 实时检索结果与三通道得分拆解 */}
        {debugRetrieval.hasQuery && (
          <div className="mt-3 space-y-2.5 border-t border-slate-100 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-slate-500">
              <span>
                命中{' '}
                <strong className="font-semibold text-slate-800">
                  {debugRetrieval.results.length}
                </strong>{' '}
                条真题 · 耗时{' '}
                <strong className="font-semibold text-emerald-700">
                  {debugRetrieval.elapsedMs} ms
                </strong>
              </span>
              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                权重 词法 {debugRetrieval.weights.lexical.toFixed(2)} / 算子{' '}
                {debugRetrieval.weights.math.toFixed(2)} / 标签{' '}
                {debugRetrieval.weights.tag.toFixed(2)}
              </span>
            </div>

            {debugRetrieval.results.length === 0 ? (
              <div className="rounded-xl border border-amber-200/80 bg-amber-50/80 px-3 py-2.5 text-xs text-amber-800">
                {stats.enabledChunks === 0
                  ? '当前没有已启用的真题卷，请在下方开启至少一份试卷后再检索。'
                  : `未达到最低相关度阈值（minScore = ${DEFAULT_MIN_SCORE}），防误命中保护已拦截无关短句，不会向对话误挂真题。`}
              </div>
            ) : (
              <div className="space-y-2.5">
                {debugRetrieval.results.map((result, idx) => {
                  const sourceDoc = docMap.get(result.chunk.docId);
                  const subjectMeta = getSubjectMeta(result.chunk.subject);
                  if (!isHydrated) {
    return (
      <div className="flex min-w-0 flex-col gap-3 pb-4">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
            <span>正在从本地 IndexedDB 加载真题库与切片索引…</span>
          </div>
          <div className="mt-3 h-4 w-2/3 animate-pulse rounded bg-slate-100" />
          <div className="mt-2 h-4 w-1/2 animate-pulse rounded bg-slate-100" />
        </div>
      </div>
    );
  }

  return (
                    <article
                      key={result.chunk.id}
                      className="min-w-0 rounded-xl border border-slate-200/90 bg-slate-50/50 p-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-indigo-600 text-[11px] font-bold text-white">
                              {idx + 1}
                            </span>
                            <span
                              className={`inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${subjectMeta.badgeClass}`}
                            >
                              {subjectMeta.short}
                            </span>
                            <h4 className="min-w-0 break-words text-xs font-semibold text-slate-900 sm:text-sm">
                              {result.chunk.title}
                            </h4>
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-slate-500">
                            来源：{sourceDoc?.title ?? result.chunk.sourceFile}
                            {result.chunk.year ? ` · ${result.chunk.year}` : ''}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className="rounded-lg bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-700 ring-1 ring-inset ring-emerald-200/80">
                            {formatPercent(result.score)} 匹配
                          </span>
                          <button
                            type="button"
                            onClick={() => handleLaunchProblem(result.chunk)}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-indigo-700"
                          >
                            <span>去解题</span>
                            <ArrowRight className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      {/* 三路混合打分拆解条 */}
                      <div className="mt-2.5 grid grid-cols-3 gap-2">
                        <div className="rounded-lg border border-slate-200/80 bg-white px-2 py-1.5">
                          <div className="flex items-center justify-between text-[10px] text-slate-500">
                            <span>词法 lexical</span>
                            <span className="font-semibold text-indigo-700 tabular-nums">
                              {result.breakdown.lexicalScore.toFixed(2)}
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-indigo-600"
                              style={{
                                width: formatPercent(result.breakdown.lexicalScore)
                              }}
                            />
                          </div>
                        </div>

                        <div className="rounded-lg border border-slate-200/80 bg-white px-2 py-1.5">
                          <div className="flex items-center justify-between text-[10px] text-slate-500">
                            <span>算子 math</span>
                            <span className="font-semibold text-emerald-700 tabular-nums">
                              {result.breakdown.mathScore.toFixed(2)}
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-emerald-500"
                              style={{
                                width: formatPercent(result.breakdown.mathScore)
                              }}
                            />
                          </div>
                        </div>

                        <div className="rounded-lg border border-slate-200/80 bg-white px-2 py-1.5">
                          <div className="flex items-center justify-between text-[10px] text-slate-500">
                            <span>标签 tag</span>
                            <span className="font-semibold text-amber-700 tabular-nums">
                              {result.breakdown.tagScore.toFixed(2)}
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-amber-500"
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
                              className="rounded-md bg-emerald-50 px-1.5 py-0.5 font-mono font-medium text-emerald-800 ring-1 ring-inset ring-emerald-200/70"
                            >
                              算子 {op}
                            </span>
                          ))}
                          {result.matchedTags.map((tag) => (
                            <span
                              key={`tag_${tag}`}
                              className="rounded-md bg-amber-50 px-1.5 py-0.5 font-medium text-amber-800 ring-1 ring-inset ring-amber-200/70"
                            >
                              #{tag}
                            </span>
                          ))}
                          {result.matchedTerms.slice(0, 4).map((term) => (
                            <span
                              key={`term_${term}`}
                              className="rounded-md bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-700 ring-1 ring-inset ring-indigo-200/70"
                            >
                              词:{term}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* 防剧透核心思路摘要 */}
                      <div className="mt-2 rounded-lg border border-amber-200/70 bg-amber-50/50 px-2.5 py-1.5">
                        <p className="mb-0.5 text-[10px] font-semibold text-amber-800">
                          防剧透思路摘要（注入给助教的引导提示）：
                        </p>
                        <MathMarkdown
                          content={result.chunk.hintSummary}
                          className="text-xs leading-6 text-slate-700"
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
          <h3 className="text-xs font-semibold text-slate-600">
            试卷目录（点击展开查看公式切片并一键「去解题」）
          </h3>
          <span className="text-[11px] text-slate-400">
            共 {docs.length} 份试卷
          </span>
        </div>

        {docs.map((doc) => {
          const isExpanded = Boolean(expandedDocIds[doc.id]);
          const subjectMeta = getSubjectMeta(doc.subject);
          const chunks = isExpanded ? getChunksForDocument(doc) : [];

          if (!isHydrated) {
    return (
      <div className="flex min-w-0 flex-col gap-3 pb-4">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
            <span>正在从本地 IndexedDB 加载真题库与切片索引…</span>
          </div>
          <div className="mt-3 h-4 w-2/3 animate-pulse rounded bg-slate-100" />
          <div className="mt-2 h-4 w-1/2 animate-pulse rounded bg-slate-100" />
        </div>
      </div>
    );
  }

  return (
            <article
              key={doc.id}
              className={`min-w-0 overflow-hidden rounded-2xl border bg-white shadow-sm transition-colors ${
                doc.enabled
                  ? 'border-slate-200/80'
                  : 'border-slate-200/60 opacity-75'
              }`}
            >
              {/* 试卷摘要顶栏 */}
              <div className="flex items-start justify-between gap-2 p-3.5 sm:p-4">
                <button
                  type="button"
                  onClick={() => toggleExpandDoc(doc.id)}
                  className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                >
                  <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600">
                    <FileText className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${subjectMeta.badgeClass}`}
                      >
                        {subjectMeta.short}
                      </span>
                      {doc.isPreset ? (
                        <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                          <Sparkles className="h-2.5 w-2.5" />
                          内置样卷
                        </span>
                      ) : (
                        <span className="inline-flex shrink-0 items-center rounded-md bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                          自传试卷
                        </span>
                      )}
                      <span className="text-[11px] font-medium text-slate-500">
                        {doc.chunkCount} 题
                      </span>
                    </div>
                    <h4 className="mt-1 break-words text-sm font-semibold text-slate-900">
                      {doc.title}
                    </h4>
                    <p className="mt-0.5 truncate text-[11px] text-slate-400">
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
                        ? 'justify-end bg-emerald-500'
                        : 'justify-start bg-slate-300'
                    }`}
                    title={doc.enabled ? '已启用检索，点击停用' : '已停用，点击启用'}
                  >
                    <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                  </button>

                  {!doc.isPreset && (
                    <button
                      type="button"
                      aria-label={`删除试卷 ${doc.title}`}
                      onClick={() => void handleDeleteDoc(doc)}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
                      title="删除自传试卷"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}

                  <button
                    type="button"
                    aria-label={isExpanded ? '收起真题列表' : '展开真题列表'}
                    onClick={() => toggleExpandDoc(doc.id)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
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
                <div className="space-y-2.5 border-t border-slate-100 bg-slate-50/60 p-3 sm:p-3.5">
                  {chunks.map((chunk, idx) => (
                    <div
                      key={chunk.id}
                      className="min-w-0 rounded-xl border border-slate-200/80 bg-white p-3 shadow-sm"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                              第 {idx + 1} 题
                            </span>
                            {chunk.year && (
                              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                                {chunk.year}
                              </span>
                            )}
                            <h5 className="min-w-0 break-words text-xs font-semibold text-slate-900 sm:text-sm">
                              {chunk.title}
                            </h5>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleLaunchProblem(chunk)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700"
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
                          className="text-[14px] leading-7 text-slate-800"
                        />
                      </div>

                      {/* 考点标签与抽取的数学算子 */}
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                        {chunk.tags.map((tag) => (
                          <span
                            key={tag}
                            className="inline-flex items-center gap-0.5 rounded-md bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-700"
                          >
                            <Tag className="h-2.5 w-2.5" />
                            {tag}
                          </span>
                        ))}
                        {chunk.mathOperators.slice(0, 6).map((op) => (
                          <code
                            key={op}
                            className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600"
                          >
                            {op}
                          </code>
                        ))}
                      </div>

                      {/* 防剧透核心思路摘要 */}
                      <div className="mt-2 rounded-lg border border-amber-200/70 bg-amber-50/50 px-2.5 py-1.5">
                        <p className="text-[10px] font-semibold text-amber-800">
                          防剧透核心思路（绝不含最终答案）：
                        </p>
                        <MathMarkdown
                          content={chunk.hintSummary}
                          className="mt-0.5 text-xs leading-6 text-slate-700"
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
    </div>
  );
};
