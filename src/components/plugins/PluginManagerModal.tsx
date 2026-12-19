import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CopyPlus,
  Download,
  FileCode2,
  Pencil,
  Puzzle,
  Sparkles,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import {
  deleteDeclarativePlugin,
  duplicatePluginAsCustom,
  exportDeclarativePluginJson,
  importDeclarativePluginJson,
  PLUGIN_EXAMPLE_JSONS,
  saveDeclarativePlugin,
  toggleDeclarativePlugin
} from '../../lib/plugins/pluginRepo';
import { loadExamDocumentsAsync } from '../../lib/rag/examStorage';
import { getQuotaLimits } from '../../lib/search/searchConfigStorage';
import type {
  DeclarativePlugin,
  DeclarativePluginType,
  GemPlugin
} from '../../types/plugin';
import type { ExamDocument } from '../../types/rag';
import type { QuotaTier } from '../../types/search';

export interface PluginManagerModalProps {
  open: boolean;
  plugins: DeclarativePlugin[];
  activeGemId: string;
  quotaTier?: QuotaTier;
  onSelectGem?: (gemId: string) => void;
  onPluginsChanged: (nextPlugins: DeclarativePlugin[]) => void;
  onClose: () => void;
}

const TYPE_TABS: ReadonlyArray<{
  id: 'all' | DeclarativePluginType;
  label: string;
}> = [
  { id: 'all', label: '全部插件' },
  { id: 'gem', label: 'Gem 导师' },
  { id: 'theme', label: '主题色板' },
  { id: 'symbol-pack', label: '数学符号包' }
];

function getTypeBadge(type: DeclarativePluginType): string {
  if (type === 'gem') return 'Gem';
  if (type === 'theme') return 'Theme';
  return 'Symbol';
}

