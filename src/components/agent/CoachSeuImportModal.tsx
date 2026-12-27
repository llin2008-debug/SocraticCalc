/**
 * 教练工具箱弹层：D:\seu 一键导入预览 + 兼容 Markdown 快照导出 + 考前禁读锁（exam_locks）管理
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  Lock,
  LockOpen,
  Plus,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import {
  listMistakeCoachMetas,
  loadCoachExamLocks,
  loadCoachState,
  loadCoachWeekPlan,
  saveCoachExamLocks
} from '../../lib/coach/coachRepo';
import {
  buildSeuCompatibleMarkdownSnapshot,
  commitSeuImportPreview,
  previewSeuImportFiles,
  type SeuImportPreview
} from '../../lib/coach/seuImporter';
import { exportFile, sanitizeExportFilename } from '../../services/fileExport';
import type { CoachExamLockEntry } from '../../types/coach';

export interface CoachSeuImportModalProps {
  open: boolean;
  onImported: () => void;
  onClose: () => void;
}

export const CoachSeuImportModal: React.FC<CoachSeuImportModalProps> = ({
  open,
  onImported,
  onClose
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [preview, setPreview] = useState<SeuImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [locks, setLocks] = useState<CoachExamLockEntry[]>([]);
  const [newLockKeyword, setNewLockKeyword] = useState('');
  const [newLockLabel, setNewLockLabel] = useState('');
  const [newLockUnlockDate, setNewLockUnlockDate] = useState('');

  useEffect(() => {
    if (!open) return;
    setPreview(null);
    setNotice(null);
    void loadCoachExamLocks().then(setLocks);
  }, [open]);

  if (!open) return null;

  const handleSelectFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    e.target.value = '';
    if (!fileList || fileList.length === 0) return;

    setBusy(true);
    setNotice(null);
    try {
      const inputs = [];
      for (let i = 0; i < fileList.length; i += 1) {
        const f = fileList[i];
        const content = await f.text();
        inputs.push({ name: f.name, content });
      }
      setPreview(previewSeuImportFiles(inputs));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const res = await commitSeuImportPreview(preview);
      setPreview(null);
      setNotice(
        `导入成功：${res.stateImported ? 'state.json ✓ ' : ''}${
          res.weekPlanImported ? 'PLAN_WEEK.md ✓ ' : ''
        }错题 ${res.errorsImported} 条（已按单条分片接入同步队列）。`
      );
      onImported();
    } finally {
      setBusy(false);
    }
  };

  const handleExportSnapshot = async () => {
    setBusy(true);
    try {
      const [state, weekPlan, metas] = await Promise.all([
        loadCoachState(),
        loadCoachWeekPlan(),
        listMistakeCoachMetas()
      ]);
      const md = buildSeuCompatibleMarkdownSnapshot({
        state,
        weekPlan,
        mistakeMetas: metas
      });
      await exportFile({
        content: md,
        fileName: sanitizeExportFilename('seu-coach-snapshot', '.md'),
        mimeType: 'text/markdown;charset=utf-8',
        shareTitle: 'SEU 学习教练兼容快照'
      });
      setNotice('已导出兼容 Markdown 快照包。');
    } finally {
      setBusy(false);
    }
  };

  const handleAddLock = async () => {
    const kw = newLockKeyword.trim();
    if (!kw) return;
    const next: CoachExamLockEntry = {
      id: `lock_${Date.now()}`,
      targetType: 'keyword',
      targetId: kw,
      label: newLockLabel.trim() || kw,
      locked: true,
      unlockAfterDate: /^\d{4}-\d{2}-\d{2}$/.test(newLockUnlockDate.trim())
        ? newLockUnlockDate.trim()
        : undefined,
      reason: '考前整卷防剧透禁读锁',
      updatedAt: new Date().toISOString()
    };
    const updated = [next, ...locks];
    await saveCoachExamLocks(updated);
    setLocks(updated);
    setNewLockKeyword('');
    setNewLockLabel('');
    setNewLockUnlockDate('');
    onImported();
  };

  const handleToggleLock = async (id: string) => {
    const updated = locks.map((l) =>
      l.id === id
        ? { ...l, locked: !l.locked, updatedAt: new Date().toISOString() }
        : l
    );
    await saveCoachExamLocks(updated);
    setLocks(updated);
    onImported();
  };

  const handleRemoveLock = async (id: string) => {
    const updated = locks.filter((l) => l.id !== id);
    await saveCoachExamLocks(updated);
    setLocks(updated);
    onImported();
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-ink/45 p-3 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="教练数据导入与禁读锁管理"
    >
      <div className="sc-modal-panel flex max-h-[88dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-ink/10 bg-canvas text-ink shadow-2xl">
        <div className="flex items-center justify-between border-b border-ink/10 px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold text-ink">
              D:\seu 数据迁入 & 考前禁读锁
            </h3>
            <p className="text-[11px] text-muted">
              多选 state.json、PLAN_WEEK.md 与 20_errors/*.md 预览后导入；禁读锁将全链路物理屏蔽 RAG、会话与学案
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-muted hover:bg-surface hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {/* 1. D:\seu 迁入与导出 */}
          <section className="space-y-2.5 rounded-2xl border border-ink/10 bg-surface/45 p-3.5">
            <h4 className="text-xs font-semibold text-ink">
              1. D:\seu 一键迁入与兼容归档
            </h4>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".json,.md"
              onChange={(e) => void handleSelectFiles(e)}
              className="hidden"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-accent px-3 py-2 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-55"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>选择文件预览导入</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleExportSnapshot()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-ink/15 bg-canvas px-3 py-2 text-xs font-semibold text-ink hover:bg-surface disabled:opacity-55"
              >
                <Download className="h-3.5 w-3.5" />
                <span>导出兼容 Markdown</span>
              </button>
            </div>

            {preview && (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
                <p className="font-semibold">导入预览（确认后写入本地并入同步队列）：</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px]">
                  <li>state.json：{preview.hasState ? '已识别' : '未包含'}</li>
                  <li>PLAN_WEEK.md：{preview.hasWeekPlan ? '已识别' : '未包含'}</li>
                  <li>20_errors/*.md 错题：{preview.errorCount} 条</li>
                  {preview.skippedFiles.length > 0 && (
                    <li>忽略未识别文件：{preview.skippedFiles.join('、')}</li>
                  )}
                </ul>
                <div className="mt-2.5 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={
                      busy ||
                      (!preview.hasState &&
                        !preview.hasWeekPlan &&
                        preview.errorCount === 0)
                    }
                    onClick={() => void handleConfirmImport()}
                    className="rounded-lg bg-amber-600 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                  >
                    确认写入
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreview(null)}
                    className="rounded-lg border border-amber-500/30 bg-canvas px-2.5 py-1 text-xs text-amber-800 dark:text-amber-300"
                  >
                    取消
                  </button>
                </div>
              </div>
            )}

            {notice && (
              <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-[11px] text-emerald-800 dark:text-emerald-200">
                {notice}
              </p>
            )}
          </section>

          {/* 2. 考前禁读锁（全链路物理防漏） */}
          <section className="space-y-2.5 rounded-2xl border border-ink/10 bg-surface/45 p-3.5">
            <h4 className="text-xs font-semibold text-ink">
              2. 考前禁读卷物理锁（拦截 RAG、会话消息、错题与学案）
            </h4>
            <div className="flex flex-wrap gap-1.5">
              <input
                type="text"
                value={newLockKeyword}
                onChange={(e) => setNewLockKeyword(e.target.value)}
                placeholder="关键词或卷号（如 16-17-2 / EXAM_MATH）"
                className="min-w-[160px] flex-1 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
              />
              <input
                type="text"
                value={newLockLabel}
                onChange={(e) => setNewLockLabel(e.target.value)}
                placeholder="备注名（可选）"
                className="w-28 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
              />
              <input
                type="date"
                value={newLockUnlockDate}
                onChange={(e) => setNewLockUnlockDate(e.target.value)}
                title="自动解锁日期（选填）"
                className="rounded-xl border border-ink/15 bg-canvas px-2 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void handleAddLock()}
                className="inline-flex items-center gap-1 rounded-xl bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>加锁</span>
              </button>
            </div>

            {locks.length === 0 ? (
              <p className="text-[11px] text-muted">
                当前未设置考前禁读锁。
              </p>
            ) : (
              <div className="space-y-1.5">
                {locks.map((lock) => (
                  <div
                    key={lock.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-ink/10 bg-canvas px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-medium text-ink">
                        {lock.label}
                      </span>
                      <span className="ml-1.5 font-mono text-[10px] text-muted">
                        ({lock.targetId}
                        {lock.unlockAfterDate ? ` · ${lock.unlockAfterDate}后解锁` : ''})
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleToggleLock(lock.id)}
                        className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium ${
                          lock.locked
                            ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                            : 'bg-surface text-muted'
                        }`}
                      >
                        {lock.locked ? (
                          <>
                            <Lock className="h-3 w-3" />
                            <span>禁读中</span>
                          </>
                        ) : (
                          <>
                            <LockOpen className="h-3 w-3" />
                            <span>已解锁</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label="删除禁读锁"
                        onClick={() => void handleRemoveLock(lock.id)}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-lg text-muted hover:bg-rose-500/10 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
