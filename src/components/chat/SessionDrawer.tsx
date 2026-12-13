import React, { useEffect, useState } from 'react';
import { Check, MessageSquare, Pencil, Plus, Trash2, X } from 'lucide-react';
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

  useEffect(() => {
    if (!open) {
      setEditingSessionId(null);
      setEditingTitle('');
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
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
  }, [editingSessionId, open, onClose]);

  if (!open) {
    return null;
  }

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
      className="fixed inset-0 z-40 flex items-end justify-center bg-slate-900/40 backdrop-blur-[1px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-slate-200/80 bg-slate-50 shadow-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏 */}
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200/80 bg-white px-4 py-3">
          <div className="min-w-0">
            <h2
              id="session-drawer-title"
              className="truncate text-base font-semibold text-slate-900"
            >
              主题会话管理
            </h2>
            <p className="text-[11px] text-slate-500">
              按知识点分主题保存，支持双学科独立引导上下文
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭会话抽屉"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 主体区域 */}
        <div className="flex-1 space-y-3.5 overflow-y-auto px-3.5 py-3.5 sm:px-4 sm:py-4">
          {/* 新建会话表单 */}
          <form
            onSubmit={handleCreateSubmit}
            className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-sm"
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <Plus className="h-4 w-4 text-indigo-600" />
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
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-700 ring-1 ring-indigo-600/20'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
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
                className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-600/15 sm:text-sm"
              />
              <button
                type="submit"
                className="shrink-0 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 sm:text-sm"
              >
                新建
              </button>
            </div>
          </form>

          {/* 历史会话列表 */}
          <section className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-semibold text-slate-700">
                全部会话（{sortedSessions.length}）
              </span>
              <span className="text-[11px] text-slate-400">仅保存在本机浏览器</span>
            </div>

            <div className="space-y-2">
              {sortedSessions.map((session) => {
                const isActive = session.id === activeSessionId;
                const isGenerating = session.id === sendingSessionId;
                const isEditing = session.id === editingSessionId;
                const isFinished = session.messages.some(
                  (m) => m.role === 'assistant' && m.readyForQuiz
                );
                return (
                  <div
                    key={session.id}
                    className={`flex items-center gap-2 rounded-2xl border p-2.5 transition-all ${
                      isActive
                        ? 'border-indigo-600/80 bg-indigo-50/50 shadow-sm'
                        : 'border-slate-200/80 bg-white hover:border-slate-300'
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
                          className={`inline-flex shrink-0 items-center rounded-lg px-2 py-0.5 text-[11px] font-semibold ${
                            session.subject === 'calculus'
                              ? 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-200/80'
                              : 'bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200/80'
                          }`}
                        >
                          {SUBJECT_LABELS[session.subject].short}
                        </span>
                        <input
                          type="text"
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.stopPropagation();
                              handleCancelRename();
                            }
                          }}
                          autoFocus
                          maxLength={40}
                          aria-label="编辑会话标题"
                          className="min-w-0 flex-1 rounded-xl border border-indigo-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/15 sm:text-sm"
                        />
                        <button
                          type="submit"
                          aria-label="保存重命名"
                          title="保存标题"
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white transition-colors hover:bg-indigo-700"
                        >
                          <Check className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          aria-label="取消重命名"
                          title="取消"
                          onClick={handleCancelRename}
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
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
                            className={`mt-0.5 inline-flex shrink-0 items-center rounded-lg px-2 py-0.5 text-[11px] font-semibold ${
                              session.subject === 'calculus'
                                ? 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-200/80'
                                : 'bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200/80'
                            }`}
                          >
                            {SUBJECT_LABELS[session.subject].short}
                          </span>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <p className="truncate text-xs font-semibold text-slate-900 sm:text-sm">
                                {session.title}
                              </p>
                              {isActive && (
                                <Check className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                              )}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                              <span className="inline-flex items-center gap-1">
                                <MessageSquare className="h-3 w-3 text-slate-400" />
                                {session.messages.length} 条消息
                              </span>
                              <span>{formatShortTime(session.updatedAt)}</span>
                              {isGenerating && (
                                <span className="font-medium text-indigo-600">生成中…</span>
                              )}
                              {isFinished && !isGenerating && (
                                <span className="font-medium text-emerald-600">引导完成</span>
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
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-indigo-50 hover:text-indigo-600"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={`删除会话：${session.title}`}
                            title="删除会话"
                            onClick={() => onDeleteSession(session.id)}
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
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
        <div className="safe-bottom flex shrink-0 justify-end border-t border-slate-200/80 bg-white px-4 pt-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-200 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
};
