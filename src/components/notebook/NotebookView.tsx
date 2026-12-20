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
  Circle,
  Download,
  Eye,
  FileText,
  GraduationCap,
  Loader2,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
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
import {
  buildDemoStudyGuide,
  generateStudyGuide
} from '../../services/studyGuide';
import { exportStudyGuideHtml } from '../../services/exportHtml';
import { MathMarkdown } from '../common/MathMarkdown';
import {
  NOTEBOOK_IMPORT_MAX_BYTES,
  NotebookImportError,
  deleteMistakesByIds,
  downloadMistakesBackup,
  loadMockMistakeExamples,
  mergeImportedMistakes,
  notifyMistakesChanged,
  parseMistakesImportText,
  seedMockMistakesIfEmpty,
  serializeMistakesBackup,
  toggleMistakeMastered
} from './notebookStorage';
import {
  STUDY_GUIDE_SIZE_LABELS,
  STUDY_GUIDE_SUBJECT_LABELS,
  renderStudyGuideHtml
} from '../../lib/html-template/renderStudyGuide';

/** 与成员 A 的挂载契约一致（src/App.tsx 的错题本标签直接传这四项）。 */
export interface NotebookViewProps {
  modelConfig: ModelConfig;
  demoMode: boolean;
  storageRevision: number;
  onMistakesMutated: () => void;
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
  'inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50';
const SECONDARY_BUTTON =
  'inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-ink/15 bg-surface px-3.5 py-2 text-sm font-semibold text-ink transition-colors hover:border-accent/30 hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-50';
const SOFT_BUTTON =
  'inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-transparent bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent transition-colors hover:border-accent/20 hover:bg-accent hover:text-white disabled:cursor-not-allowed disabled:opacity-50';
const DANGER_SOFT_BUTTON =
  'inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-700 transition-colors hover:border-rose-500/50 hover:bg-rose-500/15 disabled:cursor-not-allowed disabled:opacity-50 dark:text-rose-300 dark:hover:bg-rose-500/20';
const DANGER_BUTTON =
  'inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50';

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

export function NotebookView({ modelConfig, demoMode, storageRevision, onMistakesMutated }: NotebookViewProps) {
  const [mistakes, setMistakes] = useState<MistakeItem[]>(() => loadMistakes());
  const [viewMode, setViewMode] = useState<ViewMode>('mistakes');
  const [subjectFilter, setSubjectFilter] = useState<SubjectFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const callbackRef = useRef(onMistakesMutated);
  const initializedRef = useRef(false);

  const [guideSize, setGuideSize] = useState<StudyGuideSize>('standard');
  const [guide, setGuide] = useState<StudyGuidePayload | null>(() => (
    demoMode ? buildDemoStudyGuide(loadMistakes(), 'standard') : null
  ));
  const [previewHtml, setPreviewHtml] = useState(() => {
    if (!demoMode) return '';
    return renderStudyGuideHtml(buildDemoStudyGuide(loadMistakes(), 'standard'));
  });
  const [generating, setGenerating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [guideError, setGuideError] = useState<string | null>(null);
  const [guideSourceNote, setGuideSourceNote] = useState(
    demoMode ? '演示模式 · 内置示例数据' : '专属生成 · 仅使用你错题本中的题目'
  );

  useEffect(() => {
    callbackRef.current = onMistakesMutated;
  }, [onMistakesMutated]);

  // storageRevision 由成员 A 递增（如解题页新收藏/导入恢复）；每次变化都从权威 localStorage 重读。
  useEffect(() => {
    const seeded = seedMockMistakesIfEmpty();
    const next = seeded.added > 0 ? seeded.next : loadMistakes();
    setMistakes(next);
    setSelectedIds(new Set());
    setPendingDeleteId(null);
    setConfirmBulkDelete(false);
    if (!initializedRef.current) {
      initializedRef.current = true;
      if (seeded.added > 0) {
        setFeedback({
          tone: 'info',
          text: `已放入 ${seeded.added} 道示例错题，方便直接体验。你在解题对话里真实收录的错题不会被示例覆盖。`
        });
      }
    }
    if (seeded.added > 0) void notifyMistakesChanged(callbackRef.current);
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

  // 演示开关切换：重新打开演示时立即回到零 Key 示例；关闭时等待用户主动生成专属学案。
  useEffect(() => {
    if (demoMode) {
      // v2-next 已内置统一的演示学案分支：直接用真实服务/错题生成，避免维护两套示例载荷。
      const payload = buildDemoStudyGuide(loadMistakes(), guideSize);
      setGuide(payload);
      setPreviewHtml(renderStudyGuideHtml(payload));
      setGuideSourceNote('演示模式 · 统一服务内置示例');
    } else {
      setGuide(null);
      setPreviewHtml('');
      setGuideSourceNote('专属生成 · 仅使用你错题本中的题目');
    }
    setGuideError(null);
  }, [demoMode]);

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

  function handleLoadMock(): void {
    setBusyAction('load-mock');
    const result = loadMockMistakeExamples();
    const message = result.added > 0
      ? `已补充 ${result.added} 道示例错题${result.skipped ? `，${result.skipped} 道已存在自动跳过` : ''}；你的真实错题保持不动。`
      : '示例错题已经在错题本里了，无需重复载入。';
    void commitNext(result.next, message, 'load-mock', () => setSelectedIds(new Set()));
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

  function handleExportBackup(): void {
    try {
      const result = downloadMistakesBackup(mistakes);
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
      let payload: StudyGuidePayload;
      // 优先使用勾选错题；未勾选时用当前筛选结果，再退回全部。
      const chosen = selectedIds.size > 0
        ? mistakes.filter((item) => selectedIds.has(item.id))
        : filteredMistakes.length > 0 ? filteredMistakes : mistakes;
      if (demoMode) {
        // 零 Key 演示：与真实模式共用统一服务，由真实 v2-next 的 demo 分支生成。
        payload = await generateStudyGuide(chosen, guideSize, modelConfig, true);
      } else {
        if (chosen.length === 0) {
          throw new Error('错题本里还没有可用的错题。请先收录至少一道错题，或打开演示模式体验示例学案。');
        }
        payload = await generateStudyGuide(chosen, guideSize, modelConfig, false);
      }
      if (!payload || !Array.isArray(payload.practiceProblems) || !Array.isArray(payload.mistakeReviews) || !Array.isArray(payload.knowledgePoints)) {
        throw new Error('返回的学案数据结构不完整，请点击重试。');
      }
      setGuideSourceNote(demoMode
        ? `演示模式 · ${STUDY_GUIDE_SUBJECT_LABELS[payload.subject]}内置示例`
        : `专属生成 · 使用 ${chosen.length} 道${selectedIds.size > 0 ? '已勾选' : '当前'}错题`);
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
  const nonDemoScopeCount = selectedIds.size > 0
    ? mistakes.filter((item) => selectedIds.has(item.id)).length
    : filteredMistakes.length > 0 ? filteredMistakes.length : mistakes.length;

  return (
    <div className="min-h-full bg-canvas text-ink">
      <div className="mx-auto w-full max-w-6xl px-3 pb-12 pt-3 sm:px-6 sm:pt-5 lg:px-8">
        {/* 书卷式抬头 */}
        <header className="relative overflow-hidden rounded-2xl border border-ink/10 bg-surface p-4 shadow-sm sm:p-6">
          <div aria-hidden="true" className="pointer-events-none absolute -right-10 -top-14 h-44 w-44 rounded-full border-[20px] border-accent-soft/70 opacity-70" />
          <div aria-hidden="true" className="pointer-events-none absolute right-20 top-8 h-24 w-24 rotate-12 rounded-2xl border border-accent/15 bg-accent-soft/40" />
          <div className="relative flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0">
              <p className="font-sans text-[11px] font-bold uppercase tracking-[0.2em] text-accent">SocraticCalc · 学习复盘</p>
              <div className="mt-2 flex items-start gap-3">
                <span className="mt-0.5 grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-accent text-white shadow-sm">
                  <BookOpen className="h-6 w-6" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h1 className="font-serif text-2xl font-bold leading-tight tracking-tight sm:text-3xl">错题本与学案工坊</h1>
                  <p className="mt-1.5 font-sans text-sm leading-6 text-muted">把每一次卡壳，折成下一次的起手式。<span className="hidden sm:inline">错题在对话中自动收录，复盘与打印都在这里完成。</span></p>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 font-sans lg:justify-end">
              <div className="rounded-xl border border-ink/10 bg-canvas/70 px-3 py-2">
                <p className="text-[11px] text-muted">全部错题</p>
                <p className="text-lg font-bold leading-tight text-ink">{mistakes.length}</p>
              </div>
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2">
                <p className="text-[11px] text-amber-800 dark:text-amber-300">待复习</p>
                <p className="text-lg font-bold leading-tight text-amber-800 dark:text-amber-300">{pendingCount}</p>
              </div>
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2">
                <p className="text-[11px] text-emerald-800 dark:text-emerald-300">已掌握</p>
                <p className="text-lg font-bold leading-tight text-emerald-800 dark:text-emerald-300">{masteredCount}</p>
              </div>
              <span className={`ml-0 w-full rounded-full border px-3 py-1.5 text-center text-xs font-semibold sm:ml-1 sm:w-auto ${demoMode ? 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'}`}>
                {demoMode ? '演示开 · 免 API Key' : '真实模式 · 使用我的错题'}
              </span>
            </div>
          </div>
        </header>

        {/* 功能切换 */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex w-full gap-1 rounded-2xl border border-ink/10 bg-surface p-1.5 shadow-sm sm:w-auto" role="group" aria-label="错题本功能切换">
            <button type="button" aria-pressed={viewMode === 'mistakes'} onClick={() => setViewMode('mistakes')} className={`inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 font-sans text-sm font-bold transition-colors sm:flex-none ${viewMode === 'mistakes' ? 'bg-accent text-white shadow-sm' : 'text-muted hover:bg-accent-soft hover:text-accent'}`}>
              <BookOpen className="h-4 w-4" aria-hidden="true" />错题管理
              <span className={`rounded-full px-2 py-0.5 text-[11px] ${viewMode === 'mistakes' ? 'bg-black/10 text-white' : 'bg-accent-soft text-accent'}`}>{mistakes.length}</span>
            </button>
            <button type="button" aria-pressed={viewMode === 'guide'} onClick={() => setViewMode('guide')} className={`inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 font-sans text-sm font-bold transition-colors sm:flex-none ${viewMode === 'guide' ? 'bg-accent text-white shadow-sm' : 'text-muted hover:bg-accent-soft hover:text-accent'}`}>
              <Printer className="h-4 w-4" aria-hidden="true" />学案工坊
              <span className={`rounded-full px-2 py-0.5 text-[11px] ${viewMode === 'guide' ? 'bg-black/10 text-white' : 'bg-accent-soft text-accent'}`}>三档</span>
            </button>
          </div>
          <p className="hidden items-center gap-1.5 font-sans text-xs text-muted sm:flex"><Circle className="h-2 w-2 fill-emerald-500 text-emerald-500" aria-hidden="true" />错题保存在本机浏览器，不会上传云端</p>
        </div>

        {feedback && (
          <div role={feedback.tone === 'error' ? 'alert' : 'status'} className={`mt-3 flex items-start gap-2.5 rounded-xl border px-3.5 py-3 font-sans text-sm leading-6 ${feedbackClass(feedback.tone)}`}>
            {feedback.tone === 'success' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : feedback.tone === 'error' ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <FileText className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
            <span className="min-w-0 flex-1 break-words">{feedback.text}</span>
            <button type="button" aria-label="关闭提示" onClick={() => setFeedback(null)} className="rounded-md p-0.5 opacity-70 transition hover:bg-ink/5 hover:opacity-100"><X className="h-4 w-4" aria-hidden="true" /></button>
          </div>
        )}

        {viewMode === 'mistakes' ? (
          <div className="mt-4">
            {/* 工具栏 */}
            <section aria-label="错题筛选与备份" className="rounded-2xl border border-ink/10 bg-surface p-3.5 shadow-sm sm:p-4">
              <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
                <label className="relative block min-w-0 flex-1 xl:max-w-sm">
                  <span className="sr-only">搜索错题</span>
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
                  <input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setConfirmBulkDelete(false); }} placeholder="搜索题目、主题、标签…" className="min-h-[42px] w-full rounded-xl border border-ink/15 bg-canvas/50 py-2 pl-9 pr-3 font-sans text-sm text-ink outline-none transition placeholder:text-muted/70 focus:border-accent focus:ring-2 focus:ring-accent/15" />
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input ref={fileInputRef} type="file" accept=".json,application/json" className="hidden" aria-label="选择错题备份 JSON 文件" onChange={(event) => { void handleImportFile(event); }} />
                  <button type="button" className={SECONDARY_BUTTON} disabled={activeBusy} onClick={() => fileInputRef.current?.click()}>
                    {busyAction === 'import' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Upload className="h-4 w-4" aria-hidden="true" />}
                    {busyAction === 'import' ? '导入中…' : '导入备份'}
                  </button>
                  <button type="button" className={SECONDARY_BUTTON} disabled={activeBusy} onClick={handleExportBackup}>
                    <Download className="h-4 w-4" aria-hidden="true" />导出备份
                  </button>
                  <button type="button" className={PRIMARY_BUTTON} disabled={activeBusy} onClick={() => setViewMode('guide')}>
                    <FileText className="h-4 w-4" aria-hidden="true" />去生成学案
                  </button>
                </div>
              </div>
              <div className="mt-3 flex flex-col gap-2.5 border-t border-dashed border-ink/10 pt-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-sans text-xs font-bold text-muted">学科</span>
                  <div className="inline-flex rounded-xl bg-canvas/70 p-1" role="group" aria-label="按学科筛选">
                    {([['all', '全部', subjectCounts.all], ['calculus', '高数', subjectCounts.calculus], ['linalg', '线代', subjectCounts.linalg]] as Array<[SubjectFilter, string, number]>).map(([value, label, count]) => (
                      <button key={value} type="button" aria-pressed={subjectFilter === value} onClick={() => { setSubjectFilter(value); setConfirmBulkDelete(false); setPendingDeleteId(null); }} className={`min-h-[34px] rounded-lg px-3 font-sans text-xs font-semibold transition-colors ${subjectFilter === value ? 'bg-accent text-white shadow-sm' : 'text-muted hover:text-ink'}`}>
                        {label}<span className="ml-1 opacity-70">{count}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-sans text-xs font-bold text-muted">状态</span>
                  <div className="inline-flex rounded-xl bg-canvas/70 p-1" role="group" aria-label="按掌握状态筛选">
                    {([['all', '全部'], ['pending', '待复习'], ['mastered', '已掌握']] as Array<[StatusFilter, string]>).map(([value, label]) => (
                      <button key={value} type="button" aria-pressed={statusFilter === value} onClick={() => { setStatusFilter(value); setConfirmBulkDelete(false); setPendingDeleteId(null); }} className={`min-h-[34px] rounded-lg px-3 font-sans text-xs font-semibold transition-colors ${statusFilter === value ? 'bg-accent text-white shadow-sm' : 'text-muted hover:text-ink'}`}>{label}</button>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* 多选操作条 */}
            {filteredMistakes.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-ink/10 bg-surface/70 px-3.5 py-2.5 font-sans text-xs">
                <label className="inline-flex cursor-pointer select-none items-center gap-2 font-semibold text-ink">
                  <input ref={selectAllRef} type="checkbox" className="h-4 w-4 accent-accent" checked={allVisibleSelected} onChange={toggleVisibleSelection} />
                  全选当前结果（{filteredMistakes.length}）
                </label>
                {selectedIds.size > 0 && (
                  <>
                    <span className="rounded-full bg-accent-soft px-2.5 py-1 font-bold text-accent">已选 {selectedIds.size} 题</span>
                    <button type="button" disabled={activeBusy} onClick={() => { setSelectedIds(new Set()); setConfirmBulkDelete(false); }} className="min-h-[32px] rounded-lg px-2 text-muted underline decoration-dotted underline-offset-4 transition hover:text-ink disabled:opacity-50">清空选择</button>
                    {!confirmBulkDelete ? (
                      <button type="button" disabled={activeBusy} onClick={() => { setConfirmBulkDelete(true); setPendingDeleteId(null); }} className={DANGER_SOFT_BUTTON}><Trash2 className="h-3.5 w-3.5" aria-hidden="true" />批量删除</button>
                    ) : (
                      <span className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-rose-700 dark:text-rose-200">
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />确认删除选中的 {selectedIds.size} 题？此操作不可撤销
                        <button type="button" disabled={activeBusy} onClick={handleDeleteSelected} className={DANGER_BUTTON}>{busyAction === 'delete-bulk' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}确认删除</button>
                        <button type="button" disabled={activeBusy} onClick={() => setConfirmBulkDelete(false)} className="min-h-[32px] rounded-lg px-2 font-semibold hover:bg-rose-500/15">取消</button>
                      </span>
                    )}
                  </>
                )}
                {selectedIds.size === 0 && <span className="text-muted">勾选后可批量删除；去「学案工坊」时优先用已勾选的错题生成专属学案。</span>}
              </div>
            )}

            {/* 错题列表 / 空状态 */}
            <div className="mt-4">
              {mistakes.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-ink/20 bg-surface px-5 py-12 text-center">
                  <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-accent-soft text-accent"><BookOpen className="h-8 w-8" aria-hidden="true" /></span>
                  <h2 className="mt-4 font-serif text-xl font-bold">错题本还是空的</h2>
                  <p className="mx-auto mt-2 max-w-md font-sans text-sm leading-6 text-muted">在「解题对话」里答错变式题会被自动收录，手动收藏的题也会出现在这里。也可以先载入示例错题，看看复盘卡片和打印学案长什么样。</p>
                  <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                    <button type="button" className={PRIMARY_BUTTON} disabled={activeBusy} onClick={handleLoadMock}><RefreshCw className={`h-4 w-4 ${busyAction === 'load-mock' ? 'animate-spin' : ''}`} aria-hidden="true" />载入示例错题</button>
                    <button type="button" className={SECONDARY_BUTTON} onClick={() => setViewMode('guide')}><FileText className="h-4 w-4" aria-hidden="true" />看看示例学案</button>
                  </div>
                </div>
              ) : filteredMistakes.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-ink/20 bg-surface px-5 py-10 text-center">
                  <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-accent-soft text-accent"><Search className="h-7 w-7" aria-hidden="true" /></span>
                  <h2 className="mt-3 font-serif text-lg font-bold">没有符合当前条件的错题</h2>
                  <p className="mt-1.5 font-sans text-sm text-muted">换一个关键词，或清空筛选看看全部 {mistakes.length} 道错题。</p>
                  <button type="button" className={`${SECONDARY_BUTTON} mt-4`} onClick={resetFilters}><RotateCcw className="h-4 w-4" aria-hidden="true" />重置筛选</button>
                </div>
              ) : (
                <div className="space-y-4">
                  {filteredMistakes.map((item, index) => {
                    const isSelected = selectedIds.has(item.id);
                    const mastered = Boolean(item.mastered);
                    const confirming = pendingDeleteId === item.id;
                    return (
                      <article key={item.id} className={`rounded-2xl border bg-surface p-4 shadow-sm transition-shadow sm:p-5 ${isSelected ? 'border-accent/40 shadow-md ring-1 ring-accent/10' : 'border-ink/10 hover:shadow-md'}`}>
                        <div className="flex items-start gap-3">
                          <input type="checkbox" checked={isSelected} onChange={() => { setSelectedIds((prev) => { const next = new Set(prev); if (next.has(item.id)) next.delete(item.id); else next.add(item.id); return next; }); setConfirmBulkDelete(false); }} aria-label={`选择第 ${index + 1} 题：${item.topic}`} className="mt-1.5 h-4 w-4 shrink-0 cursor-pointer accent-accent" />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5 font-sans text-[11px] font-semibold">
                              <span className="rounded-full bg-accent-soft px-2.5 py-1 text-accent">{SUBJECT_LABELS[item.subject]}</span>
                              <span className="rounded-full border border-ink/10 bg-canvas/60 px-2.5 py-1 text-muted">{SOURCE_LABELS[item.source] ?? '错题收录'}</span>
                              {mastered ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-800 dark:text-emerald-300"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />已掌握</span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-amber-800 dark:text-amber-300"><span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />待复习</span>
                              )}
                            </div>
                            <h2 className="mt-2 break-words font-sans text-base font-bold leading-6 text-ink sm:text-lg">{item.topic}</h2>
                            {item.tags.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-1.5" aria-label="考点标签">
                                {item.tags.map((tag) => <span key={tag} className="rounded-md border border-ink/10 bg-canvas/50 px-2 py-0.5 font-sans text-[11px] text-muted">#{tag}</span>)}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="mt-3 space-y-2.5 sm:mt-4">
                          <section className="rounded-xl border border-ink/10 bg-canvas/45 px-3.5 py-3 sm:px-4">
                            <h3 className="mb-1.5 font-sans text-[11px] font-bold tracking-[0.16em] text-muted">原题</h3>
                            <MathMarkdown content={item.question} className="text-[15px] text-ink" />
                          </section>
                          {item.wrongAttempt && (
                            <section className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-3 sm:px-4">
                              <h3 className="mb-1 flex items-center gap-1.5 font-sans text-xs font-bold text-amber-800 dark:text-amber-300"><AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />当时的错解与卡点</h3>
                              <MathMarkdown content={item.wrongAttempt} className="text-sm text-amber-900 dark:text-amber-100 sm:text-[15px]" />
                            </section>
                          )}
                          <section className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-3 sm:px-4">
                            <h3 className="mb-1 flex items-center gap-1.5 font-sans text-xs font-bold text-emerald-800 dark:text-emerald-300"><CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />正确思路与关键回代</h3>
                            <MathMarkdown content={item.correctIdea} className="text-sm text-ink sm:text-[15px]" />
                          </section>
                        </div>

                        <div className="mt-3.5 flex flex-col gap-3 border-t border-dashed border-ink/10 pt-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 font-sans text-[11px] text-muted">
                            <span>收录于 {formatDate(item.createdAt)}</span>
                            {item.sessionTitle && <span className="max-w-full truncate">来源：{item.sessionTitle}</span>}
                            {item.relatedExamTitle && <span className="inline-flex max-w-full items-center gap-1"><FileText className="h-3 w-3 shrink-0" aria-hidden="true" /><span className="truncate">关联真题：{item.relatedExamTitle}</span></span>}
                          </div>
                          <div className="flex shrink-0 flex-wrap items-center gap-2">
                            {!confirming ? (
                              <>
                                <button type="button" className={mastered ? SECONDARY_BUTTON : SOFT_BUTTON} disabled={activeBusy} onClick={() => handleToggleMastered(item)}>
                                  {busyAction === `toggle:${item.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : mastered ? <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> : <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}
                                  {mastered ? '移回待复习' : '标为已掌握'}
                                </button>
                                <button type="button" className={DANGER_SOFT_BUTTON} disabled={activeBusy} onClick={() => { setPendingDeleteId(item.id); setConfirmBulkDelete(false); }}>
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />删除
                                </button>
                              </>
                            ) : (
                              <span className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 font-sans text-xs text-rose-700 dark:text-rose-200">
                                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />确认删除这道错题？
                                <button type="button" className={DANGER_BUTTON} disabled={activeBusy} onClick={() => handleDeleteOne(item.id)}>
                                  {busyAction === 'delete-one' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}确认删除
                                </button>
                                <button type="button" disabled={activeBusy} onClick={() => setPendingDeleteId(null)} className="min-h-[32px] rounded-lg px-2 font-semibold hover:bg-rose-500/15">取消</button>
                              </span>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1 pt-1 font-sans text-xs text-muted">
                    <span>当前显示 {filteredMistakes.length} / {mistakes.length} 道错题</span>
                    <button type="button" className="inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2 font-semibold text-accent transition hover:bg-accent-soft disabled:opacity-50" disabled={activeBusy} onClick={handleLoadMock}>
                      <RefreshCw className={`h-3.5 w-3.5 ${busyAction === 'load-mock' ? 'animate-spin' : ''}`} aria-hidden="true" />补充示例错题（不覆盖真实收录）
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* 学案工坊 */
          <div className="mt-4 grid items-start gap-4 xl:grid-cols-[340px_minmax(0,1fr)]">
            <section aria-label="学案配置" className="rounded-2xl border border-ink/10 bg-surface p-4 shadow-sm sm:p-5 xl:sticky xl:top-4">
              <div className="flex items-center gap-2">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-accent-soft text-accent"><GraduationCap className="h-5 w-5" aria-hidden="true" /></span>
                <div>
                  <h2 className="font-serif text-lg font-bold leading-tight">选择学案档位</h2>
                  <p className="font-sans text-xs text-muted">题量固定为 2 / 3 / 5 题，不会无上限堆题</p>
                </div>
              </div>

              <div className="mt-4 space-y-2" role="radiogroup" aria-label="学案三档">
                {SIZE_OPTIONS.map((option) => {
                  const checked = guideSize === option.value;
                  return (
                    <button key={option.value} type="button" role="radio" aria-checked={checked} onClick={() => { setGuideSize(option.value); setGuideError(null); }} className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors ${checked ? 'border-accent/50 bg-accent-soft' : 'border-ink/10 bg-canvas/35 hover:border-accent/25 hover:bg-accent-soft/50'}`}>
                      {checked ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted/60" aria-hidden="true" />}
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-baseline justify-between gap-x-2 font-sans">
                          <span className={`text-sm font-bold ${checked ? 'text-accent' : 'text-ink'}`}>{option.name}</span>
                          <span className="text-[11px] text-muted">{option.desc}</span>
                        </span>
                        <span className="mt-0.5 block font-sans text-[11.5px] leading-5 text-muted">{option.detail}</span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-4 rounded-xl border border-accent/15 bg-accent-soft/60 px-3 py-2.5 font-sans text-xs leading-5 text-ink">
                <span className="font-bold text-accent">{demoMode ? '演示模式生成依据：' : '专属生成范围：'}</span>
                {selectedIds.size > 0 ? `已勾选的 ${nonDemoScopeCount} 道错题` : `当前筛选的 ${nonDemoScopeCount} 道错题`}（未勾选时优先使用当前筛选结果）。
                {demoMode ? '使用真实服务的 demo 分支，不调用模型。' : modelConfig.model ? `模型：${modelConfig.model}` : '由成员 A 的学案服务处理模型配置。'}
              </div>

              <div className="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2.5 font-sans text-[11.5px] leading-5 text-amber-800 dark:text-amber-200">
                {demoMode
                  ? '演示模式由统一 generateStudyGuide 的内置示例分支生成，不调用大模型、不需要 API Key；按当前错题范围自动确定学科，全部勾选/筛选同样生效。'
                  : '学案只通过网络隔离的 generateStudyGuide 服务生成；错题全文不会在本组件里直接发送。若生成失败可保留当前数据并点击重试。'}
              </div>

              {guideError && (
                <div role="alert" className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 font-sans text-xs leading-5 text-rose-700 dark:text-rose-200">
                  <p className="flex items-start gap-1.5"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span className="min-w-0 break-words">学案生成失败：{guideError}</span></p>
                  <button type="button" disabled={generating} onClick={() => { void handleGenerateGuide(); }} className="mt-2 inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-rose-500/30 bg-surface px-3 font-semibold text-rose-700 transition hover:bg-rose-500/15 disabled:opacity-50 dark:text-rose-200">
                    <RefreshCw className={`h-3.5 w-3.5 ${generating ? 'animate-spin' : ''}`} aria-hidden="true" />点击重试
                  </button>
                </div>
              )}

              <button type="button" className={`${PRIMARY_BUTTON} mt-4 w-full`} disabled={generating || exporting || activeBusy} onClick={() => { void handleGenerateGuide(); }}>
                {generating ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
                {generating ? '正在整理方法、错因与变式…' : `生成「${SIZE_OPTIONS.find((o) => o.value === guideSize)?.name ?? ''}」`}
              </button>
              <button type="button" className={`${SECONDARY_BUTTON} mt-2.5 w-full border-accent/30 bg-accent-soft/60 text-accent hover:bg-accent hover:text-white`} disabled={!guide || !previewHtml || exporting || generating} onClick={() => { void handleExportGuide(); }}>
                {exporting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
                {exporting ? '正在打包离线 HTML…' : '导出可打印 HTML 学案'}
              </button>
              <p className="mt-2 text-center font-sans text-[11px] leading-5 text-muted">导出文件名自动带科目前缀：高数_ / 线代_ / 数理_</p>

              <ol className="mt-4 space-y-2 border-t border-dashed border-ink/10 pt-3.5 font-sans text-xs leading-5 text-muted">
                <li className="flex gap-2"><span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-accent-soft text-[11px] font-bold text-accent">1</span><span><b className="font-semibold text-ink">方法置顶：</b>先读诊断总评、考点与公式速查，再动笔。</span></li>
                <li className="flex gap-2"><span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-accent-soft text-[11px] font-bold text-accent">2</span><span><b className="font-semibold text-ink">先合后看：</b>默认收起的答案区含米黄「起手式」和浅灰详解。</span></li>
                <li className="flex gap-2"><span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-accent-soft text-[11px] font-bold text-accent">3</span><span><b className="font-semibold text-ink">离线可打印：</b>内联 KaTeX 样式与字体，支持全展/全收、<kbd className="rounded border border-ink/15 bg-canvas px-1 text-[10px]">J/K/O</kbd> 快捷键与打印防截断。</span></li>
              </ol>
            </section>

            <section aria-label="学案实时预览" className="min-w-0 rounded-2xl border border-ink/10 bg-surface p-3 shadow-sm sm:p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-0.5">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent"><Eye className="h-4 w-4" aria-hidden="true" /></span>
                  <div className="min-w-0">
                    <h2 className="font-serif text-base font-bold leading-tight">所见即所得预览</h2>
                    <p className="truncate font-sans text-[11px] text-muted">{guideSourceNote}</p>
                  </div>
                </div>
                {guide && (
                  <div className="flex flex-wrap gap-1.5 font-sans text-[11px] font-semibold">
                    <span className="rounded-full bg-accent-soft px-2.5 py-1 text-accent">{STUDY_GUIDE_SUBJECT_LABELS[guide.subject]}</span>
                    <span className="rounded-full border border-ink/10 bg-canvas/60 px-2.5 py-1 text-muted">{sizeLabelOf(guide.size)}</span>
                    <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-800 dark:text-emerald-300">{guide.practiceProblems.length} 题 · {guide.mistakeReviews.length} 诊断</span>
                  </div>
                )}
              </div>
              {previewHtml ? (
                <iframe title="SocraticCalc 学案实时预览" srcDoc={previewHtml} className="block h-[540px] w-full rounded-xl border border-ink/10 bg-surface sm:h-[660px] xl:h-[780px]" />
              ) : (
                <div className="flex h-[420px] flex-col items-center justify-center rounded-xl border border-dashed border-ink/15 bg-canvas/40 px-5 text-center sm:h-[560px] xl:h-[680px]">
                  {generating ? <Loader2 className="h-9 w-9 animate-spin text-accent" aria-hidden="true" /> : <GraduationCap className="h-10 w-10 text-accent/70" aria-hidden="true" />}
                  <h3 className="mt-3 font-serif text-lg font-bold">{generating ? '正在生成专属学案…' : '准备好后，点击左侧「生成」'}</h3>
                  <p className="mt-1.5 max-w-sm font-sans text-sm leading-6 text-muted">生成后会在这里直接显示离线可打印的完整学案，可展开答案、跳转模块、打印或导出单文件 HTML。</p>
                </div>
              )}
              <p className="mt-3 flex items-start gap-1.5 px-0.5 font-sans text-[11px] leading-5 text-muted">
                <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                预览与导出来自同一份 HTML：内含完整 KaTeX 样式、20 个嵌入字体、折叠脚本与打印自动展开，不引用任何 CDN 或外部链接，断网仍可阅读。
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
