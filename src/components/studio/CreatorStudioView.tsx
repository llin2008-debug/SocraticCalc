import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CopyPlus,
  Download,
  FileCode2,
  FlaskConical,
  FolderPlus,
  Palette,
  Pencil,
  Play,
  Puzzle,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X
} from 'lucide-react';
import {
  deleteDeclarativePlugin,
  duplicatePluginAsCustom,
  exportDeclarativePluginJson,
  importDeclarativePluginJson,
  PLUGIN_EXAMPLE_JSONS,
  resolveBundleWidgetStatuses,
  saveDeclarativePlugin,
  toggleDeclarativePlugin
} from '../../lib/plugins/pluginRepo';
import { listMemories } from '../../lib/db/memoryRepo';
import { loadExamDocumentsAsync } from '../../lib/rag/examStorage';
import { getQuotaLimits } from '../../lib/search/searchConfigStorage';
import { UNCLASSIFIED_SUBJECT_ID } from '../../lib/subjects/subjectStorage';
import { focusElementIfDesktop } from '../../lib/ui/mobileFocusGuard';
import type { LearnerMemoryItem } from '../../types/memory';
import type {
  DeclarativePlugin,
  DeclarativePluginType,
  GemPlugin,
  WidgetPlugin
} from '../../types/plugin';
import type { ExamDocument, SubjectType } from '../../types/rag';
import type { QuotaTier } from '../../types/search';
import { SandboxedWidgetHost } from '../widgets/SandboxedWidgetHost';

export type StudioSubTab = 'create' | 'lab' | 'manage';

export interface CreatorStudioViewProps {
  plugins: DeclarativePlugin[];
  widgets: WidgetPlugin[];
  activeGemId: string;
  activeThemeId?: string;
  quotaTier?: QuotaTier;
  storageRevision?: number;
  initialSubTab?: StudioSubTab;
  initialWidgetId?: string | null;
  onSelectGem?: (gemId: string) => void;
  onSelectTheme?: (themeId: string) => void;
  onPluginsChanged: (nextPlugins: DeclarativePlugin[]) => void;
  onStartCreatorChat: (
    starterPrompt: string,
    title: string,
    subject?: SubjectType,
    subjectId?: string,
    options?: { autoSend?: boolean }
  ) => void;
  onOpenNewSubject: () => void;
}

const STUDIO_TABS: ReadonlyArray<{
  id: StudioSubTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'create', label: 'AI 创造模式', icon: Wand2 },
  { id: 'lab', label: '交互实验台', icon: FlaskConical },
  { id: 'manage', label: '插件与 Skill 管理', icon: Puzzle }
];

const TYPE_TABS: ReadonlyArray<{
  id: 'all' | DeclarativePluginType;
  label: string;
}> = [
  { id: 'all', label: '全部' },
  { id: 'skill', label: 'Skill' },
  { id: 'gem', label: 'Gem 导师' },
  { id: 'theme', label: '主题' },
  { id: 'symbol-pack', label: '符号包' },
  { id: 'widget', label: '沙箱组件' },
  { id: 'bundle', label: '组合包' }
];

const BUILDER_TEMPLATES: ReadonlyArray<{
  id: string;
  badge: string;
  title: string;
  desc: string;
  prompt: string;
  subject?: SubjectType;
  subjectId?: string;
}> = [
  {
    id: 'build-skill',
    badge: 'Skill 技能',
    title: '定制专属学习 Skill',
    desc: '自然语言描述触发词与教学清单，生成可与多 Skill 并存的 type: "skill" 插件。',
    subjectId: UNCLASSIFIED_SUBJECT_ID,
    prompt:
      '【创造模式】请帮我创建一个自定义 Skill 插件：当我在对话中提到「概率论 / 分布 / 期望」时，先引导我识别随机变量类型与参数，再检查归一化与定义域边界（严守防剧透），并提交预览安装卡。'
  },
  {
    id: 'build-canvas',
    badge: '分屏 Canvas',
    title: '创作交互数学 Canvas',
    desc: '生成带滑块与主题自适应的 Canvas 2D / SVG 可视化演示（源码存本地 IndexedDB）。',
    subject: 'linalg',
    subjectId: 'linalg',
    prompt:
      '【创造模式】请调用数学几何可视化 Skill 生成一个交互式分屏 Canvas，帮助我直观对比「正交变换法 vs 配方法」对二次型椭圆的几何变形。'
  },
  {
    id: 'build-symbol-pack',
    badge: '符号包',
    title: '制作学科符号快捷包',
    desc: '把高频公式模板打包成纯 JSON 符号包，自动同步至 MathLive 公式编辑浮层。',
    subjectId: UNCLASSIFIED_SUBJECT_ID,
    prompt:
      '【创造模式】请帮我制作一个「概率论与数理统计」纯 JSON 符号包插件，包含期望 E[]、方差 D[]、协方差 Cov()、正态分布 N(μ,σ²)，并生成确认安装预览卡。'
  },
  {
    id: 'build-bundle',
    badge: '组合包',
    title: '打包课程冲刺组合包',
    desc: '一次打包导师 Gem + 护眼主题 + 符号包 + 快捷指令（不自动劫持当前主题）。',
    subject: 'linalg',
    subjectId: 'linalg',
    prompt:
      '【创造模式】请帮我设计一个「期末线代冲刺组合包」bundle 插件（含严谨导师 Gem、护眼主题、矩阵常用符号与 2 条快捷指令），并生成确认安装预览卡。'
  }
];

