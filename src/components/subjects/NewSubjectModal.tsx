import React, { useEffect, useState } from 'react';
import { FolderPlus, Loader2, Sparkles, X } from 'lucide-react';
import { saveDeclarativePlugin, listDeclarativePlugins } from '../../lib/plugins/pluginRepo';
import { createStudyDocAsync } from '../../lib/rag/examStorage';
import { addCustomSubject } from '../../lib/subjects/subjectStorage';
import type { DeclarativePlugin, GemPlugin, SymbolPackPlugin } from '../../types/plugin';
import type { SubjectType } from '../../types/rag';
import type { SubjectDefinition } from '../../types/subject';

export interface NewSubjectModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (result: {
    subject: SubjectDefinition;
    subjects: SubjectDefinition[];
    plugins?: DeclarativePlugin[];
    createdNoteTitle?: string;
  }) => void;
}

export const NewSubjectModal: React.FC<NewSubjectModalProps> = ({
  open,
  onClose,
  onCreated
}) => {
  const [name, setName] = useState('');
  const [shortName, setShortName] = useState('');
  const [keywordsText, setKeywordsText] = useState('');
  const [baseSubject, setBaseSubject] = useState<SubjectType>('calculus');
  const [seedNoteTitle, setSeedNoteTitle] = useState('');
  const [seedNoteBody, setSeedNoteBody] = useState('');
  const [createStarterSymbols, setCreateStarterSymbols] = useState(false);
  const [createStarterGem, setCreateStarterGem] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setError(null);
      setBusy(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('请输入学习方向名称（如：概率论、离散数学）。');
      return;
    }

    const keywords = keywordsText
      .split(/[、,，\s]+/)
      .map((k) => k.trim())
      .filter(Boolean);

    setBusy(true);
    try {
      const added = addCustomSubject({
        name: trimmedName,
        shortName: shortName.trim() || undefined,
        keywords,
        baseSubject
      });
      if (!added.ok) {
        setError(added.error);
        setBusy(false);
        return;
      }

      let createdNoteTitle: string | undefined;
      const bodyTrim = seedNoteBody.trim();
      if (bodyTrim) {
        const noteRes = await createStudyDocAsync({
          title: seedNoteTitle.trim() || `${added.subject.name} · 核心公式与大纲`,
          markdown: bodyTrim,
          tags: [added.subject.name, ...added.subject.keywords.slice(0, 4)],
          subjectMode: added.subject.baseSubject,
          subjectId: added.subject.id
        });
        if (noteRes.ok) {
          createdNoteTitle = noteRes.doc.title;
        }
      }

      let nextPlugins: DeclarativePlugin[] | undefined;
      if (createStarterSymbols || createStarterGem) {
        const now = new Date().toISOString();
        const safeSuffix = added.subject.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'custom';

        if (createStarterSymbols) {
          const symPlugin: SymbolPackPlugin = {
            id: `custom-symbols-${safeSuffix}`,
            type: 'symbol-pack',
            name: `${added.subject.name}常用符号`,
            description: `为「${added.subject.name}」自动生成的入门公式快捷包`,
            version: '1.0.0',
            enabled: true,
            updatedAt: now,
            config: {
              groupLabel: added.subject.shortName,
              items:
                added.subject.baseSubject === 'linalg'
                  ? [
                      {
                        id: `${safeSuffix}-vec`,
                        label: 'x⃗',
                        latex: '\\vec{}',
                        title: '向量',
                        slotOffset: 5
                      },
                      {
                        id: `${safeSuffix}-norm`,
                        label: '‖x‖',
                        latex: '\\lVert  \\rVert',
                        title: '范数',
                        slotOffset: 7
                      }
                    ]
                  : [
                      {
                        id: `${safeSuffix}-prob`,
                        label: 'P(A)',
                        latex: 'P()',
                        title: '概率 P()',
                        slotOffset: 2
                      },
                      {
                        id: `${safeSuffix}-exp`,
                        label: 'E[X]',
                        latex: 'E[]',
                        title: '期望 E[]',
                        slotOffset: 2
                      }
                    ]
            }
          };
          await saveDeclarativePlugin(symPlugin);
        }

        if (createStarterGem) {
          const gemPlugin: GemPlugin = {
            id: `custom-gem-${safeSuffix}`,
            type: 'gem',
            name: `${added.subject.name}导师`,
            description: `专注「${added.subject.name}」的苏格拉底防剧透引导策略`,
            version: '1.0.0',
            enabled: true,
            updatedAt: now,
            config: {
              badge: added.subject.shortName,
              suggestedSubject: added.subject.baseSubject,
              strategyPrompt: `围绕《${added.subject.name}》的核心概念与常见题型开展苏格拉底引导：先帮学生识别定义与前提条件，再拆解关键变形，每次只推进一小步并严守防剧透铁律。`
            }
          };
          await saveDeclarativePlugin(gemPlugin);
        }

        nextPlugins = await listDeclarativePlugins();
      }

      setName('');
      setShortName('');
      setKeywordsText('');
      setSeedNoteTitle('');
      setSeedNoteBody('');
      setCreateStarterSymbols(false);
      setCreateStarterGem(false);

      onCreated({
        subject: added.subject,
        subjects: added.subjects,
        plugins: nextPlugins,
        createdNoteTitle
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建学习方向失败，请重试。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-subject-modal-title"
      className="sc-modal-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[1px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="sc-modal-panel flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-ink/15 bg-frame text-ink shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-ink/10 bg-canvas px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <FolderPlus className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2
                id="new-subject-modal-title"
                className="truncate text-sm font-bold text-ink sm:text-base"
              >
                一步新增学习方向
              </h2>
              <p className="truncate text-[11px] text-muted">
                注册后同步出现在侧栏、真题库、抽认卡与长期记忆筛选中
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭新增学习方向"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-muted hover:bg-ink/5 hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="flex-1 space-y-3 overflow-y-auto px-4 py-4 text-xs"
        >
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-700 dark:text-rose-300"
            >
              {error}
            </div>
          )}

          {/* 步骤 1：基本信息 */}
          <div className="space-y-2.5 rounded-2xl border border-ink/10 bg-canvas p-3.5">
            <p className="text-xs font-semibold text-ink">
              ① 注册学习方向
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-muted">
                  学科名称 *
                </label>
                <input
                  type="text"
                  data-new-subject-name="true"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={24}
                  placeholder="例如：概率论、离散数学、大学物理"
                  className="w-full rounded-xl border border-ink/15 bg-surface/65 px-3 py-2 text-xs text-ink placeholder:text-muted/70 focus:border-accent focus:bg-canvas focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-muted">
                  简称（选填）
                </label>
                <input
                  type="text"
                  data-new-subject-short="true"
                  value={shortName}
                  onChange={(e) => setShortName(e.target.value)}
                  maxLength={6}
                  placeholder="如：概率"
                  className="w-full rounded-xl border border-ink/15 bg-surface/65 px-3 py-2 text-xs text-ink placeholder:text-muted/70 focus:border-accent focus:bg-canvas focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">
                自动归类关键词（逗号/空格分隔，选填）
              </label>
              <input
                type="text"
                data-new-subject-keywords="true"
                value={keywordsText}
                onChange={(e) => setKeywordsText(e.target.value)}
                placeholder="例如：概率、期望、方差、正态分布、贝叶斯"
                className="w-full rounded-xl border border-ink/15 bg-surface/65 px-3 py-2 text-xs text-ink placeholder:text-muted/70 focus:border-accent focus:bg-canvas focus:outline-none"
              />
            </div>

            <div>
              <span className="mb-1 block text-[11px] font-medium text-muted">
                RAG 检索权重兜底基底
              </span>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: 'calculus', label: '高等数学风格（重词法与算子）' },
                    { id: 'linalg', label: '线性代数风格（重结构与标签）' }
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setBaseSubject(item.id)}
                    className={`rounded-xl border px-2.5 py-2 text-left text-[11px] font-medium transition-colors ${
                      baseSubject === item.id
                        ? 'border-accent bg-accent-soft text-accent font-semibold'
                        : 'border-ink/15 bg-surface/60 text-muted hover:text-ink'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 步骤 2：可选首份公式/大纲笔记 */}
          <div className="space-y-2 rounded-2xl border border-ink/10 bg-canvas p-3.5">
            <p className="text-xs font-semibold text-ink">
              ② 沉淀首份核心公式 / 大纲笔记（选填）
            </p>
            <input
              type="text"
              value={seedNoteTitle}
              onChange={(e) => setSeedNoteTitle(e.target.value)}
              maxLength={48}
              placeholder="笔记标题（留空则自动命名为「学科名 · 核心公式与大纲」）"
              className="w-full rounded-xl border border-ink/15 bg-surface/65 px-3 py-1.5 text-xs text-ink placeholder:text-muted/70 focus:border-accent focus:bg-canvas focus:outline-none"
            />
            <textarea
              rows={3}
              value={seedNoteBody}
              onChange={(e) => setSeedNoteBody(e.target.value)}
              placeholder="粘贴常用公式、定义或考点大纲（支持 $...$ 与 Markdown），保存后立即可被 RAG 检索。"
              className="w-full rounded-xl border border-ink/15 bg-surface/65 px-3 py-2 text-xs leading-relaxed text-ink placeholder:text-muted/70 focus:border-accent focus:bg-canvas focus:outline-none"
            />
          </div>

          {/* 步骤 3：可选 starter 插件 */}
          <div className="space-y-2 rounded-2xl border border-ink/10 bg-canvas p-3.5">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-ink">
              <Sparkles className="h-3.5 w-3.5 text-accent" />
              <span>③ 同时生成入门插件（选填）</span>
            </p>
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-ink/10 bg-surface/55 px-3 py-2">
              <input
                type="checkbox"
                checked={createStarterSymbols}
                onChange={(e) => setCreateStarterSymbols(e.target.checked)}
                className="accent-[rgb(var(--color-accent))]"
              />
              <span className="text-[11px] text-ink">
                生成该学科入门符号包（`symbol-pack`）
              </span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-ink/10 bg-surface/55 px-3 py-2">
              <input
                type="checkbox"
                checked={createStarterGem}
                onChange={(e) => setCreateStarterGem(e.target.checked)}
                className="accent-[rgb(var(--color-accent))]"
              />
              <span className="text-[11px] text-ink">
                生成该学科专属防剧透导师（`gem`）
              </span>
            </label>
          </div>

          <div className="safe-bottom flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-ink/15 bg-surface px-3.5 py-2 text-xs font-medium text-ink hover:bg-surface/80"
            >
              取消
            </button>
            <button
              type="submit"
              data-new-subject-submit="true"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-accent-hover disabled:opacity-55"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>创建并同步</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
