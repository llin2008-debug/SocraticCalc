import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createChatSession,
  loadChatSessionsAsync,
  saveChatSessionsAsync,
  type ChatSession
} from '../components/chat/chatStorage';
import {
  dedupeEmptySessionsOnStartup,
  findReusableEmptySession
} from '../lib/session/emptySession';
import type { SubjectType } from '../types/rag';

export interface CreateSessionParams {
  title?: string;
  subject?: SubjectType;
  subjectId?: string;
  sessionKind?: 'study' | 'creator';
  examSetId?: string;
  questionId?: string;
}

export interface UseChatSessionsResult {
  isHydrated: boolean;
  sessions: ChatSession[];
  activeSessionId: string;
  activeSession: ChatSession | null;
  storageWarning: string | null;
  setSessions: React.Dispatch<React.SetStateAction<ChatSession[]>>;
  setActiveSessionId: React.Dispatch<React.SetStateAction<string>>;
  createSession: (params?: CreateSessionParams) => ChatSession;
  renameSession: (sessionId: string, nextRawTitle: string) => void;
  toggleArchiveSession: (sessionId: string) => void;
  updateSessionSubject: (
    sessionId: string,
    subjectId: string,
    baseSubject: SubjectType
  ) => void;
  deleteSession: (deletedId: string) => void;
  dismissStorageWarning: () => void;
}

function isPlainNewChatParams(params?: CreateSessionParams): boolean {
  if (!params) return true;
  return (
    !params.title?.trim() &&
    params.subject === undefined &&
    !params.subjectId?.trim() &&
    params.sessionKind !== 'creator' &&
    !params.examSetId?.trim() &&
    !params.questionId?.trim()
  );
}

/**
 * 全应用统一的会话状态单一数据源：
 * - 强制等待 Dexie 水合完成才允许写回，避免空白默认会话覆盖历史数据
 * - 启动时自动清理重复的 0 消息空「新对话」并持久化
 * - 点击「+ 新建对话」优先复用已有空会话，防止连点堆满空壳
 */
export function useChatSessions(storageRevision = 0): UseChatSessionsResult {
  const [isHydrated, setIsHydrated] = useState(false);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [storageWarning, setStorageWarning] = useState<string | null>(null);

  const skipNextPersistRef = useRef(false);
  const activeSessionIdRef = useRef(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;

  useEffect(() => {
    let cancelled = false;
    setIsHydrated(false);

    void loadChatSessionsAsync().then((loaded) => {
      if (cancelled) return;
      const deduped = dedupeEmptySessionsOnStartup(
        loaded.sessions,
        loaded.activeSessionId
      );
      // 若启动清理了多余空会话，允许下一次持久化立即落盘同步清理 Dexie
      skipNextPersistRef.current = deduped.removedIds.length === 0;
      sessionsRef.current = deduped.sessions;
      activeSessionIdRef.current = deduped.activeSessionId;
      setSessions(deduped.sessions);
      setActiveSessionId(deduped.activeSessionId);
      setIsHydrated(true);
    });

    return () => {
      cancelled = true;
    };
  }, [storageRevision]);

  const activeSession = useMemo(() => {
    if (sessions.length === 0) return null;
    return sessions.find((s) => s.id === activeSessionId) ?? sessions[0];
  }, [sessions, activeSessionId]);

  useEffect(() => {
    if (!isHydrated || sessions.length === 0 || !activeSession) {
      return;
    }
    if (skipNextPersistRef.current) {
      skipNextPersistRef.current = false;
      return;
    }
    let cancelled = false;
    void saveChatSessionsAsync(sessions, activeSession.id).then((result) => {
      if (cancelled) return;
      if (result.evictedOldImages) {
        setStorageWarning(
          result.errorMessage ??
            '本地存储空间接近上限，已自动清理早期历史附图以完整保留全部对话文字。'
        );
      } else if (!result.ok && result.errorMessage) {
        setStorageWarning(result.errorMessage);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isHydrated, sessions, activeSession]);

  const createSession = useCallback(
    (params?: CreateSessionParams): ChatSession => {
      if (isPlainNewChatParams(params)) {
        const reusable = findReusableEmptySession(
          sessionsRef.current,
          activeSessionIdRef.current
        );
        if (reusable) {
          activeSessionIdRef.current = reusable.id;
          setActiveSessionId(reusable.id);
          return reusable;
        }

        const created = createChatSession(params);
        setSessions((prev) => {
          const existing = findReusableEmptySession(
            prev,
            activeSessionIdRef.current
          );
          if (existing) {
            activeSessionIdRef.current = existing.id;
            setActiveSessionId(existing.id);
            return prev;
          }
          const next = [created, ...prev];
          sessionsRef.current = next;
          return next;
        });
        activeSessionIdRef.current = created.id;
        setActiveSessionId(created.id);
        return created;
      }

      const created = createChatSession(params);
      setSessions((prev) => {
        const next = [created, ...prev];
        sessionsRef.current = next;
        return next;
      });
      activeSessionIdRef.current = created.id;
      setActiveSessionId(created.id);
      return created;
    },
    []
  );

  const renameSession = useCallback(
    (sessionId: string, nextRawTitle: string) => {
      const cleaned = Array.from(nextRawTitle.trim()).slice(0, 40).join('');
      if (!cleaned) return;
      setSessions((prev) =>
        prev.map((session) =>
          session.id === sessionId ? { ...session, title: cleaned } : session
        )
      );
    },
    []
  );

  const toggleArchiveSession = useCallback((sessionId: string) => {
    const currentActiveId = activeSessionIdRef.current;
    setSessions((prev) => {
      const target = prev.find((s) => s.id === sessionId);
      if (!target) return prev;
      const nextArchived = !target.archived;
      const nextList = prev.map((s) =>
        s.id === sessionId
          ? { ...s, archived: nextArchived ? true : undefined }
          : s
      );
      if (nextArchived && currentActiveId === sessionId) {
        const visibleRemaining = nextList
          .filter((s) => !s.archived)
          .sort(
            (a, b) =>
              new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
          );
        if (visibleRemaining.length > 0) {
          setActiveSessionId(visibleRemaining[0].id);
        }
      }
      return nextList;
    });
  }, []);

  const updateSessionSubject = useCallback(
    (sessionId: string, subjectId: string, baseSubject: SubjectType) => {
      setSessions((prev) =>
        prev.map((session) =>
          session.id === sessionId
            ? {
                ...session,
                subject: baseSubject,
                subjectId
              }
            : session
        )
      );
    },
    []
  );

  const deleteSession = useCallback((deletedId: string) => {
    const currentActiveId = activeSessionIdRef.current;
    setSessions((prev) => {
      const remaining = prev.filter((session) => session.id !== deletedId);
      if (remaining.length === 0) {
        const replacement = createChatSession();
        sessionsRef.current = [replacement];
        activeSessionIdRef.current = replacement.id;
        setActiveSessionId(replacement.id);
        return [replacement];
      }
      if (currentActiveId === deletedId) {
        const sorted = [...remaining].sort(
          (a, b) =>
            new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
        );
        activeSessionIdRef.current = sorted[0].id;
        setActiveSessionId(sorted[0].id);
      }
      sessionsRef.current = remaining;
      return remaining;
    });
  }, []);

  const dismissStorageWarning = useCallback(() => {
    setStorageWarning(null);
  }, []);

  return {
    isHydrated,
    sessions,
    activeSessionId,
    activeSession,
    storageWarning,
    setSessions,
    setActiveSessionId,
    createSession,
    renameSession,
    toggleArchiveSession,
    updateSessionSubject,
    deleteSession,
    dismissStorageWarning
  };
}
