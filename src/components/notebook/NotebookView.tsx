/**
 * SocraticCalc · 成员 B 主模块：错题本管理 + 三档可打印 HTML 学案工坊。
 *
 * 文件边界：只使用 src/components/notebook/、src/lib/html-template/ 与 services/exportHtml.ts；
 * 错题权威源是共享层 MISTAKES_STORAGE_KEY，不写第二份存储；学案生成只调用成员 A 的统一服务
 * generateStudyGuide（本组件绝不 fetch('/api/chat')），HTML 下载只走 exportStudyGuideHtml。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Circle,
  Download,
  FileText,
  GraduationCap,
  ListTodo,
  Loader2,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import type {
  MistakeItem,
  StudyGuidePayload,
  StudyGuideSize
} from '../../types/mistake';
import type { SubjectType } from '../../types/rag';
import type { ModelConfig } from '../../types/settings';
import { MISTAKES_STORAGE_KEY, loadMistakes } from '../../services/mistakeStorage';
import { generateStudyGuide } from '../../services/studyGuide';
import { exportStudyGuideHtml } from '../../services/exportHtml';
import { isModelConfigReady } from '../settings/settingsStorage';
import { MathMarkdown } from '../common/MathMarkdown';
import {
  NOTEBOOK_IMPORT_MAX_BYTES,
  NotebookImportError,
  deleteMistakesByIds,
  downloadMistakesBackup,
  mergeImportedMistakes,
  notifyMistakesChanged,
  parseMistakesImportText,
  serializeMistakesBackup,
  toggleMistakeMastered
} from './notebookStorage';
import {
  STUDY_GUIDE_SIZE_LABELS,
  STUDY_GUIDE_SUBJECT_LABELS,
  renderStudyGuideHtml
} from '../../lib/html-template/renderStudyGuide';
import { appendQuickDailyTodo } from '../../lib/db/studyPlanRepo';

export interface PendingStudyGuideLaunch {
  size: StudyGuideSize;
  subjectFilter?: 'all' | SubjectType;
  nonce: number;
}

export interface NotebookViewProps {
  modelConfig: ModelConfig;
  storageRevision: number;
  onOpenSettings?: () => void;
  onMistakesMutated: () => void;
  pendingStudyGuideLaunch?: PendingStudyGuideLaunch | null;
  onConsumeStudyGuideLaunch?: () => void;
}

type ViewMode = 'mistakes' | 'guide';
type SubjectFilter = 'all' | SubjectType;
type StatusFilter = 'all' | 'pending' | 'mastered';
interface Feedback {
  tone: 'success' | 'error' | 'info';
  text: string;
}

const SUBJECT_LABELS: Record<SubjectType, string> = {
  calculus: '高等数学',
  linalg: '线性代数'
};
const SOURCE_LABELS: Record<MistakeItem['source'], string> = {
  'variant-wrong': '变式答错',
  manual: '手动收藏'
};

const SIZE_OPTIONS: Array<{
  value: StudyGuideSize;
  name: string;
  desc: string;
  detail: string;
}> = [
  { value: 'compact', name: '精简速览版', desc: '2 道巩固题 · 约 5 分钟', detail: '适合课间快速过一遍起手式' },
  { value: 'standard', name: '标准复盘版', desc: '3 道巩固题 · 约 8 分钟', detail: '方法、诊断、分层练习均衡' },
  { value: 'intensive', name: '强化刷题版', desc: '5 道巩固题 · 约 12 分钟', detail: '覆盖基础、中等、拔高三个档位' }
];

const PRIMARY_BUTTON =
  'sc-btn-primary inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium shadow-sm disabled:cursor-not-allowed sm:text-[13px]';
const SECONDARY_BUTTON =
  'sc-pressable inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-border bg-canvas px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent/35 hover:bg-surface/70 disabled:cursor-not-allowed disabled:opacity-50 sm:text-[13px]';
const SOFT_BUTTON =
  'sc-pressable inline-flex min-h-[32px] items-center justify-center gap-1.5 rounded-lg bg-surface px-2.5 py-1 text-xs font-medium text-ink/85 transition-colors hover:bg-accent-soft hover:text-accent disabled:cursor-not-allowed disabled:opacity-50';
const DANGER_SOFT_BUTTON =
  'sc-pressable inline-flex min-h-[32px] items-center justify-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-muted transition-colors hover:bg-rose-500/10 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:text-rose-400';
const DANGER_BUTTON =
  'sc-pressable inline-flex min-h-[32px] items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50';

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function sizeLabelOf(size: StudyGuideSize): string {
  return STUDY_GUIDE_SIZE_LABELS[size] ?? '错题复盘学案';
}

function feedbackClass(tone: Feedback['tone']): string {
  if (tone === 'success') return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200';
  if (tone === 'error') return 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-200';
  return 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200';
}

export function NotebookView({
  modelConfig,
  storageRevision,
  onOpenSettings,
  onMistakesMutated,
  pendingStudyGuideLaunch = null,
  onConsumeStudyGuideLaunch
}: NotebookViewProps) {
  const [mistakes, setMistakes] = useState<MistakeItem[]>(() => loadMistakes());
  const [viewMode, setViewMode] = useState<ViewMode>('mistakes');
  const [subjectFilter, setSubjectFilter] = useState<SubjectFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const callbackRef = useRef(onMistakesMutated);
  const consumedGuideNonceRef = useRef<number | null>(null);

  const [guideSize, setGuideSize] = useState<StudyGuideSize>('standard');
  const [guide, setGuide] = useState<StudyGuidePayload | null>(null);
  const [previewHtml, setPreviewHtml] = useState('');
  const [generating, setGenerating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [guideError, setGuideError] = useState<string | null>(null);
  const [guideTipsOpen, setGuideTipsOpen] = useState(false);
  const [guideSourceNote, setGuideSourceNote] = useState(
    '专属生成 · 仅使用你错题本中的题目'
  );
  const modelReady = isModelConfigReady(modelConfig);

  useEffect(() => {
    callbackRef.current = onMistakesMutated;
  }, [onMistakesMutated]);

  // storageRevision 递增（如解题页新收藏/导入恢复/同步落盘）；每次变化都从权威 localStorage 重读。
  useEffect(() => {
    setMistakes(loadMistakes());
    setSelectedIds(new Set());
    setPendingDeleteId(null);
    setConfirmBulkDelete(false);
  }, [storageRevision]);

  // 跨标签页同步：另一个标签页修改同一个权威键时刷新本页视图。
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== MISTAKES_STORAGE_KEY) return;
      setMistakes(loadMistakes());
      setSelectedIds(new Set());
      setPendingDeleteId(null);
      setConfirmBulkDelete(false);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // 外部状态变化或删除后，清掉已经不存在于列表里的选择。
  useEffect(() => {
    setSelectedIds((prev) => {
      const valid = new Set(mistakes.map((item) => item.id));
      const next = new Set<string>();
      prev.forEach((id) => { if (valid.has(id)) next.add(id); });
      return next.size === prev.size ? prev : next;
    });
  }, [mistakes]);

  // 个人 Agent L3 确认卡片触发：切换至学案工坊并应用指定档位
  useEffect(() => {
    if (
      !pendingStudyGuideLaunch ||
      consumedGuideNonceRef.current === pendingStudyGuideLaunch.nonce
    ) {
      return;
    }
    consumedGuideNonceRef.current = pendingStudyGuideLaunch.nonce;
    setViewMode('guide');
    setGuideSize(pendingStudyGuideLaunch.size);
    if (pendingStudyGuideLaunch.subjectFilter) {
      setSubjectFilter(pendingStudyGuideLaunch.subjectFilter);
    }
    setGuideError(null);
    onConsumeStudyGuideLaunch?.();
  }, [onConsumeStudyGuideLaunch, pendingStudyGuideLaunch]);

  const subjectCounts = useMemo(() => ({
    all: mistakes.length,
    calculus: mistakes.filter((item) => item.subject === 'calculus').length,
    linalg: mistakes.filter((item) => item.subject === 'linalg').length
  }), [mistakes]);
  const pendingCount = useMemo(() => mistakes.filter((item) => !item.mastered).length, [mistakes]);
  const masteredCount = mistakes.length - pendingCount;

  const filteredMistakes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return mistakes.filter((item) => {
      if (subjectFilter !== 'all' && item.subject !== subjectFilter) return false;
      if (statusFilter === 'pending' && item.mastered) return false;
      if (statusFilter === 'mastered' && !item.mastered) return false;
      if (!q) return true;
      const haystack = [
        item.topic, item.question, item.wrongAttempt ?? '', item.correctIdea,
        item.tags.join(' '), item.sessionTitle ?? '', item.relatedExamTitle ?? ''
      ].join(' ').toLowerCase();
      return haystack.includes(q);
    });
  }, [mistakes, subjectFilter, statusFilter, query]);

  const selectedVisibleCount = filteredMistakes.filter((item) => selectedIds.has(item.id)).length;
  const allVisibleSelected = filteredMistakes.length > 0 && selectedVisibleCount === filteredMistakes.length;
  const someVisibleSelected = selectedVisibleCount > 0 && !allVisibleSelected;

  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someVisibleSelected;
  }, [someVisibleSelected, filteredMistakes.length]);

  async function commitNext(
    next: MistakeItem[],
    message: string,
    actionKey: string,
    after?: () => void
  ): Promise<void> {
    setBusyAction(actionKey);
    try {
      setMistakes(next);
      setFeedback({ tone: 'success', text: message });
      if (after) after();
      await notifyMistakesChanged(callbackRef.current);
    } catch (error) {
      setFeedback({ tone: 'error', text: error instanceof Error ? `操作未完成：${error.message}` : '操作未完成，请重试。' });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleAddMistakeToTodayTodo(item: MistakeItem): Promise<void> {
    try {
      await appendQuickDailyTodo({
        title: `复盘错题：${item.topic}`,
        estimatedMinutes: 15,
        linkedTab: 'notebook'
      });
      setFeedback({
        tone: 'success',
        text: `已将「复盘错题：${item.topic}」加入今日待办，可在 Agent 工作台查看。`
      });
      callbackRef.current();
    } catch {
      setFeedback({ tone: 'error', text: '加入今日待办失败，请重试。' });
    }
  }

  function handleToggleMastered(item: MistakeItem): void {
    const next = toggleMistakeMastered(item.id, mistakes);
    const message = item.mastered
      ? `已将「${item.topic}」移回待复习。`
      : `已标记「${item.topic}」为已掌握，记得过几天再回炉抽测。`;
    void commitNext(next, message, `toggle:${item.id}`);
  }

  function handleDeleteOne(id: string): void {
    const next = deleteMistakesByIds([id], mistakes);
    void commitNext(next, '已删除这道错题，备份文件不受影响。', 'delete-one', () => {
      setPendingDeleteId(null);
      setSelectedIds((prev) => { const copy = new Set(prev); copy.delete(id); return copy; });
    });
  }

  function handleDeleteSelected(): void {
    const count = selectedIds.size;
    if (count === 0) return;
    const next = deleteMistakesByIds(selectedIds, mistakes);
    void commitNext(next, `已删除选中的 ${count} 道错题。`, 'delete-bulk', () => {
      setSelectedIds(new Set());
      setConfirmBulkDelete(false);
    });
  }

  function toggleVisibleSelection(): void {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) filteredMistakes.forEach((item) => next.delete(item.id));
      else filteredMistakes.forEach((item) => next.add(item.id));
      return next;
    });
    setConfirmBulkDelete(false);
    setPendingDeleteId(null);
  }

  async function handleImportFile(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setPendingDeleteId(null);
    setConfirmBulkDelete(false);
    if (file.size > NOTEBOOK_IMPORT_MAX_BYTES) {
      setFeedback({ tone: 'error', text: '导入失败：备份文件超过 2 MB，请拆分后再导入；原错题本未被修改。' });
      return;
    }
    setBusyAction('import');
    try {
      const text = await file.text();
      const parsed = parseMistakesImportText(text);
      const result = mergeImportedMistakes(parsed);
      setMistakes(result.next);
      const details: string[] = [];
      if (result.skipped) details.push(`${result.skipped} 道重复`);
      if (result.invalid) details.push(`${result.invalid} 条格式无效已跳过`);
      if (result.added > 0) {
        setFeedback({
          tone: result.invalid > 0 ? 'info' : 'success',
          text: `已导入 ${result.added} 道错题${details.length ? `（${details.join('，')}）` : ''}，原有错题全部保留。`
        });
        setSelectedIds(new Set());
        await notifyMistakesChanged(callbackRef.current);
      } else {
        setFeedback({
          tone: 'info',
          text: `没有新增错题${details.length ? `：${details.join('，')}` : ''}。原有错题本未被覆盖。`
        });
      }
    } catch (error) {
      const message = error instanceof NotebookImportError || error instanceof Error
        ? error.message
        : '导入失败：无法读取该文件，请确认它是 UTF-8 编码的 JSON 备份。';
      setFeedback({ tone: 'error', text: message.includes('导入失败') ? message : `导入失败：${message}` });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleExportBackup(): Promise<void> {
    try {
      const result = await downloadMistakesBackup(mistakes);
      setFeedback({
        tone: 'success',
        text: `已导出 ${mistakes.length} 道错题的 JSON 备份：${result.fileName}（${(result.bytes / 1024).toFixed(1)} KB）。`
      });
    } catch (error) {
      setFeedback({ tone: 'error', text: error instanceof Error ? `导出失败：${error.message}` : '导出失败，请检查浏览器下载权限后重试。' });
    }
  }

  async function handleGenerateGuide(): Promise<void> {
    if (generating) return;
    setGenerating(true);
    setGuideError(null);
    try {
      const chosen = selectedIds.size > 0
        ? mistakes.filter((item) => selectedIds.has(item.id))
        : filteredMistakes.length > 0 ? filteredMistakes : mistakes;
      if (chosen.length === 0) {
        throw new Error('错题本里还没有可用的错题，请先在解题对话收藏或导入错题后再生成专属学案。');
      }
      const payload = await generateStudyGuide(chosen, guideSize, modelConfig, false);
      if (!payload || !Array.isArray(payload.practiceProblems) || !Array.isArray(payload.mistakeReviews) || !Array.isArray(payload.knowledgePoints)) {
        throw new Error('返回的学案数据结构不完整，请点击重试。');
      }
      setGuideSourceNote(
        `专属生成 · 使用 ${chosen.length} 道${selectedIds.size > 0 ? '已勾选' : '当前'}错题`
      );
      const html = renderStudyGuideHtml(payload);
      setGuide(payload);
      setPreviewHtml(html);
    } catch (error) {
      setGuideError(error instanceof Error && error.message ? error.message : '学案生成失败，请点击重试。');
    } finally {
      setGenerating(false);
    }
  }

  async function handleExportGuide(): Promise<void> {
    if (!guide || !previewHtml || exporting) return;
    setExporting(true);
    setGuideError(null);
    try {
      const now = new Date();
      const p = (n: number) => String(n).padStart(2, '0');
      const baseName = `错题复盘学案_${sizeLabelOf(guide.size)}_${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}`;
      // subject 由导出收口层自动补全为 高数_ / 线代_ / 数理_，已带前缀不重复拼接。
      const result = await exportStudyGuideHtml(previewHtml, baseName, { subject: guide.subject, shareTitle: guide.title });
      setFeedback({
        tone: 'success',
        text: `已导出 ${result.fileName}（${(result.bytes / 1024).toFixed(1)} KB）。这是单文件离线学案，断网也能打开、折叠答案和打印为 PDF。`
      });
    } catch (error) {
      setFeedback({ tone: 'error', text: error instanceof Error ? `导出失败：${error.message}` : '导出失败，请稍后重试。' });
    } finally {
      setExporting(false);
    }
  }

  function resetFilters(): void {
    setSubjectFilter('all');
    setStatusFilter('all');
    setQuery('');
    setConfirmBulkDelete(false);
    setPendingDeleteId(null);
  }

  const activeBusy = busyAction !== null;
  const activeFilterCount =
    (subjectFilter !== 'all' ? 1 : 0) + (statusFilter !== 'all' ? 1 : 0);
  const nonDemoScopeCount = selectedIds.size > 0
    ? mistakes.filter((item) => selectedIds.has(item.id)).length
    : filteredMistakes.length > 0 ? filteredMistakes.length : mistakes.length;

  return (
    <div data-notebook-view="true" className="min-h-full bg-canvas text-ink">
      <div className="mx-auto w-full max-w-6xl px-4 pb-12 pt-4 sm:px-6 sm:pt-5">
        {/* 无框直接落于画布的简洁页头 + 单条发丝线分隔（消除外层套框） */}
        <header className="border-b border-border/80 pb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 space-y-1">
              <h1
                className="truncate text-xl tracking-tight text-ink sm:text-2xl"
                style={{ fontFamily: 'var(--font-display)', fontWeight: 600 }}
              >
                错题本与学案工坊
              </h1>
              <p className="tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                <span>共 {mistakes.length} 题</span>
                <span aria-hidden="true" className="opacity-45">·</span>
                <span>{pendingCount} 待复习</span>
                <span aria-hidden="true" className="opacity-45">·</span>
                <span className="text-[var(--success)]">{masteredCount} 已掌握</span>
                <span aria-hidden="true" className="opacity-45">·</span>
                <span>本地优先存储</span>
              </p>
            </div>

            <div
              className="inline-flex w-full shrink-0 gap-1 rounded-xl bg-surface/85 p-1 sm:w-auto"
              role="group"
              aria-label="错题本功能切换"
            >
              <button
                type="button"
                aria-pressed={viewMode === 'mistakes'}
                onClick={() => setViewMode('mistakes')}
                className={`inline-flex min-h-[32px] flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition-all sm:flex-none ${
                  viewMode === 'mistakes'
                    ? 'bg-canvas text-ink shadow-sm ring-1 ring-ink/[0.06]'
                    : 'text-muted hover:text-ink'
                }`}
              >
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>错题管理</span>
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'guide'}
                onClick={() => setViewMode('guide')}
                className={`inline-flex min-h-[32px] flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition-all sm:flex-none ${
                  viewMode === 'guide'
                    ? 'bg-canvas text-ink shadow-sm ring-1 ring-ink/[0.06]'
                    : 'text-muted hover:text-ink'
                }`}
              >
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                <span>学案工坊</span>
                <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent">
                  三档
                </span>
              </button>
            </div>
          </div>
        </header>

        {feedback && (
          <div role={feedback.tone === 'error' ? 'alert' : 'status'} className={`sc-popover-enter mt-4 flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs leading-6 sm:text-sm ${feedbackClass(feedback.tone)}`}>
            {feedback.tone === 'success' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : feedback.tone === 'error' ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <FileText className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
            <span className="min-w-0 flex-1 break-words">{feedback.text}</span>
            <button type="button" aria-label="关闭提示" onClick={() => setFeedback(null)} className="rounded-md p-0.5 opacity-70 transition hover:bg-ink/5 hover:opacity-100"><X className="h-4 w-4" aria-hidden="true" /></button>
          </div>
        )}

        {viewMode === 'mistakes' ? (
          <div className="mt-4">
            {/* 筛选与备份操作条：移动端默认折叠收口，让首道错题卡直接露在首屏上半部 */}
            <section aria-label="错题筛选与备份" className="space-y-2.5">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                aria-label="选择错题备份 JSON 文件"
                onChange={(event) => {
                  void handleImportFile(event);
                }}
              />
              <div className="flex items-center gap-2 md:justify-between">
                <label className="relative block min-w-0 flex-1 md:max-w-sm">
                  <span className="sr-only">搜索错题</span>
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
                  <input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setConfirmBulkDelete(false); }} placeholder="搜索题目、主题、标签…" className="min-h-[36px] w-full rounded-xl border border-border bg-surface/40 py-1.5 pl-9 pr-3 text-sm text-ink outline-none transition placeholder:text-muted/65 focus:border-accent/55 focus:bg-canvas focus:ring-2 focus:ring-accent/10" />
                </label>

                {/* 移动端折叠筛选/备份触发芯片 */}
                <button
                  type="button"
                  data-notebook-filter-toggle="true"
                  aria-expanded={mobileFiltersOpen}
                  onClick={() => setMobileFiltersOpen((prev) => !prev)}
                  className={`sc-pressable inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors md:hidden ${
                    mobileFiltersOpen || activeFilterCount > 0
                      ? 'border-accent/40 bg-accent-soft/75 text-accent'
                      : 'border-border bg-canvas text-ink hover:bg-surface/70'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>筛选</span>
                  {activeFilterCount > 0 && (
                    <span
                      data-notebook-filter-badge="true"
                      className="tabular-nums inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-accent px-1 font-mono text-[10px] font-semibold text-white"
                    >
                      {activeFilterCount}
                    </span>
                  )}
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform duration-200 ${
                      mobileFiltersOpen ? 'rotate-180' : 'rotate-0'
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {/* 桌面端平铺备份按钮（已移除与顶部 Tab 重复的“去生成学案”主按钮） */}
                <div className="hidden shrink-0 items-center gap-2 md:flex">
                  <button type="button" className={SECONDARY_BUTTON} disabled={activeBusy} onClick={() => fileInputRef.current?.click()}>
                    {busyAction === 'import' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Upload className="h-3.5 w-3.5" aria-hidden="true" />}
                    {busyAction === 'import' ? '导入中…' : '导入备份'}
                  </button>
                  <button type="button" className={SECONDARY_BUTTON} disabled={activeBusy} onClick={handleExportBackup}>
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />导出备份
                  </button>
                </div>
              </div>

              {/* 移动端可折叠筛选 + 导入导出备份面板（复用 .sc-collapse） */}
              <div
                className="sc-collapse md:hidden"
                data-open={mobileFiltersOpen ? 'true' : 'false'}
                data-notebook-mobile-filters="true"
                aria-hidden={!mobileFiltersOpen}
              >
                <div className="sc-collapse-inner">
                  <div className="space-y-3 rounded-2xl bg-surface/50 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-muted">学科</span>
                      <div className="inline-flex rounded-xl bg-canvas/80 p-0.5 ring-1 ring-ink/[0.06]" role="group" aria-label="移动端按学科筛选">
                        {([['all', '全部', subjectCounts.all], ['calculus', '高数', subjectCounts.calculus], ['linalg', '线代', subjectCounts.linalg]] as Array<[SubjectFilter, string, number]>).map(([value, label, count]) => (
                          <button key={value} type="button" aria-pressed={subjectFilter === value} onClick={() => { setSubjectFilter(value); setConfirmBulkDelete(false); setPendingDeleteId(null); }} className={`sc-pressable tabular-nums min-h-[28px] rounded-lg px-2.5 text-xs font-medium transition-all ${subjectFilter === value ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
                            {label}<span className="ml-1 opacity-65">{count}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-muted">状态</span>
                      <div className="inline-flex rounded-xl bg-canvas/80 p-0.5 ring-1 ring-ink/[0.06]" role="group" aria-label="移动端按掌握状态筛选">
                        {([['all', '全部'], ['pending', '待复习'], ['mastered', '已掌握']] as Array<[StatusFilter, string]>).map(([value, label]) => (
                          <button key={value} type="button" aria-pressed={statusFilter === value} onClick={() => { setStatusFilter(value); setConfirmBulkDelete(false); setPendingDeleteId(null); }} className={`sc-pressable min-h-[28px] rounded-lg px-2.5 text-xs font-medium transition-all ${statusFilter === value ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>{label}</button>
                        ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 pt-0.5">
                      <button type="button" className={SECONDARY_BUTTON} disabled={activeBusy} onClick={() => fileInputRef.current?.click()}>
                        {busyAction === 'import' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Upload className="h-3.5 w-3.5" aria-hidden="true" />}
                        {busyAction === 'import' ? '导入中…' : '导入备份'}
                      </button>
                      <button type="button" className={SECONDARY_BUTTON} disabled={activeBusy} onClick={handleExportBackup}>
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />导出备份
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* 桌面端平铺学科与状态筛选行 */}
              <div className="hidden flex-wrap items-center justify-between gap-2.5 md:flex">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-muted">学科</span>
                  <div className="inline-flex rounded-xl bg-surface/80 p-0.5" role="group" aria-label="按学科筛选">
                    {([['all', '全部', subjectCounts.all], ['calculus', '高数', subjectCounts.calculus], ['linalg', '线代', subjectCounts.linalg]] as Array<[SubjectFilter, string, number]>).map(([value, label, count]) => (
                      <button key={value} type="button" aria-pressed={subjectFilter === value} onClick={() => { setSubjectFilter(value); setConfirmBulkDelete(false); setPendingDeleteId(null); }} className={`sc-pressable tabular-nums min-h-[28px] rounded-lg px-2.5 text-xs font-medium transition-all ${subjectFilter === value ? 'bg-canvas text-ink shadow-sm ring-1 ring-ink/[0.06]' : 'text-muted hover:text-ink'}`}>
                        {label}<span className="ml-1 opacity-65">{count}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-muted">状态</span>
                  <div className="inline-flex rounded-xl bg-surface/80 p-0.5" role="group" aria-label="按掌握状态筛选">
                    {([['all', '全部'], ['pending', '待复习'], ['mastered', '已掌握']] as Array<[StatusFilter, string]>).map(([value, label]) => (
                      <button key={value} type="button" aria-pressed={statusFilter === value} onClick={() => { setStatusFilter(value); setConfirmBulkDelete(false); setPendingDeleteId(null); }} className={`sc-pressable min-h-[28px] rounded-lg px-2.5 text-xs font-medium transition-all ${statusFilter === value ? 'bg-canvas text-ink shadow-sm ring-1 ring-ink/[0.06]' : 'text-muted hover:text-ink'}`}>{label}</button>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* 多选操作条（改用留白与轻底分组，消除首屏连续横贯通栏细线） */}
            {filteredMistakes.length > 0 && (
              <div
                className={
                  selectedIds.size > 0
                    ? 'mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-2 rounded-xl bg-surface/55 px-3 py-2 text-xs'
                    : 'mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 py-1 text-xs'
                }
              >
                <label className="inline-flex cursor-pointer select-none items-center gap-2 font-semibold text-ink">
                  <input ref={selectAllRef} type="checkbox" className="h-4 w-4 accent-accent" checked={allVisibleSelected} onChange={toggleVisibleSelection} />
                  全选当前结果（{filteredMistakes.length}）
                </label>
                {selectedIds.size > 0 && (
                  <>
                    <span className="rounded-full bg-accent-soft px-2.5 py-0.5 font-semibold text-accent">已选 {selectedIds.size} 题</span>
                    <button
                      type="button"
                      data-notebook-selected-guide-btn="true"
                      disabled={activeBusy}
                      onClick={() => setViewMode('guide')}
                      className="sc-btn-primary inline-flex min-h-[30px] items-center justify-center gap-1 rounded-lg px-2.5 text-xs font-medium shadow-sm disabled:cursor-not-allowed"
                    >
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>用已选 {selectedIds.size} 题生成学案</span>
                    </button>
                    <button type="button" disabled={activeBusy} onClick={() => { setSelectedIds(new Set()); setConfirmBulkDelete(false); }} className="min-h-[30px] rounded-lg px-2 text-muted underline decoration-dotted underline-offset-4 transition hover:text-ink disabled:opacity-50">清空选择</button>
                    {!confirmBulkDelete ? (
                      <button type="button" disabled={activeBusy} onClick={() => { setConfirmBulkDelete(true); setPendingDeleteId(null); }} className={DANGER_SOFT_BUTTON}><Trash2 className="h-3.5 w-3.5" aria-hidden="true" />批量删除</button>
                    ) : (
                      <span className="sc-popover-enter inline-flex flex-wrap items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-rose-700 dark:text-rose-200">
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />确认删除选中的 {selectedIds.size} 题？此操作不可撤销
                        <button type="button" disabled={activeBusy} onClick={() => setConfirmBulkDelete(false)} className="sc-pressable min-h-[30px] rounded-lg border border-border bg-canvas px-2 font-medium text-muted hover:bg-surface hover:text-ink">取消</button>
                        <button type="button" disabled={activeBusy} onClick={handleDeleteSelected} className={DANGER_BUTTON}>{busyAction === 'delete-bulk' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}确认删除</button>
                      </span>
                    )}
                  </>
                )}
                {selectedIds.size === 0 && <span className="hidden text-muted sm:inline">勾选后可批量删除或生成专属学案。</span>}
              </div>
            )}

            {/* 错题列表 / 空状态 */}
            <div className="mt-3.5">
              {mistakes.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border bg-surface/55 px-5 py-10 text-center">
                  <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-accent-soft text-accent"><BookOpen className="h-7 w-7" aria-hidden="true" /></span>
                  <h2 className="mt-3.5 text-lg font-bold text-ink">错题本还是空的</h2>
                  <p className="mx-auto mt-1.5 max-w-md text-sm leading-6 text-muted">在「解题对话」里答错变式题、手动收藏题目，或在个人管家的教练工具箱导入 Markdown 错题后，它们都会出现在这里。</p>
                </div>
              ) : filteredMistakes.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border bg-surface/55 px-5 py-9 text-center">
                  <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-accent-soft text-accent"><Search className="h-6 w-6" aria-hidden="true" /></span>
                  <h2 className="mt-3 text-base font-bold text-ink">没有符合当前条件的错题</h2>
                  <p className="mt-1 text-sm text-muted">换一个关键词，或清空筛选看看全部 {mistakes.length} 道错题。</p>
                  <button type="button" className={`${SECONDARY_BUTTON} mt-3.5`} onClick={resetFilters}><RotateCcw className="h-4 w-4" aria-hidden="true" />重置筛选</button>
                </div>
              ) : (
                <div className="space-y-3.5">
                  {filteredMistakes.map((item, index) => {
                    const isSelected = selectedIds.has(item.id);
                    const mastered = Boolean(item.mastered);
                    const confirming = pendingDeleteId === item.id;
                    return (
                      <article key={item.id} data-selected={isSelected ? 'true' : 'false'} className={`sc-content-card rounded-2xl border p-4 transition-colors sm:p-5 ${isSelected ? 'ring-1 ring-accent/20' : ''}`}>
                        <div className="flex items-start gap-3">
                          <input type="checkbox" checked={isSelected} onChange={() => { setSelectedIds((prev) => { const next = new Set(prev); if (next.has(item.id)) next.delete(item.id); else next.add(item.id); return next; }); setConfirmBulkDelete(false); }} aria-label={`选择第 ${index + 1} 题：${item.topic}`} className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-accent" />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
                              <span className="rounded-md bg-accent-soft px-2 py-0.5 text-accent">{SUBJECT_LABELS[item.subject]}</span>
                              <span className="rounded-md bg-surface px-2 py-0.5 text-muted">{SOURCE_LABELS[item.source] ?? '错题收录'}</span>
                              {mastered ? (
                                <span className="inline-flex items-center gap-1 rounded-md bg-[var(--success-soft)] px-2 py-0.5 text-[var(--success)]"><CheckCircle2 className="h-3 w-3" aria-hidden="true" />已掌握</span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-2 py-0.5 text-amber-800 dark:text-amber-300"><span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />待复习</span>
                              )}
                            </div>
                            <h2 className="mt-1.5 break-words text-sm font-semibold leading-snug text-ink sm:text-[15px]">{item.topic}</h2>
                            {item.tags.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-1.5" aria-label="考点标签">
                                {item.tags.map((tag) => <span key={tag} className="rounded-md bg-surface/75 px-1.5 py-0.5 text-[11px] text-muted">#{tag}</span>)}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="mt-3.5 space-y-2.5">
                          <section className="rounded-r-xl border-l-2 border-ink/20 bg-surface/45 px-3.5 py-2.5">
                            <h3 className="mb-1 text-[11px] font-medium text-muted">原题</h3>
                            <MathMarkdown content={item.question} className="text-[15px] leading-7 text-ink" />
                          </section>
                          {item.wrongAttempt && (
                            <section className="rounded-r-xl border-l-2 border-amber-500/60 bg-amber-500/[0.07] px-3.5 py-2.5">
                              <h3 className="mb-1 flex items-center gap-1.5 text-xs font-medium text-amber-800 dark:text-amber-300"><AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />当时的错解与卡点</h3>
                              <MathMarkdown content={item.wrongAttempt} className="text-sm leading-7 text-ink/90" />
                            </section>
                          )}
                          <section className="rounded-r-xl border-l-2 border-[var(--success)]/70 bg-[var(--success-soft)]/55 px-3.5 py-2.5">
                            <h3 className="mb-1 flex items-center gap-1.5 text-xs font-medium text-[var(--success)]"><CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />正确思路与关键回代</h3>
                            <MathMarkdown content={item.correctIdea} className="text-sm leading-7 text-ink" />
                          </section>
                        </div>

                        <div className="mt-3.5 flex flex-col gap-2.5 pt-1 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
                            <span>收录于 {formatDate(item.createdAt)}</span>
                            {item.sessionTitle && <span className="max-w-full truncate">来源：{item.sessionTitle}</span>}
                            {item.relatedExamTitle && <span className="inline-flex max-w-full items-center gap-1"><FileText className="h-3 w-3 shrink-0" aria-hidden="true" /><span className="truncate">关联真题：{item.relatedExamTitle}</span></span>}
                          </div>
                          <div className="flex shrink-0 flex-wrap items-center gap-2">
                            {!confirming ? (
                              <>
                                <button type="button" data-mistake-add-todo="true" className={SOFT_BUTTON} disabled={activeBusy} onClick={() => void handleAddMistakeToTodayTodo(item)} title="加入 Agent 今日复习待办">
                                  <ListTodo className="h-3.5 w-3.5" aria-hidden="true" />
                                  加待办
                                </button>
                                <button type="button" className={mastered ? SECONDARY_BUTTON : SOFT_BUTTON} disabled={activeBusy} onClick={() => handleToggleMastered(item)}>
                                  {busyAction === `toggle:${item.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : mastered ? <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> : <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}
                                  {mastered ? '移回待复习' : '标为已掌握'}
                                </button>
                                <button type="button" className={DANGER_SOFT_BUTTON} disabled={activeBusy} onClick={() => { setPendingDeleteId(item.id); setConfirmBulkDelete(false); }}>
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />删除
                                </button>
                              </>
                            ) : (
                              <span className="sc-popover-enter inline-flex flex-wrap items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-700 dark:text-rose-200">
                                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />确认删除这道错题？
                                <button type="button" className={DANGER_BUTTON} disabled={activeBusy} onClick={() => handleDeleteOne(item.id)}>
                                  {busyAction === 'delete-one' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}确认删除
                                </button>
                                <button type="button" disabled={activeBusy} onClick={() => setPendingDeleteId(null)} className="min-h-[30px] rounded-lg px-2 font-semibold hover:bg-rose-500/15">取消</button>
                              </span>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1 pt-1 text-xs text-muted">
                    <span>当前显示 {filteredMistakes.length} / {mistakes.length} 道错题</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* 学案工坊（去外层套框，左轻配置 + 右出版物级实时预览） */
          <div className="mt-5 grid items-start gap-6 xl:grid-cols-[296px_minmax(0,1fr)]">
            <section aria-label="学案配置" className="space-y-4 xl:sticky xl:top-4">
              <div>
                <h2 className="text-sm font-semibold text-ink">选择学案档位</h2>
                <p className="mt-0.5 text-xs text-muted">题量固定为 2 / 3 / 5 题，聚焦高频起手式</p>
              </div>

              <div className="space-y-2" role="radiogroup" aria-label="学案三档">
                {SIZE_OPTIONS.map((option) => {
                  const checked = guideSize === option.value;
                  return (
                    <button key={option.value} type="button" role="radio" aria-checked={checked} onClick={() => { setGuideSize(option.value); setGuideError(null); }} className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-all ${checked ? 'border-accent/55 bg-accent-soft/65' : 'border-border/80 bg-canvas hover:border-border hover:bg-surface/45'}`}>
                      {checked ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted/45" aria-hidden="true" />}
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                          <span className={`text-xs font-semibold sm:text-[13px] ${checked ? 'text-accent' : 'text-ink'}`}>{option.name}</span>
                          <span className="tabular-nums text-[11px] text-muted">{option.desc}</span>
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-4 text-muted">{option.detail}</span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <p className="rounded-xl bg-surface/55 px-3 py-2 text-xs leading-5 text-muted">
                <span className="font-medium text-ink">生成范围：</span>
                {selectedIds.size > 0 ? `已勾选 ${nonDemoScopeCount} 道错题` : `当前筛选 ${nonDemoScopeCount} 道错题`}。
                {modelConfig.model ? `模型：${modelConfig.model}` : '请先在设置中配置模型接口。'}
              </p>

              {!modelReady && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                  <span>尚未配置模型 API Key，暂时无法生成专属学案。</span>
                  {onOpenSettings && (
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="shrink-0 rounded-lg bg-accent px-2.5 py-1 text-[11px] font-medium text-white hover:bg-accent-hover"
                    >
                      去设置
                    </button>
                  )}
                </div>
              )}

              {guideError && (
                <div role="alert" className="sc-popover-enter rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs leading-5 text-rose-700 dark:text-rose-200">
                  <p className="flex items-start gap-1.5"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span className="min-w-0 break-words">学案生成失败：{guideError}</span></p>
                  <button type="button" disabled={generating} onClick={() => { void handleGenerateGuide(); }} className="mt-2 inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border border-rose-500/30 bg-canvas px-3 font-medium text-rose-700 transition hover:bg-rose-500/15 disabled:opacity-50 dark:text-rose-200">
                    <RefreshCw className={`h-3.5 w-3.5 ${generating ? 'animate-spin' : ''}`} aria-hidden="true" />点击重试
                  </button>
                </div>
              )}

              <div className="space-y-2">
                <button type="button" className={`${PRIMARY_BUTTON} w-full`} disabled={generating || exporting || activeBusy} onClick={() => { void handleGenerateGuide(); }}>
                  {generating ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
                  {generating ? '正在整理方法、错因与变式…' : `生成「${SIZE_OPTIONS.find((o) => o.value === guideSize)?.name ?? ''}」`}
                </button>
                <button type="button" className={`${SECONDARY_BUTTON} w-full`} disabled={!guide || !previewHtml || exporting || generating} onClick={() => { void handleExportGuide(); }}>
                  {exporting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
                  {exporting ? '正在打包离线 HTML…' : '导出可打印 HTML 学案'}
                </button>
              </div>
              <p className="text-[11px] leading-4 text-muted/85">导出文件名自动带科目前缀：高数_ / 线代_ / 数理_</p>

              <div className="border-t border-border/75 pt-3">
                <button
                  type="button"
                  aria-expanded={guideTipsOpen}
                  onClick={() => setGuideTipsOpen((prev) => !prev)}
                  className="flex w-full items-center justify-between rounded-lg py-1 text-left text-xs font-medium text-muted transition-colors hover:text-ink"
                >
                  <span>使用说明与离线特性</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform duration-200 ${
                      guideTipsOpen ? 'rotate-180' : 'rotate-0'
                    }`}
                    aria-hidden="true"
                  />
                </button>
                <div
                  className="sc-collapse"
                  data-open={guideTipsOpen ? 'true' : 'false'}
                  aria-hidden={!guideTipsOpen}
                >
                  <div className="sc-collapse-inner">
                    <ol className="space-y-1.5 pb-1 pt-2 text-xs leading-5 text-muted">
                      <li className="flex gap-2"><span className="tabular-nums font-mono text-[11px] text-accent">01</span><span><b className="font-medium text-ink">方法置顶：</b>先读诊断总评、考点与公式速查，再动笔。</span></li>
                      <li className="flex gap-2"><span className="tabular-nums font-mono text-[11px] text-accent">02</span><span><b className="font-medium text-ink">先合后看：</b>答案默认收起，窄屏公式自动卡片化防裁切。</span></li>
                      <li className="flex gap-2"><span className="tabular-nums font-mono text-[11px] text-accent">03</span><span><b className="font-medium text-ink">离线可打印：</b>内联 KaTeX 样式与字体，支持 <kbd className="rounded bg-surface px-1 text-[10px]">J/K/O</kbd> 与打印恢复表格。</span></li>
                    </ol>
                  </div>
                </div>
              </div>
            </section>

            <section aria-label="学案实时预览" className="min-w-0">
              <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex min-w-0 items-baseline gap-2">
                  <h2 className="text-sm font-semibold text-ink">所见即所得预览</h2>
                  <span className="truncate text-xs text-muted">{guideSourceNote}</span>
                </div>
                {guide && (
                  <div className="tabular-nums flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
                    <span className="rounded-md bg-accent-soft px-2 py-0.5 text-accent">{STUDY_GUIDE_SUBJECT_LABELS[guide.subject]}</span>
                    <span className="rounded-md bg-surface px-2 py-0.5 text-muted">{sizeLabelOf(guide.size)}</span>
                    <span className="rounded-md bg-[var(--success-soft)] px-2 py-0.5 text-[var(--success)]">{guide.practiceProblems.length} 题 · {guide.mistakeReviews.length} 诊断</span>
                  </div>
                )}
              </div>
              {previewHtml ? (
                <iframe title="SocraticCalc 学案实时预览" srcDoc={previewHtml} className="block h-[560px] w-full rounded-2xl border border-border/85 bg-canvas shadow-sm sm:h-[680px] xl:h-[800px]" />
              ) : (
                <div className="flex h-[420px] flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-surface/30 px-5 text-center sm:h-[560px] xl:h-[680px]">
                  {generating ? <Loader2 className="h-8 w-8 animate-spin text-accent" aria-hidden="true" /> : <GraduationCap className="h-9 w-9 text-accent/70" aria-hidden="true" />}
                  <h3 className="mt-3 text-base font-semibold text-ink">{generating ? '正在生成专属学案…' : '准备好后，点击左侧「生成」'}</h3>
                  <p className="mt-1.5 max-w-sm text-sm leading-6 text-muted">生成后会在这里直接显示离线可打印的完整学案，可展开答案、跳转模块、打印或导出单文件 HTML。</p>
                </div>
              )}
              <p className="mt-2.5 text-[11px] leading-5 text-muted">
                预览与导出来自同一份离线 HTML：内含完整 KaTeX 样式、20 个嵌入字体、响应式表格与打印自动恢复，不引用外部 CDN。
              </p>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

// 同时提供默认导出，便于成员 A 在 App.tsx 用命名或默认方式挂载。
export default NotebookView;

/** 测试/成员 A 若需检查导出前的纯文本备份而不触碰 DOM，可直接用此纯函数。 */
export { serializeMistakesBackup };
