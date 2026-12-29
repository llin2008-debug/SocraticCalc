import React, { useEffect, useRef, useState } from 'react';
import { Check, MessageSquare, Pencil, Plus, Trash2, X } from 'lucide-react';
import {
  loadSubjects,
  resolveSubjectMeta,
  UNCLASSIFIED_SUBJECT_ID
} from '../../lib/subjects/subjectStorage';
import { focusElementIfDesktop } from '../../lib/ui/mobileFocusGuard';
import type { SubjectType } from '../../types/rag';
import { SUBJECT_LABELS, type ChatSession } from './chatStorage';

export interface SessionDrawerProps {
  open: boolean;
  sessions: ChatSession[];
  activeSessionId: string;
  sendingSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  onCreateSession: (params: { title: string; subject: SubjectType }) => void;
  onRenameSession: (sessionId: string, newTitle: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onClose: () => void;
}

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  if (diffMs < 60_000) return '刚刚';
  if (diffMs < 3_600_000) return `${Math.max(1, Math.floor(diffMs / 60_000))} 分钟前`;
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const mins = String(date.getMinutes()).padStart(2, '0');
  return `${month}-${day} ${hours}:${mins}`;
}

export const SessionDrawer: React.FC<SessionDrawerProps> = ({
  open,
  sessions,
  activeSessionId,
  sendingSessionId,
  onSelectSession,
  onCreateSession,
  onRenameSession,
  onDeleteSession,
  onClose
}) => {
  const [newSubject, setNewSubject] = useState<SubjectType>('calculus');
  const [newTitle, setNewTitle] = useState('');
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [confirmDeleteSessionId, setConfirmDeleteSessionId] = useState<
    string | null
  >(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const confirmDeleteRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!editingSessionId) return;
    focusElementIfDesktop(renameInputRef.current, { preventScroll: true });
  }, [editingSessionId]);

  useEffect(() => {
    if (!open) {
      setEditingSessionId(null);
      setEditingTitle('');
      setConfirmDeleteSessionId(null);
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (confirmDeleteSessionId) {
          setConfirmDeleteSessionId(null);
          return;
        }
        if (editingSessionId) {
          setEditingSessionId(null);
          setEditingTitle('');
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmDeleteSessionId, editingSessionId, open, onClose]);

  useEffect(() => {
    if (!confirmDeleteSessionId) return;
    const handleOutside = (event: MouseEvent | TouchEvent) => {
      if (
        confirmDeleteRef.current &&
        !confirmDeleteRef.current.contains(event.target as Node)
      ) {
        setConfirmDeleteSessionId(null);
      }
    };
    const timer = window.setTimeout(() => {
      setConfirmDeleteSessionId(null);
    }, 6000);
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside, { passive: true });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [confirmDeleteSessionId]);

  if (!open) {
    return null;
  }

  const subjects = loadSubjects();
  const sortedSessions = [...sessions].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );

  const handleCreateSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    onCreateSession({
      title: newTitle.trim(),
      subject: newSubject
    });
    setNewTitle('');
    onClose();
  };

  const handleStartRename = (session: ChatSession) => {
    setEditingSessionId(session.id);
    setEditingTitle(session.title);
  };

  const handleCommitRename = (sessionId: string) => {
    const trimmed = editingTitle.trim();
    if (trimmed) {
      onRenameSession(sessionId, trimmed);
    }
    setEditingSessionId(null);
    setEditingTitle('');
  };

  const handleCancelRename = () => {
    setEditingSessionId(null);
    setEditingTitle('');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="session-drawer-title"
      className="sc-modal-backdrop fixed inset-0 z-40 flex items-end justify-center bg-black/45 backdrop-blur-[1px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="sc-modal-panel flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-ink/15 bg-frame text-ink shadow-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏 */}
        <div className="flex shrink-0 items-center justify-between border-b border-ink/10 bg-canvas px-4 py-3">
          <div className="min-w-0">
            <h2
              id="session-drawer-title"
              className="truncate text-base font-semibold text-ink"
            >
              主题会话管理
            </h2>
            <p className="text-[11px] text-muted">
              按知识点分主题保存，支持双学科独立引导上下文
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭会话抽屉"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-muted transition-colors hover:bg-ink/5 hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 主体区域 */}
        <div className="flex-1 space-y-3.5 overflow-y-auto px-3.5 py-3.5 sm:px-4 sm:py-4">
          {/* 新建会话表单 */}
          <form
            onSubmit={handleCreateSubmit}
            className="rounded-2xl border border-ink/10 bg-canvas p-3.5 shadow-sm"
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
              <Plus className="h-4 w-4 text-accent" />
              <span>新建解题主题</span>
            </div>

            <div className="mt-2.5 grid grid-cols-2 gap-2">
              {(['calculus', 'linalg'] as SubjectType[]).map((subjectKey) => {
                const isSelected = newSubject === subjectKey;
                return (
                  <button
                    key={subjectKey}
                    type="button"
                    onClick={() => setNewSubject(subjectKey)}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-all ${
                      isSelected
                        ? 'border-accent bg-accent-soft text-accent ring-1 ring-accent/25'
                        : 'border-ink/15 bg-surface/60 text-muted hover:bg-surface hover:text-ink'
                    }`}
                  >
                    {SUBJECT_LABELS[subjectKey].full}
                  </button>
                );
              })}
            </div>

            <div className="mt-2.5 flex items-center gap-2">
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                maxLength={40}
                placeholder={
                  newSubject === 'calculus'
                    ? '主题名（选填，如：分部积分 / 洛必达极限）'
                    : '主题名（选填，如：实对称对角化 / 矩阵证明）'
                }
                className="min-w-0 flex-1 rounded-xl border border-ink/15 bg-surface/70 px-3 py-2 text-xs text-ink placeholder:text-muted/70 focus:border-accent focus:bg-canvas focus:outline-none focus:ring-2 focus:ring-accent/15 sm:text-sm"
              />
              <button
                type="submit"
                className="shrink-0 rounded-xl bg-accent px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover sm:text-sm"
              >
                新建
              </button>
            </div>
          </form>

          {/* 历史会话列表 */}
          <section className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-semibold text-ink/85">
                全部会话（{sortedSessions.length}）
              </span>
              <span className="text-[11px] text-muted">仅保存在本机浏览器</span>
            </div>

            <div className="space-y-2">
              {sortedSessions.map((session) => {
                const isActive = session.id === activeSessionId;
                const isGenerating = session.id === sendingSessionId;
                const isEditing = session.id === editingSessionId;
                const isConfirmingDelete = confirmDeleteSessionId === session.id;
                const isFinished = session.messages.some(
                  (m) => m.role === 'assistant' && m.readyForQuiz
                );
                const subjectMeta = resolveSubjectMeta(
                  subjects,
                  session.subjectId,
                  session.subject
                );
                const badgeClass =
                  subjectMeta.id === UNCLASSIFIED_SUBJECT_ID
                    ? 'bg-surface/90 text-muted ring-1 ring-inset ring-ink/15'
                    : subjectMeta.id === 'calculus'
                      ? 'bg-accent-soft text-accent ring-1 ring-inset ring-accent/25'
                      : 'bg-surface text-ink/80 ring-1 ring-inset ring-ink/15';
                if (isConfirmingDelete) {
                  return (
                    <div
                      key={session.id}
                      ref={confirmDeleteRef}
                      data-drawer-delete-confirm={session.id}
                      role="alertdialog"
                      aria-label={`确认删除会话：${session.title}`}
                      className="space-y-2 rounded-2xl border border-rose-500/35 bg-rose-500/[0.06] p-3"
                    >
                      <p className="truncate text-xs font-medium text-ink">
                        确认删除「{session.title}」？
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteSessionId(null)}
                          className="sc-pressable inline-flex min-h-[32px] items-center justify-center rounded-xl border border-ink/15 bg-canvas px-3 text-xs font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteSessionId(null);
                            onDeleteSession(session.id);
                          }}
                          className="sc-pressable inline-flex min-h-[32px] items-center justify-center rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-rose-700"
                        >
                          确认删除
                        </button>
                      </div>
                    </div>
                  );
                }
                return (
                  <div
                    key={session.id}
                    className={`flex items-center gap-2 rounded-2xl border p-2.5 transition-all ${
                      isActive
                        ? 'border-accent/70 bg-accent-soft/55 shadow-sm'
                        : 'border-ink/10 bg-canvas hover:border-ink/25'
                    }`}
                  >
                    {isEditing ? (
                      <form
                        onSubmit={(event) => {
                          event.preventDefault();
                          handleCommitRename(session.id);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-1.5"
                      >
                        <span
                          className={`inline-flex shrink-0 items-center rounded-lg px-2 py-0.5 text-[11px] font-semibold ${badgeClass}`}
                        >
                          {subjectMeta.shortName}
                        </span>
                        <input
                          ref={renameInputRef}
                          type="text"
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.stopPropagation();
                              handleCancelRename();
                            }
                          }}
                          maxLength={40}
                          aria-label="编辑会话标题"
                          className="min-w-0 flex-1 rounded-xl border border-accent/40 bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 sm:text-sm"
                        />
                        <button
                          type="submit"
                          aria-label="保存重命名"
                          title="保存标题"
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent text-white transition-colors hover:bg-accent-hover"
                        >
                          <Check className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          aria-label="取消重命名"
                          title="取消"
                          onClick={handleCancelRename}
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-muted transition-colors hover:bg-ink/5 hover:text-ink"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectSession(session.id);
                            onClose();
                          }}
                          className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                        >
                          <span
                            className={`mt-0.5 inline-flex shrink-0 items-center rounded-lg px-2 py-0.5 text-[11px] font-semibold ${badgeClass}`}
                          >
                            {subjectMeta.shortName}
                          </span>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <p className="truncate text-xs font-semibold text-ink sm:text-sm">
                                {session.title}
                              </p>
                              {isActive && (
                                <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
                              )}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted">
                              <span className="inline-flex items-center gap-1">
                                <MessageSquare className="h-3 w-3 text-muted" />
                                {session.messages.length} 条消息
                              </span>
                              <span>{formatShortTime(session.updatedAt)}</span>
                              {isGenerating && (
                                <span className="font-medium text-accent">生成中…</span>
                              )}
                              {isFinished && !isGenerating && (
                                <span className="font-medium text-emerald-600 dark:text-emerald-400">引导完成</span>
                              )}
                            </div>
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            aria-label={`重命名会话：${session.title}`}
                            title="重命名会话"
                            onClick={() => handleStartRename(session)}
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-muted transition-colors hover:bg-accent-soft hover:text-accent"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={`删除会话：${session.title}`}
                            title="删除会话"
                            onClick={() => {
                              setEditingSessionId(null);
                              setConfirmDeleteSessionId(session.id);
                            }}
                            className="sc-pressable inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-muted transition-colors hover:bg-rose-500/15 hover:text-rose-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        {/* 底栏安全区 */}
        <div className="safe-bottom flex shrink-0 justify-end border-t border-ink/10 bg-canvas px-4 pt-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-ink/15 bg-surface px-4 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-ink/5"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
};