function getTypeBadge(type: DeclarativePluginType): string {
  if (type === 'gem') return 'Gem';
  if (type === 'theme') return 'Theme';
  if (type === 'widget') return 'Widget';
  if (type === 'bundle') return 'Bundle';
  if (type === 'skill') return 'Skill';
  return 'Symbol';
}

export const CreatorStudioView: React.FC<CreatorStudioViewProps> = ({
  plugins,
  widgets,
  activeGemId,
  activeThemeId,
  quotaTier = 'standard',
  storageRevision = 0,
  initialSubTab = 'create',
  initialWidgetId,
  onSelectGem,
  onSelectTheme,
  onPluginsChanged,
  onStartCreatorChat,
  onOpenNewSubject
}) => {
  const [subTab, setSubTab] = useState<StudioSubTab>(initialSubTab);
  const [freeCreateOpen, setFreeCreateOpen] = useState(false);
  const [freeCreateText, setFreeCreateText] = useState('');
  const [freeCreateError, setFreeCreateError] = useState<string | null>(null);
  const [selectedWidgetId, setSelectedWidgetId] = useState<string>(
    () => initialWidgetId || widgets[0]?.id || ''
  );
  const [labNotice, setLabNotice] = useState<string | null>(null);

  const [filterType, setFilterType] = useState<'all' | DeclarativePluginType>('all');
  const [ragDocs, setRagDocs] = useState<ExamDocument[]>([]);
  const [weakMemories, setWeakMemories] = useState<LearnerMemoryItem[]>([]);
  const [importText, setImportText] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [notice, setNotice] = useState<{
    tone: 'emerald' | 'rose' | 'amber';
    text: string;
  } | null>(null);

  const [editingGem, setEditingGem] = useState<{
    mode: 'create' | 'clone' | 'edit';
    source?: GemPlugin;
    name: string;
    description: string;
    suggestedSubject: 'all' | SubjectType;
    strategyPrompt: string;
    boundRagDocIds: string[];
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const freeCreateTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!freeCreateOpen) return;
    focusElementIfDesktop(freeCreateTextareaRef.current, { preventScroll: true });
  }, [freeCreateOpen]);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    if (initialWidgetId && widgets.some((w) => w.id === initialWidgetId)) {
      setSelectedWidgetId(initialWidgetId);
    } else if (!widgets.some((w) => w.id === selectedWidgetId)) {
      setSelectedWidgetId(widgets[0]?.id || '');
    }
  }, [initialWidgetId, selectedWidgetId, widgets]);

  useEffect(() => {
    void loadExamDocumentsAsync().then((docs) => {
      setRagDocs(docs);
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    void listMemories({ onlyEnabled: true, kind: 'weakness' }).then((items) => {
      if (!cancelled) {
        setWeakMemories(items.slice(0, 3));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [storageRevision]);

  const handleInsertLatexInLab = useCallback(async (latex: string) => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(latex);
        setLabNotice('已复制导出的 LaTeX/描述文本到剪贴板，可粘贴至对话。');
        return;
      }
    } catch {
      // 回退提示
    }
    setLabNotice(`实验台已生成内容（请手动复制）：${latex.slice(0, 120)}`);
  }, []);

  const quotaLimits = getQuotaLimits(quotaTier);
  const maxPluginJsonBytes = quotaLimits.maxPluginJsonBytes;
  const maxWidgetJsonBytes = quotaLimits.maxWidgetJsonBytes;
  const maxPluginJsonKb = Math.round(maxPluginJsonBytes / 1024);
  const maxWidgetJsonKb = Math.round(maxWidgetJsonBytes / 1024);
  const maxAiWidgetJsonKb = Math.round(quotaLimits.maxAiWidgetJsonBytes / 1024);

  const filteredPlugins =
    filterType === 'all'
      ? plugins
      : plugins.filter((p) => p.type === filterType);

  const activeWidget =
    widgets.find((w) => w.id === selectedWidgetId) ?? widgets[0] ?? null;

  const handleToggle = async (plugin: DeclarativePlugin) => {
    try {
      const next = await toggleDeclarativePlugin(plugin.id, !plugin.enabled);
      onPluginsChanged(next);
    } catch (err) {
      setNotice({
        tone: 'rose',
        text: err instanceof Error ? err.message : '切换插件状态失败。'
      });
    }
  };

  const handleDelete = async (plugin: DeclarativePlugin) => {
    if (plugin.builtin) return;
    try {
      const next = await deleteDeclarativePlugin(plugin.id);
      onPluginsChanged(next);
      setNotice({
        tone: 'amber',
        text: `已删除自定义插件「${plugin.name}」。`
      });
    } catch (err) {
      setNotice({
        tone: 'rose',
        text: err instanceof Error ? err.message : '删除自定义插件失败。'
      });
    }
  };

  const customGems = plugins.filter(
    (p): p is GemPlugin => p.type === 'gem' && !p.builtin
  );

  const handleOpenCreateGem = (prefill?: {
    name?: string;
    description?: string;
    strategyPrompt?: string;
    suggestedSubject?: 'all' | SubjectType;
  }) => {
    setEditingGem({
      mode: 'create',
      name: prefill?.name ?? '',
      description: prefill?.description ?? '',
      suggestedSubject: prefill?.suggestedSubject ?? 'all',
      strategyPrompt:
        prefill?.strategyPrompt ??
        '仅针对具体题目分步引导，先帮我识别题型特征与起手式，严禁直接给出最终答案。',
      boundRagDocIds: []
    });
  };

  const handleOpenCloneGem = (gem: GemPlugin) => {
    setEditingGem({
      mode: 'clone',
      source: gem,
      name: `${gem.name}（改写版）`,
      description: gem.description ?? '',
      suggestedSubject: gem.config.suggestedSubject ?? 'all',
      strategyPrompt: gem.config.strategyPrompt,
      boundRagDocIds: [...(gem.config.boundRagDocIds ?? [])]
    });
  };

  const handleOpenEditGem = (gem: GemPlugin) => {
    setEditingGem({
      mode: 'edit',
      source: gem,
      name: gem.name,
      description: gem.description ?? '',
      suggestedSubject: gem.config.suggestedSubject ?? 'all',
      strategyPrompt: gem.config.strategyPrompt,
      boundRagDocIds: [...(gem.config.boundRagDocIds ?? [])]
    });
  };

  const handleSaveGemEditor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingGem) return;
    if (!editingGem.name.trim() || !editingGem.strategyPrompt.trim()) {
      setNotice({ tone: 'rose', text: 'Gem 名称与教学策略不能为空。' });
      return;
    }

    try {
      let saved: DeclarativePlugin;
      if (editingGem.mode === 'create') {
        const suffix = Math.random().toString(36).slice(2, 6);
        saved = await saveDeclarativePlugin({
          id: `custom-gem-${Date.now().toString(36)}-${suffix}`,
          type: 'gem',
          name: editingGem.name.trim(),
          description: editingGem.description.trim() || undefined,
          version: '1.0.0',
          enabled: true,
          updatedAt: new Date().toISOString(),
          config: {
            badge: '自定',
            suggestedSubject: editingGem.suggestedSubject,
            strategyPrompt: editingGem.strategyPrompt.trim(),
            boundRagDocIds:
              editingGem.boundRagDocIds.length > 0
                ? editingGem.boundRagDocIds
                : undefined
          }
        });
      } else if (editingGem.mode === 'clone' && editingGem.source) {
        saved = await duplicatePluginAsCustom(editingGem.source, {
          name: editingGem.name.trim(),
          description: editingGem.description.trim(),
          strategyPrompt: editingGem.strategyPrompt.trim(),
          boundRagDocIds: editingGem.boundRagDocIds
        });
      } else if (editingGem.source) {
        saved = await saveDeclarativePlugin({
          ...editingGem.source,
          name: editingGem.name.trim(),
          description: editingGem.description.trim() || undefined,
          config: {
            ...editingGem.source.config,
            suggestedSubject: editingGem.suggestedSubject,
            strategyPrompt: editingGem.strategyPrompt.trim(),
            boundRagDocIds:
              editingGem.boundRagDocIds.length > 0
                ? editingGem.boundRagDocIds
                : undefined
          }
        });
      } else {
        return;
      }

      const nextList = plugins.some((p) => p.id === saved.id)
        ? plugins.map((p) => (p.id === saved.id ? saved : p))
        : [...plugins, saved];

      onPluginsChanged(nextList);
      onSelectGem?.(saved.id);
      setEditingGem(null);
      setNotice({
        tone: 'emerald',
        text: `已保存并启用 Gem 导师「${saved.name}」，已同步至对话顶栏与今日主页。`
      });
    } catch (err) {
      setNotice({
        tone: 'rose',
        text: err instanceof Error ? err.message : '保存 Gem 失败。'
      });
    }
  };

  const handleImportText = async () => {
    if (!importText.trim()) {
      setNotice({ tone: 'rose', text: '请先粘贴纯 JSON 插件配置。' });
      return;
    }
    const res = await importDeclarativePluginJson(importText, {
      maxBytes: maxPluginJsonBytes,
      maxWidgetBytes: maxWidgetJsonBytes,
      source: 'manual'
    });
    if (!res.ok) {
      setNotice({ tone: 'rose', text: res.error });
      return;
    }
    const nextList = plugins.some((p) => p.id === res.plugin.id)
      ? plugins.map((p) => (p.id === res.plugin.id ? res.plugin : p))
      : [...plugins, res.plugin];
    onPluginsChanged(nextList);
    setImportText('');
    setImportOpen(false);
    setNotice({
      tone: 'emerald',
      text:
        res.plugin.type === 'bundle' && res.plugin.config.theme
          ? `已导入组合包「${res.plugin.name}」（内含主题未自动切换，可在列表中点击「应用此主题」）。`
          : `已通过安全校验并导入「${res.plugin.name}」（${getTypeBadge(res.plugin.type)}）。`
    });
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      setImportText(text);
      setImportOpen(true);
      const res = await importDeclarativePluginJson(text, {
        maxBytes: maxPluginJsonBytes,
        maxWidgetBytes: maxWidgetJsonBytes,
        source: 'manual'
      });
      if (!res.ok) {
        setNotice({ tone: 'rose', text: res.error });
        return;
      }
      const nextList = plugins.some((p) => p.id === res.plugin.id)
        ? plugins.map((p) => (p.id === res.plugin.id ? res.plugin : p))
        : [...plugins, res.plugin];
      onPluginsChanged(nextList);
      setImportText('');
      setImportOpen(false);
      setNotice({
        tone: 'emerald',
        text: `已导入插件「${res.plugin.name}」。`
      });
    } catch {
      setNotice({ tone: 'rose', text: '读取插件 JSON 文件失败。' });
    }
  };

  return (
    <div
      data-creator-studio-view="true"
      className="min-h-full bg-canvas text-ink"
    >
      <div className="mx-auto w-full max-w-6xl px-4 pb-12 pt-4 sm:px-6 sm:pt-5">
        {/* 无框直接落于画布的简洁页头 + 单条底线（对齐错题本视觉基准） */}
        <header className="border-b border-border/80 pb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 space-y-1">
              <h1
                className="truncate text-xl tracking-tight text-ink sm:text-2xl"
                style={{ fontFamily: 'var(--font-display)', fontWeight: 600 }}
              >
                创造工坊
              </h1>
              <p className="tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                <span>{quotaLimits.label}</span>
                <span className="hidden sm:inline-flex sm:items-center sm:gap-2">
                  <span aria-hidden="true" className="opacity-45">·</span>
                  <span>插件 ≤ {maxPluginJsonKb} KB</span>
                  <span aria-hidden="true" className="opacity-45">·</span>
                  <span>组件 ≤ {maxWidgetJsonKb} KB</span>
                  <span aria-hidden="true" className="opacity-45">·</span>
                  <span>AI 生成/Canvas ≤ {maxAiWidgetJsonKb} KB</span>
                </span>
              </p>
            </div>

            <div
              role="tablist"
              aria-label="创造工坊分区"
              className="inline-flex w-full shrink-0 gap-1 rounded-xl bg-surface/85 p-1 sm:w-auto"
            >
              {STUDIO_TABS.map((tab) => {
                const Icon = tab.icon;
                const active = subTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    data-studio-tab={tab.id}
                    aria-selected={active}
                    onClick={() => setSubTab(tab.id)}
                    className={`sc-pressable inline-flex min-h-[32px] flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition-all sm:flex-none ${
                      active
                        ? 'bg-canvas text-ink shadow-sm ring-1 ring-ink/[0.06]'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </header>

        <div className="mt-5">
      {/* 分区 1：AI 创造模式 + 薄弱记忆快捷芯片 + 助教 Gem 定制（无外层套娃大框） */}
      {subTab === 'create' && (
        <section className="space-y-6">
          {/* 薄弱记忆一键定制草稿芯片（直接平铺于画布） */}
          <div
            data-studio-weakness-chips="true"
            className="space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-ink">
                  薄弱记忆一键定制
                </h2>
                <p className="mt-0.5 text-xs text-muted">
                  基于长期记忆自动提取近期薄弱点，一键预填画布或专项助教草稿
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenNewSubject}
                className="sc-pressable inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border border-border bg-canvas px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent/35 hover:bg-surface/70"
              >
                <FolderPlus className="h-3.5 w-3.5 text-accent" />
                <span>新增学习方向</span>
              </button>
            </div>
            {weakMemories.length === 0 ? (
              <p className="text-xs text-muted">
                暂未记录薄弱记忆。在对话中沉淀错题或前往「长期记忆」添加薄弱点后，这里会自动浮现快捷定制芯片。
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {weakMemories.map((mem) => {
                  const tagLabel = mem.tags?.[0] || mem.topic;
                  return (
                    <div
                      key={mem.id}
                      className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-border/80 bg-surface/50 p-1"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setFreeCreateOpen(true);
                          setFreeCreateError(null);
                          setFreeCreateText(
                            `【创造模式】请针对我的薄弱点「${tagLabel}」（${mem.insight}）设计一个可交互的数学 Canvas 演示，直观讲清易错点与几何直观。`
                          );
                        }}
                        className="rounded-lg bg-canvas px-2.5 py-1 text-xs font-medium text-accent shadow-xs ring-1 ring-ink/[0.04] transition-colors hover:bg-accent-soft"
                      >
                        针对「{tagLabel}」定制交互画布
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleOpenCreateGem({
                            name: `${tagLabel}专项助教`,
                            description: `针对薄弱点「${mem.topic}」的分步纠偏教练`,
                            suggestedSubject: mem.subject ?? 'all',
                            strategyPrompt: `重点关注学生在「${tagLabel}」上的易错点：${mem.insight}。每轮先提醒核查前提与边界，再一步步追问关键变形，严守防剧透铁律。`
                          })
                        }
                        className="rounded-lg px-2.5 py-1 text-xs font-medium text-muted transition-colors hover:bg-canvas hover:text-ink"
                      >
                        定制专项助教
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {notice && (
            <div
              role="status"
              className={`sc-popover-enter flex items-start justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                notice.tone === 'emerald'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                  : notice.tone === 'rose'
                    ? 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200'
              }`}
            >
              <div className="flex items-start gap-1.5">
                {notice.tone === 'emerald' ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                ) : (
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                )}
                <span>{notice.text}</span>
              </div>
              <button
                type="button"
                aria-label="关闭提示"
                onClick={() => setNotice(null)}
                className="shrink-0 opacity-70 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* 助教 Gem 定制区（发丝线分区，去掉外层白盒套框） */}
          <div
            data-studio-gem-customizer="true"
            className="border-t border-border/70 pt-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-ink">助教 Gem 定制</h2>
                <p className="mt-0.5 text-xs text-muted">
                  新建、编辑或删除自定义助教策略，保存后实时同步至对话顶栏与今日主页
                </p>
              </div>
              <button
                type="button"
                data-studio-new-gem-btn="true"
                onClick={() => handleOpenCreateGem()}
                className="sc-btn-primary inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium shadow-sm sm:text-[13px]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>新建自定义 Gem</span>
              </button>
            </div>

            {editingGem && (
              <form
                onSubmit={(e) => void handleSaveGemEditor(e)}
                className="mt-3 space-y-2.5 rounded-2xl border border-accent/35 bg-surface/65 p-3.5"
              >
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-ink sm:text-sm">
                    {editingGem.mode === 'create'
                      ? '新建自定义助教 Gem'
                      : editingGem.mode === 'clone'
                        ? `复制并改写「${editingGem.source?.name ?? ''}」`
                        : `编辑自定义 Gem「${editingGem.source?.name ?? ''}」`}
                  </h4>
                  <button
                    type="button"
                    onClick={() => setEditingGem(null)}
                    className="text-xs text-muted hover:text-ink"
                  >
                    取消
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input
                    type="text"
                    value={editingGem.name}
                    onChange={(e) =>
                      setEditingGem({ ...editingGem, name: e.target.value })
                    }
                    maxLength={40}
                    placeholder="Gem 名称（如：概率论挑刺教练）"
                    className="w-full rounded-xl border border-ink/15 bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none sm:col-span-2"
                  />
                  <select
                    value={editingGem.suggestedSubject}
                    onChange={(e) =>
                      setEditingGem({
                        ...editingGem,
                        suggestedSubject: e.target.value as 'all' | SubjectType
                      })
                    }
                    className="w-full rounded-xl border border-ink/15 bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                  >
                    <option value="all">通用学科</option>
                    <option value="calculus">高等数学</option>
                    <option value="linalg">线性代数</option>
                  </select>
                </div>
                <input
                  type="text"
                  value={editingGem.description}
                  onChange={(e) =>
                    setEditingGem({ ...editingGem, description: e.target.value })
                  }
                  maxLength={140}
                  placeholder="简短简介（选填，将展示在主页与下拉列表中）"
                  className="w-full rounded-xl border border-ink/15 bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                />
                <textarea
                  rows={3}
                  value={editingGem.strategyPrompt}
                  onChange={(e) =>
                    setEditingGem({ ...editingGem, strategyPrompt: e.target.value })
                  }
                  maxLength={1200}
                  placeholder="填写教学风格与引导规则提示词（不会突破 AC-2 防剧透铁律）"
                  className="w-full rounded-xl border border-ink/15 bg-canvas p-2.5 text-xs leading-relaxed text-ink focus:border-accent focus:outline-none"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingGem(null)}
                    className="rounded-xl border border-ink/15 bg-canvas px-3 py-1.5 text-xs font-medium text-muted hover:text-ink"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    data-studio-save-gem-btn="true"
                    className="rounded-xl bg-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
                  >
                    保存并启用
                  </button>
                </div>
              </form>
            )}

            <div className="mt-3 space-y-2">
              {customGems.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border bg-surface/40 px-3 py-3 text-center text-[11px] text-muted">
                  暂无自定义 Gem，点击右上角「新建自定义 Gem」或上方薄弱记忆芯片即可快速创建。
                </p>
              ) : (
                customGems.map((gem) => (
                  <div
                    key={gem.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface/55 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-xs font-bold text-ink">
                          {gem.name}
                        </span>
                        <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[9px] font-semibold text-accent">
                          自定
                        </span>
                        {gem.id === activeGemId && (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-700 dark:text-emerald-300">
                            当前启用
                          </span>
                        )}
                      </div>
                      {gem.description && (
                        <p className="mt-0.5 truncate text-[11px] text-muted">
                          {gem.description}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onSelectGem?.(gem.id)}
                        className="rounded-lg border border-ink/15 bg-canvas px-2 py-1 text-[11px] font-medium text-ink hover:border-accent/40 hover:text-accent"
                      >
                        设为当前
                      </button>
                      <button
                        type="button"
                        aria-label={`编辑自定义 Gem ${gem.name}`}
                        onClick={() => handleOpenEditGem(gem)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-canvas hover:text-ink"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`删除自定义 Gem ${gem.name}`}
                        onClick={() => void handleDelete(gem)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-rose-500/15 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="border-t border-border/70 pt-5">
            <h2 className="text-sm font-semibold text-ink">
              自然语言创造插件、Skill 与交互 Canvas
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              点击下方任意模板即可开启带专属 Builder 提示词的创造会话；所有第三方脚本均强制运行在无同源沙箱中，插件安装前须经你确认。
            </p>
            <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {BUILDER_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  data-studio-template={tpl.id}
                  onClick={() =>
                    onStartCreatorChat(
                      tpl.prompt,
                      tpl.title,
                      tpl.subject,
                      tpl.subjectId
                    )
                  }
                  className="group flex flex-col justify-between rounded-2xl border border-border/80 bg-canvas p-4 text-left transition-all hover:border-accent/45 hover:bg-surface/40"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-md bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent">
                        {tpl.badge}
                      </span>
                      <span className="text-xs font-medium text-accent transition-transform group-hover:translate-x-0.5">
                        开启创造 →
                      </span>
                    </div>
                    <h4 className="mt-2.5 text-sm font-semibold text-ink">
                      {tpl.title}
                    </h4>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      {tpl.desc}
                    </p>
                  </div>
                </button>
              ))}
              <button
                type="button"
                data-studio-template="free-create"
                data-studio-free-create="true"
                onClick={() => {
                  setFreeCreateOpen(true);
                  setFreeCreateError(null);
                }}
                className="group flex flex-col justify-between rounded-2xl border border-dashed border-accent/40 bg-accent-soft/15 p-4 text-left transition-all hover:border-accent hover:bg-accent-soft/30 sm:col-span-2"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-md bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent">
                      自定义
                    </span>
                    <span className="text-xs font-medium text-accent transition-transform group-hover:translate-x-0.5">
                      展开输入 →
                    </span>
                  </div>
                  <h4 className="mt-2 text-sm font-semibold text-ink">
                    + 自由创造
                  </h4>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    自由输入你想定制的工具、符号包、Gem 导师、Skill 或交互 Canvas 需求，自动创建未分类对话并由 Agent 路由执行。
                  </p>
                </div>
              </button>
            </div>

            {freeCreateOpen && (
              <form
                data-studio-free-create-form="true"
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = freeCreateText.trim();
                  if (!trimmed) {
                    setFreeCreateError('请先输入你想创造的工具、符号包或交互演示需求。');
                    return;
                  }
                  const shortTitle =
                    Array.from(trimmed.replace(/\s+/g, ' ')).slice(0, 12).join('') ||
                    '自由创造';
                  setFreeCreateError(null);
                  setFreeCreateOpen(false);
                  setFreeCreateText('');
                  onStartCreatorChat(
                    trimmed,
                    shortTitle,
                    undefined,
                    UNCLASSIFIED_SUBJECT_ID,
                    { autoSend: true }
                  );
                }}
                className="mt-3 space-y-2.5 rounded-2xl border border-accent/35 bg-surface/65 p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-ink">
                    描述你想自由创造的内容
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setFreeCreateOpen(false);
                      setFreeCreateError(null);
                    }}
                    className="text-xs text-muted hover:text-ink"
                  >
                    取消
                  </button>
                </div>
                <textarea
                  ref={freeCreateTextareaRef}
                  rows={3}
                  data-studio-free-create-input="true"
                  value={freeCreateText}
                  onChange={(e) => {
                    setFreeCreateText(e.target.value);
                    if (freeCreateError) setFreeCreateError(null);
                  }}
                  placeholder="例如：帮我做一个线性代数的矩阵秩与行变换检查 Skill；或生成一个牛顿切线法交互 Canvas…"
                  className="w-full rounded-xl border border-ink/15 bg-canvas p-2.5 text-xs leading-relaxed text-ink placeholder:text-muted/70 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15"
                />
                {freeCreateError && (
                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    {freeCreateError}
                  </p>
                )}
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setFreeCreateOpen(false);
                      setFreeCreateError(null);
                    }}
                    className="rounded-xl border border-ink/15 bg-canvas px-3 py-1.5 text-xs font-medium text-muted hover:text-ink"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    data-studio-free-create-submit="true"
                    className="rounded-xl bg-accent px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover"
                  >
                    开始创造
                  </button>
                </div>
              </form>
            )}
          </div>
        </section>
      )}

      {/* 分区 2：交互实验台 */}
      {subTab === 'lab' && (
        <section className="space-y-4">
          {widgets.length > 0 ? (
            <div className="inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-xl bg-surface/80 p-0.5">
              {widgets.map((w) => {
                const active = activeWidget?.id === w.id;
                return (
                  <button
                    key={w.id}
                    type="button"
                    data-lab-widget-tab={w.id}
                    onClick={() => {
                      setSelectedWidgetId(w.id);
                      setLabNotice(null);
                    }}
                    className={`min-h-[30px] shrink-0 whitespace-nowrap rounded-lg px-3 py-1 text-xs font-medium transition-all ${
                      active
                        ? 'bg-canvas text-ink shadow-sm ring-1 ring-ink/[0.06]'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    {w.name}
                    {!w.enabled ? '（已停用）' : ''}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-border bg-surface/30 p-8 text-center text-xs text-muted">
              当前暂无可用的交互组件，请前往「插件与 Skill 管理」导入或启用组件。
            </div>
          )}

          {labNotice && (
            <div
              role="status"
              className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200"
            >
              {labNotice}
            </div>
          )}

          {activeWidget && (
            <SandboxedWidgetHost
              key={`lab:${activeWidget.id}`}
              widget={activeWidget}
              instanceKey={`lab:${activeWidget.id}`}
              mode="lab"
              allowAutoRun={Boolean(activeWidget.builtin)}
              onInsertLatex={(latex) => void handleInsertLatexInLab(latex)}
            />
          )}

          <div className="flex items-start gap-2 rounded-xl border border-ink/10 bg-canvas/80 px-3 py-2 text-[11px] leading-relaxed text-muted">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>
              安全说明：实验台已禁用 <code className="rounded bg-surface px-1 text-ink">SEND_PROMPT</code>，所有组件运行于 <code className="rounded bg-surface px-1 text-ink">sandbox=&quot;allow-scripts&quot;</code> 无同源隔离 iframe 并启用首行严格 CSP，无法访问宿主 localStorage、Dexie 或 API Key。
            </span>
          </div>
        </section>
      )}

      {/* 分区 3：插件与 Skill 管理 */}
      {subTab === 'manage' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="inline-flex flex-wrap items-center gap-0.5 rounded-xl bg-surface/80 p-0.5 text-xs">
              {TYPE_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterType(tab.id)}
                  className={`min-h-[28px] rounded-lg px-2.5 font-medium transition-all ${
                    filterType === tab.id
                      ? 'bg-canvas text-ink shadow-sm ring-1 ring-ink/[0.06]'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleImportFile(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-border bg-canvas px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent/35 hover:bg-surface/70"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>导入 .json</span>
              </button>
              <button
                type="button"
                onClick={() => setImportOpen((prev) => !prev)}
                className="sc-btn-primary inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium shadow-sm"
              >
                <FileCode2 className="h-3.5 w-3.5" />
                <span>{importOpen ? '收起粘贴区' : '粘贴 JSON'}</span>
              </button>
            </div>
          </div>

          {notice && (
            <div
              role="status"
              className={`flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                notice.tone === 'emerald'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                  : notice.tone === 'rose'
                    ? 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200'
              }`}
            >
              <div className="flex items-start gap-1.5">
                {notice.tone === 'emerald' ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                ) : (
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                )}
                <span>{notice.text}</span>
              </div>
              <button
                type="button"
                aria-label="关闭提示"
                onClick={() => setNotice(null)}
                className="shrink-0 opacity-70 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {importOpen && (
            <div className="rounded-2xl border border-accent/25 bg-canvas p-3.5 shadow-sm">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink">
                  粘贴插件 JSON（普通/组合包/Skill ≤ {maxPluginJsonKb} KB · 组件 ≤ {maxWidgetJsonKb} KB）
                </span>
                <div className="flex flex-wrap items-center gap-1 text-[11px]">
                  <span className="text-muted">示例：</span>
                  {(
                    [
                      { id: 'skill', label: 'Skill' },
                      { id: 'gem', label: 'Gem' },
                      { id: 'theme', label: 'Theme' },
                      { id: 'symbol-pack', label: 'Symbol' },
                      { id: 'widget', label: 'Widget' },
                      { id: 'bundle', label: 'Bundle' }
                    ] as const
                  ).map((ex) => (
                    <button
                      key={ex.id}
                      type="button"
                      onClick={() => setImportText(PLUGIN_EXAMPLE_JSONS[ex.id])}
                      className="rounded-lg border border-ink/15 bg-surface px-2 py-0.5 font-medium text-accent hover:bg-accent-soft"
                    >
                      {ex.label}
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                rows={7}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder='{"id": "custom-...", "type": "skill|gem|theme|symbol-pack|widget|bundle", ...}'
                className="w-full rounded-xl border border-ink/15 bg-surface/65 p-2.5 font-mono text-xs text-ink placeholder:text-muted/70 focus:border-accent focus:bg-canvas focus:outline-none"
              />
              <div className="mt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setImportOpen(false)}
                  className="rounded-xl border border-ink/15 bg-surface px-3 py-1.5 text-xs font-medium text-ink"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void handleImportText()}
                  className="rounded-xl bg-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
                >
                  校验并导入
                </button>
              </div>
            </div>
          )}

          {editingGem && (
            <form
              onSubmit={(e) => void handleSaveGemEditor(e)}
              className="space-y-2.5 rounded-2xl border border-accent/35 bg-canvas p-3.5 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-ink sm:text-sm">
                  {editingGem.mode === 'create'
                    ? '新建自定义 Gem'
                    : editingGem.mode === 'clone'
                      ? `复制并改写「${editingGem.source?.name ?? ''}」`
                      : `编辑自定义 Gem「${editingGem.source?.name ?? ''}」`}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingGem(null)}
                  className="text-xs text-muted hover:text-ink"
                >
                  取消
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={editingGem.name}
                  onChange={(e) =>
                    setEditingGem({ ...editingGem, name: e.target.value })
                  }
                  maxLength={40}
                  placeholder="导师名称"
                  className="w-full rounded-xl border border-ink/15 bg-surface/70 px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:bg-canvas focus:outline-none"
                />
                <input
                  type="text"
                  value={editingGem.description}
                  onChange={(e) =>
                    setEditingGem({ ...editingGem, description: e.target.value })
                  }
                  maxLength={140}
                  placeholder="简短说明（选填）"
                  className="w-full rounded-xl border border-ink/15 bg-surface/70 px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:bg-canvas focus:outline-none"
                />
              </div>
              <textarea
                rows={3}
                value={editingGem.strategyPrompt}
                onChange={(e) =>
                  setEditingGem({ ...editingGem, strategyPrompt: e.target.value })
                }
                maxLength={1200}
                className="w-full rounded-xl border border-ink/15 bg-surface/70 p-2.5 text-xs leading-relaxed text-ink focus:border-accent focus:bg-canvas focus:outline-none"
              />
              {ragDocs.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {ragDocs.map((doc) => {
                    const checked = editingGem.boundRagDocIds.includes(doc.id);
                    return (
                      <button
                        key={doc.id}
                        type="button"
                        onClick={() => {
                          const nextIds = checked
                            ? editingGem.boundRagDocIds.filter((id) => id !== doc.id)
                            : [...editingGem.boundRagDocIds, doc.id];
                          setEditingGem({ ...editingGem, boundRagDocIds: nextIds });
                        }}
                        className={`rounded-lg border px-2 py-1 text-[11px] font-medium ${
                          checked
                            ? 'border-accent bg-accent-soft text-accent'
                            : 'border-ink/15 bg-surface/60 text-muted hover:text-ink'
                        }`}
                      >
                        {doc.title}
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="rounded-xl bg-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
                >
                  保存并启用
                </button>
              </div>
            </form>
          )}

          <div className="space-y-2">
            {filteredPlugins.map((plugin) => {
              const isActiveGem = plugin.type === 'gem' && plugin.id === activeGemId;
              const isActiveTheme =
                (plugin.type === 'theme' && plugin.id === activeThemeId) ||
                (plugin.type === 'bundle' &&
                  Boolean(plugin.config.theme) &&
                  `${plugin.id}:theme` === activeThemeId);
              const bundleWidgetStatuses =
                plugin.type === 'bundle'
                  ? resolveBundleWidgetStatuses(plugin, plugins)
                  : [];
              const targetThemeId =
                plugin.type === 'theme'
                  ? plugin.id
                  : plugin.type === 'bundle' && plugin.config.theme
                    ? `${plugin.id}:theme`
                    : null;

              return (
                <article
                  key={plugin.id}
                  data-plugin-card={plugin.id}
                  className={`rounded-2xl border p-3.5 shadow-sm transition-colors ${
                    isActiveGem || isActiveTheme
                      ? 'border-accent/60 bg-accent-soft/35'
                      : 'border-ink/10 bg-canvas'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                          {getTypeBadge(plugin.type)}
                        </span>
                        {plugin.builtin && (
                          <span className="inline-flex items-center gap-0.5 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                            <Sparkles className="h-2.5 w-2.5" />
                            官方内置
                          </span>
                        )}
                        {plugin.type === 'widget' && !plugin.builtin && (
                          <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-300">
                            <ShieldAlert className="h-2.5 w-2.5" />
                            沙箱隔离
                          </span>
                        )}
                        <h3 className="text-sm font-semibold text-ink">
                          {plugin.name}
                        </h3>
                      </div>
                      {plugin.description && (
                        <p className="mt-1 text-xs text-muted">
                          {plugin.description}
                        </p>
                      )}
                      {plugin.type === 'skill' && plugin.config.triggers.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1 text-[10px]">
                          {plugin.config.triggers.slice(0, 6).map((tr) => (
                            <span
                              key={tr}
                              className="rounded bg-surface px-1.5 py-0.5 text-muted"
                            >
                              触发词：{tr}
                            </span>
                          ))}
                        </div>
                      )}
                      {plugin.type === 'bundle' && bundleWidgetStatuses.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1 text-[10px]">
                          {bundleWidgetStatuses.map((ref) => (
                            <span
                              key={ref.widgetId}
                              className={`rounded px-1.5 py-0.5 font-medium ${
                                ref.status === 'enabled'
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              组件 {ref.widgetName || ref.widgetId}：
                              {ref.status === 'enabled'
                                ? '可用'
                                : ref.status === 'retired'
                                  ? '已下线（已降级）'
                                  : ref.status === 'disabled'
                                    ? '已停用（已降级）'
                                    : '未安装（已降级）'}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={plugin.enabled}
                        aria-label={`${plugin.enabled ? '停用' : '启用'}插件 ${plugin.name}`}
                        onClick={() => void handleToggle(plugin)}
                        className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                          plugin.enabled
                            ? 'justify-end bg-emerald-500'
                            : 'justify-start bg-ink/25'
                        }`}
                      >
                        <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                      </button>

                      {plugin.type === 'widget' && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedWidgetId(plugin.id);
                            setSubTab('lab');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-accent/35 bg-accent-soft px-2 py-1 text-[11px] font-semibold text-accent hover:bg-accent hover:text-white"
                        >
                          <Play className="h-3 w-3" />
                          <span>实验台</span>
                        </button>
                      )}

                      {plugin.enabled && targetThemeId && onSelectTheme && (
                        <button
                          type="button"
                          data-apply-theme-btn={targetThemeId}
                          onClick={() => {
                            onSelectTheme(targetThemeId);
                            setNotice({
                              tone: 'emerald',
                              text: `已应用主题「${plugin.name}」。`
                            });
                          }}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                            isActiveTheme
                              ? 'border-accent bg-accent text-white'
                              : 'border-accent/35 bg-accent-soft text-accent hover:bg-accent hover:text-white'
                          }`}
                        >
                          <Palette className="h-3 w-3" />
                          <span>{isActiveTheme ? '当前主题' : '应用此主题'}</span>
                        </button>
                      )}

                      {plugin.type === 'gem' && (
                        <button
                          type="button"
                          onClick={() => handleOpenCloneGem(plugin)}
                          title="复制并改写为自定义 Gem"
                          className="inline-flex items-center gap-1 rounded-lg border border-ink/15 bg-surface/70 px-2 py-1 text-[11px] font-medium text-ink hover:bg-surface"
                        >
                          <CopyPlus className="h-3 w-3 text-accent" />
                          <span>复制改写</span>
                        </button>
                      )}

                      {plugin.type === 'gem' && !plugin.builtin && (
                        <button
                          type="button"
                          aria-label={`编辑自定义 Gem ${plugin.name}`}
                          onClick={() => handleOpenEditGem(plugin)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-surface hover:text-ink"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}

                      <button
                        type="button"
                        aria-label={`导出插件 ${plugin.name}`}
                        title="导出 JSON"
                        onClick={() => void exportDeclarativePluginJson(plugin)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-surface hover:text-ink"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>

                      {!plugin.builtin && (
                        <button
                          type="button"
                          aria-label={`删除插件 ${plugin.name}`}
                          title="删除插件"
                          onClick={() => void handleDelete(plugin)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-rose-500/15 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}
        </div>
      </div>
    </div>
  );
};