export const PluginManagerModal: React.FC<PluginManagerModalProps> = ({
  open,
  plugins,
  activeGemId,
  quotaTier = 'standard',
  onSelectGem,
  onPluginsChanged,
  onClose
}) => {
  const maxPluginJsonBytes = getQuotaLimits(quotaTier).maxPluginJsonBytes;
  const maxPluginJsonKb = Math.round(maxPluginJsonBytes / 1024);
  const [filterType, setFilterType] = useState<'all' | DeclarativePluginType>('all');
  const [ragDocs, setRagDocs] = useState<ExamDocument[]>([]);
  const [importText, setImportText] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [notice, setNotice] = useState<{
    tone: 'emerald' | 'rose' | 'amber';
    text: string;
  } | null>(null);

  const [editingGem, setEditingGem] = useState<{
    mode: 'clone' | 'edit';
    source: GemPlugin;
    name: string;
    description: string;
    strategyPrompt: string;
    boundRagDocIds: string[];
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setEditingGem(null);
      setNotice(null);
      return;
    }
    void loadExamDocumentsAsync().then((docs) => {
      setRagDocs(docs);
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingGem) {
          setEditingGem(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [editingGem, open, onClose]);

  if (!open) return null;

  const filteredPlugins =
    filterType === 'all'
      ? plugins
      : plugins.filter((p) => p.type === filterType);

  const handleToggle = async (plugin: DeclarativePlugin) => {
    const next = await toggleDeclarativePlugin(plugin.id, !plugin.enabled);
    onPluginsChanged(next);
  };

  const handleDelete = async (plugin: DeclarativePlugin) => {
    if (plugin.builtin) return;
    const next = await deleteDeclarativePlugin(plugin.id);
    onPluginsChanged(next);
    setNotice({
      tone: 'amber',
      text: `已删除自定义插件「${plugin.name}」。`
    });
  };

  const handleOpenCloneGem = (gem: GemPlugin) => {
    setEditingGem({
      mode: 'clone',
      source: gem,
      name: `${gem.name}（改写版）`,
      description: gem.description ?? '',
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
      strategyPrompt: gem.config.strategyPrompt,
      boundRagDocIds: [...(gem.config.boundRagDocIds ?? [])]
    });
  };

  const handleSaveGemEditor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingGem) return;
    if (!editingGem.name.trim() || !editingGem.strategyPrompt.trim()) {
      setNotice({
        tone: 'rose',
        text: 'Gem 名称与教学策略不能为空。'
      });
      return;
    }

    try {
      let saved: DeclarativePlugin;
      if (editingGem.mode === 'clone') {
        saved = await duplicatePluginAsCustom(editingGem.source, {
          name: editingGem.name.trim(),
          description: editingGem.description.trim(),
          strategyPrompt: editingGem.strategyPrompt.trim(),
          boundRagDocIds: editingGem.boundRagDocIds
        });
      } else {
        saved = await saveDeclarativePlugin({
          ...editingGem.source,
          name: editingGem.name.trim(),
          description: editingGem.description.trim() || undefined,
          config: {
            ...editingGem.source.config,
            strategyPrompt: editingGem.strategyPrompt.trim(),
            boundRagDocIds:
              editingGem.boundRagDocIds.length > 0
                ? editingGem.boundRagDocIds
                : undefined
          }
        });
      }

      const nextList = plugins.some((p) => p.id === saved.id)
        ? plugins.map((p) => (p.id === saved.id ? saved : p))
        : [...plugins, saved];

      onPluginsChanged(nextList);
      onSelectGem?.(saved.id);
      setEditingGem(null);
      setNotice({
        tone: 'emerald',
        text: `已保存并启用 Gem 导师「${saved.name}」。`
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
      maxBytes: maxPluginJsonBytes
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
      text: `已通过 Schema 安全校验并导入「${res.plugin.name}」（${getTypeBadge(res.plugin.type)}）。`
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
        maxBytes: maxPluginJsonBytes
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
      role="dialog"
      aria-modal="true"
      aria-labelledby="plugin-manager-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[1px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-ink/15 bg-frame text-ink shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏 */}
        <div className="flex shrink-0 items-center justify-between border-b border-ink/10 bg-canvas px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <Puzzle className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2
                id="plugin-manager-title"
                className="truncate text-base font-semibold text-ink"
              >
                纯 JSON 声明式插件中心
              </h2>
              <p className="truncate text-[11px] text-muted">
                严格 Schema 静态校验 · 支持 Gem 导师、主题色板与数学符号包
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭插件中心"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-muted transition-colors hover:bg-ink/5 hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 主体 */}
        <div className="flex-1 space-y-3 overflow-y-auto px-3.5 py-3.5 sm:px-4 sm:py-4">
          {/* 过滤标签 + 导入操作 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-ink/10 bg-surface/80 p-0.5 text-xs">
              {TYPE_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterType(tab.id)}
                  className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                    filterType === tab.id
                      ? 'bg-accent text-white shadow-sm'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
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
                className="inline-flex items-center gap-1 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-surface"
              >
                <Upload className="h-3.5 w-3.5 text-accent" />
                <span>导入 .json</span>
              </button>
              <button
                type="button"
                onClick={() => setImportOpen((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-xl bg-accent px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-accent-hover"
              >
                <FileCode2 className="h-3.5 w-3.5" />
                <span>{importOpen ? '收起粘贴区' : '粘贴 JSON 导入'}</span>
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
                onClick={() => setNotice(null)}
                className="shrink-0 opacity-70 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* 粘贴 JSON 导入面板 */}
          {importOpen && (
            <section className="rounded-2xl border border-accent/25 bg-canvas p-3.5 shadow-sm">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink">
                  粘贴声明式插件 JSON（仅纯静态数据，拒绝可执行代码 · 上限 {maxPluginJsonKb} KB）
                </span>
                <div className="flex flex-wrap items-center gap-1 text-[11px]">
                  <span className="text-muted">填入示例：</span>
                  {(
                    [
                      { id: 'gem', label: 'Gem' },
                      { id: 'theme', label: 'Theme' },
                      { id: 'symbol-pack', label: 'Symbol' }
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
                placeholder='{"id": "custom-...", "type": "gem|theme|symbol-pack", ...}'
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
            </section>
          )}

          {/* 复制/编辑 Gem 内联表单 */}
          {editingGem && (
            <form
              onSubmit={(e) => void handleSaveGemEditor(e)}
              className="space-y-2.5 rounded-2xl border border-accent/35 bg-canvas p-3.5 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-ink sm:text-sm">
                  {editingGem.mode === 'clone'
                    ? `复制并改写「${editingGem.source.name}」`
                    : `编辑自定义 Gem「${editingGem.source.name}」`}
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
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-muted">
                    导师名称
                  </label>
                  <input
                    type="text"
                    value={editingGem.name}
                    onChange={(e) =>
                      setEditingGem({ ...editingGem, name: e.target.value })
                    }
                    maxLength={40}
                    className="w-full rounded-xl border border-ink/15 bg-surface/70 px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:bg-canvas focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-muted">
                    简短说明（选填）
                  </label>
                  <input
                    type="text"
                    value={editingGem.description}
                    onChange={(e) =>
                      setEditingGem({
                        ...editingGem,
                        description: e.target.value
                      })
                    }
                    maxLength={140}
                    className="w-full rounded-xl border border-ink/15 bg-surface/70 px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:bg-canvas focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-muted">
                  教学引导策略（严格服从顶层防剧透铁律）
                </label>
                <textarea
                  rows={3}
                  value={editingGem.strategyPrompt}
                  onChange={(e) =>
                    setEditingGem({
                      ...editingGem,
                      strategyPrompt: e.target.value
                    })
                  }
                  maxLength={1200}
                  className="w-full rounded-xl border border-ink/15 bg-surface/70 p-2.5 text-xs leading-relaxed text-ink focus:border-accent focus:bg-canvas focus:outline-none"
                />
              </div>

              {ragDocs.length > 0 && (
                <div>
                  <span className="mb-1 block text-[11px] font-medium text-muted">
                    优先绑定本地真题库（开启 RAG 时优先检索勾选试卷，未命中再回退全库）
                  </span>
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
                            setEditingGem({
                              ...editingGem,
                              boundRagDocIds: nextIds
                            });
                          }}
                          className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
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
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="submit"
                  className="rounded-xl bg-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
                >
                  保存并启用
                </button>
              </div>
            </form>
          )}

          {/* 插件列表 */}
          <div className="space-y-2">
            {filteredPlugins.map((plugin) => {
              const isActiveGem =
                plugin.type === 'gem' && plugin.id === activeGemId;

              return (
                <article
                  key={plugin.id}
                  className={`rounded-2xl border p-3.5 shadow-sm transition-colors ${
                    isActiveGem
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
                        <h3 className="text-sm font-semibold text-ink">
                          {plugin.name}
                        </h3>
                      </div>
                      {plugin.description && (
                        <p className="mt-1 text-xs text-muted">
                          {plugin.description}
                        </p>
                      )}
                      {plugin.type === 'gem' &&
                        plugin.config.boundRagDocIds &&
                        plugin.config.boundRagDocIds.length > 0 && (
                          <p className="mt-1 text-[11px] text-accent">
                            已绑定 {plugin.config.boundRagDocIds.length} 份优先真题卷
                          </p>
                        )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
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
                          onClick={() => handleOpenEditGem(plugin)}
                          title="编辑自定义 Gem"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-surface hover:text-ink"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void exportDeclarativePluginJson(plugin)}
                        title="导出为纯 JSON 插件文件"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-surface hover:text-ink"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>

                      {!plugin.builtin && (
                        <button
                          type="button"
                          aria-label={`删除插件 ${plugin.name}`}
                          onClick={() => void handleDelete(plugin)}
                          title="删除自定义插件"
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
        </div>
      </div>
    </div>
  );
};
