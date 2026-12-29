import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  Folder,
  FolderPlus,
  MessageSquare,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightOpen,
  Plus,
  RefreshCw,
  Settings,
  Trash2,
  X
} from 'lucide-react';
import { BrandLogo } from '../BrandLogo';
import type { ExamSetWithStats } from '../../types/examSet';
import type {
  SessionGroupBy,
  SessionSortBy,
  SubjectDefinition
} from '../../types/subject';
import type { SyncStatusKind } from '../../types/sync';
import {
  resolveSubjectMeta,
  UNCLASSIFIED_SUBJECT_ID,
  UNCLASSIFIED_SUBJECT_META
} from '../../lib/subjects/subjectStorage';
import {
  DEFAULT_UNCLASSIFIED_TITLE,
  type ChatSession
} from '../chat/chatStorage';
import { FilterSortPopover } from '../common/FilterSortPopover';

export type AppSidebarTabId =
  | 'home'
  | 'agent'
  | 'plan'
  | 'chat'
  | 'notebook'
  | 'rag'
  | 'flashcards'
  | 'memory'
  | 'studio';

export interface AppSidebarNavItem {
  id: AppSidebarTabId;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  group: 'primary' | 'secondary';
  description?: string;
  badgeCount?: number;
}

export interface AppSidebarProps {
  variant: 'desktop' | 'drawer';
  collapsed: boolean;
  activeTab: AppSidebarTabId;
  visibleTabs: AppSidebarNavItem[];
  sessions: ChatSession[];
  activeSessionId: string;
  sendingSessionId: string | null;
  subjects: ReadonlyArray<SubjectDefinition>;
  examSets?: ExamSetWithStats[];
  personalizationOpen: boolean;
  personalAgentDrawerOpen?: boolean;
  personalAgentHasAlert?: boolean;
  syncStatus?: SyncStatusKind;
  syncPendingCount?: number;
  syncLastSyncedAt?: string;
  syncLastError?: string | null;
  syncIsOnline?: boolean;
  onTriggerSyncNow?: () => void;
  onOpenSyncSettings?: () => void;
  onToggleCollapse: () => void;
  onCloseDrawer?: () => void;
  onSelectTab: (tab: AppSidebarTabId) => void;
  onCreateSession: () => void;
  onOpenPersonalAgentDrawer?: () => void;
  onSelectSession: (sessionId: string) => void;
  onToggleArchiveSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onOpenNewSubject: () => void;
  onSelectExamSet?: (examSetId: string) => void;
  onTogglePersonalization: () => void;
  onOpenSettings: () => void;
}

function formatRelativeCompact(iso: string): string {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}分`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}时`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}天`;
  return `${Math.floor(diffDay / 30)}月`;
}

function getTimeBucketLabel(iso: string): string {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '更早';
  const diffDays = (Date.now() - ts) / (24 * 60 * 60 * 1000);
  if (diffDays < 1) return '今天';
  if (diffDays < 7) return '近 7 天';
  return '更早';
}

export const AppSidebar: React.FC<AppSidebarProps> = ({
  variant,
  collapsed,
  activeTab,
  visibleTabs,
  sessions,
  activeSessionId,
  sendingSessionId,
  subjects,
  personalizationOpen,
  personalAgentDrawerOpen = false,
  personalAgentHasAlert = false,
  syncStatus = 'disabled',
  syncPendingCount = 0,
  syncLastSyncedAt,
  syncLastError = null,
  syncIsOnline = true,
  onTriggerSyncNow,
  onOpenSyncSettings,
  onToggleCollapse,
  onCloseDrawer,
  onSelectTab,
  onCreateSession,
  onOpenPersonalAgentDrawer,
  onSelectSession,
  onToggleArchiveSession,
  onDeleteSession,
  onOpenNewSubject,
  onTogglePersonalization,
  onOpenSettings
}) => {
  const isCollapsed = variant === 'desktop' && collapsed;

  const [groupBy, setGroupBy] = useState<SessionGroupBy>('subject');
  const [sortBy, setSortBy] = useState<SessionSortBy>('updatedAt');
  const [archivedOnly, setArchivedOnly] = useState(false);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('all');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(
    {}
  );
  const [syncPopoverOpen, setSyncPopoverOpen] = useState(false);
  const [confirmDeleteSessionId, setConfirmDeleteSessionId] = useState<
    string | null
  >(null);
  const syncPopoverContainerRef = useRef<HTMLDivElement | null>(null);
  const confirmDeleteRowRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!confirmDeleteSessionId) return;
    const exists = sessions.some((s) => s.id === confirmDeleteSessionId);
    if (!exists) {
      setConfirmDeleteSessionId(null);
    }
  }, [confirmDeleteSessionId, sessions]);

  useEffect(() => {
    setConfirmDeleteSessionId(null);
  }, [activeSessionId, activeTab, archivedOnly, selectedSubjectId]);

  useEffect(() => {
    if (!confirmDeleteSessionId) return;
    const handleOutside = (event: MouseEvent | TouchEvent) => {
      if (
        confirmDeleteRowRef.current &&
        !confirmDeleteRowRef.current.contains(event.target as Node)
      ) {
        setConfirmDeleteSessionId(null);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setConfirmDeleteSessionId(null);
      }
    };
    const timer = window.setTimeout(() => {
      setConfirmDeleteSessionId(null);
    }, 6000);
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside, { passive: true });
    window.addEventListener('keydown', handleKey);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [confirmDeleteSessionId]);

  useEffect(() => {
    if (!syncPopoverOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (
        syncPopoverContainerRef.current &&
        !syncPopoverContainerRef.current.contains(event.target as Node)
      ) {
        setSyncPopoverOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSyncPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [syncPopoverOpen]);

  const formatSyncTimeLabel = (iso?: string): string => {
    if (!iso) return '尚未完成同步';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace('T', ' ');
    return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  const archivedCount = useMemo(
    () => sessions.filter((s) => s.archived).length,
    [sessions]
  );

  const filteredAndSortedSessions = useMemo(() => {
    const filtered = sessions.filter((session) => {
      if (archivedOnly ? !session.archived : Boolean(session.archived)) {
        return false;
      }
      // 自动隐藏未曾发送消息的闲置空「新对话」，避免侧栏杂乱（当前正停留在其中时保留可见）
      const isIdleBlankSession =
        !archivedOnly &&
        session.messages.length === 0 &&
        session.title === DEFAULT_UNCLASSIFIED_TITLE &&
        !(activeTab === 'chat' && session.id === activeSessionId);
      if (isIdleBlankSession) {
        return false;
      }
      if (selectedSubjectId !== 'all') {
        const meta = resolveSubjectMeta(
          subjects,
          session.subjectId,
          session.subject
        );
        if (meta.id !== selectedSubjectId) return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      const aTime = new Date(
        sortBy === 'createdAt' ? a.createdAt : a.updatedAt
      ).getTime();
      const bTime = new Date(
        sortBy === 'createdAt' ? b.createdAt : b.updatedAt
      ).getTime();
      return (Number.isNaN(bTime) ? 0 : bTime) - (Number.isNaN(aTime) ? 0 : aTime);
    });
  }, [activeSessionId, activeTab, archivedOnly, selectedSubjectId, sessions, sortBy, subjects]);

  const groupedSessions = useMemo(() => {
    if (groupBy === 'none') {
      return [{ key: 'all', label: '全部会话', items: filteredAndSortedSessions }];
    }

    if (groupBy === 'time') {
      const buckets: Record<string, ChatSession[]> = {
        今天: [],
        '近 7 天': [],
        更早: []
      };
      for (const s of filteredAndSortedSessions) {
        const key = getTimeBucketLabel(
          sortBy === 'createdAt' ? s.createdAt : s.updatedAt
        );
        buckets[key].push(s);
      }
      return (['今天', '近 7 天', '更早'] as const)
        .filter((k) => buckets[k].length > 0)
        .map((k) => ({ key: k, label: k, items: buckets[k] }));
    }

    // 按学科目录分组（展示所有有会话的学科，或当前显式筛选的学科）
    const bySubj = new Map<string, { label: string; items: ChatSession[] }>();
    for (const s of filteredAndSortedSessions) {
      const meta = resolveSubjectMeta(subjects, s.subjectId, s.subject);
      const entry = bySubj.get(meta.id) ?? { label: meta.name, items: [] };
      entry.items.push(s);
      bySubj.set(meta.id, entry);
    }

    const ordered: Array<{ key: string; label: string; items: ChatSession[] }> = [];
    const unclassifiedGroup = bySubj.get(UNCLASSIFIED_SUBJECT_ID);
    if (unclassifiedGroup && unclassifiedGroup.items.length > 0) {
      ordered.push({
        key: UNCLASSIFIED_SUBJECT_ID,
        label: unclassifiedGroup.label,
        items: unclassifiedGroup.items
      });
    }
    for (const subj of subjects) {
      const found = bySubj.get(subj.id);
      if (found && found.items.length > 0) {
        ordered.push({ key: subj.id, label: found.label, items: found.items });
      }
    }
    return ordered;
  }, [filteredAndSortedSessions, groupBy, sortBy, subjects]);

  const filterSubjects = useMemo(() => {
    const hasUnclassified = sessions.some(
      (s) => s.subjectId === UNCLASSIFIED_SUBJECT_ID
    );
    if (hasUnclassified || selectedSubjectId === UNCLASSIFIED_SUBJECT_ID) {
      return [UNCLASSIFIED_SUBJECT_META, ...subjects];
    }
    return subjects;
  }, [selectedSubjectId, sessions, subjects]);

  const renderSessionRow = (session: ChatSession) => {
    const isSelected = activeTab === 'chat' && session.id === activeSessionId;
    const isGenerating = session.id === sendingSessionId;
    const isConfirmingDelete = confirmDeleteSessionId === session.id;
    const timeStr = formatRelativeCompact(
      sortBy === 'createdAt' ? session.createdAt : session.updatedAt
    );

    if (isConfirmingDelete) {
      return (
        <div
          key={session.id}
          ref={confirmDeleteRowRef}
          data-session-row={session.id}
          data-session-delete-confirm={session.id}
          role="alertdialog"
          aria-label={`确认删除会话：${session.title}`}
          className="space-y-1.5 rounded-xl border border-rose-500/35 bg-rose-500/[0.06] p-2"
        >
          <p className="truncate text-[11px] font-medium text-ink">
            确认删除「{session.title}」？
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              data-session-delete-cancel={session.id}
              onClick={(e) => {
                e.stopPropagation();
                setConfirmDeleteSessionId(null);
              }}
              className="sc-pressable inline-flex min-h-[30px] items-center justify-center rounded-lg border border-ink/15 bg-canvas px-2 text-[11px] font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
            >
              取消
            </button>
            <button
              type="button"
              data-session-delete-accept={session.id}
              onClick={(e) => {
                e.stopPropagation();
                setConfirmDeleteSessionId(null);
                onDeleteSession(session.id);
              }}
              className="sc-pressable inline-flex min-h-[30px] items-center justify-center rounded-lg bg-rose-600 px-2 text-[11px] font-semibold text-white transition-colors hover:bg-rose-700"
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
        data-session-row={session.id}
        data-session-archived={session.archived ? 'true' : 'false'}
        className={`group flex items-center gap-0.5 rounded-xl px-1.5 py-1 transition-colors ${
          isSelected
            ? 'bg-canvas/95 shadow-sm ring-1 ring-ink/10'
            : 'hover:bg-canvas/65'
        }`}
      >
        <button
          type="button"
          data-sidebar-session={session.id}
          onClick={() => onSelectSession(session.id)}
          className="flex min-w-0 flex-1 items-center gap-1.5 px-1 py-0.5 text-left"
          title={session.title}
        >
          <MessageSquare
            className={`h-3 w-3 shrink-0 ${
              isSelected ? 'text-accent' : 'text-muted'
            }`}
          />
          <span
            className={`min-w-0 flex-1 truncate text-[11px] ${
              isSelected
                ? 'font-semibold text-accent'
                : 'font-medium text-ink/85'
            }`}
          >
            {session.title}
          </span>
          {isGenerating ? (
            <span
              aria-label="生成中"
              className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-accent"
            />
          ) : (
            timeStr && (
              <span className="shrink-0 font-mono text-[9px] text-muted/80 group-hover:hidden">
                {timeStr}
              </span>
            )
          )}
        </button>

        <button
          type="button"
          data-archive-session-btn={session.id}
          aria-label={
            session.archived
              ? `取消归档：${session.title}`
              : `归档会话：${session.title}`
          }
          title={session.archived ? '取消归档' : '归档'}
          onClick={(e) => {
            e.stopPropagation();
            onToggleArchiveSession(session.id);
          }}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-muted opacity-65 transition-all hover:bg-accent-soft hover:text-accent focus:opacity-100 lg:opacity-0 lg:group-hover:opacity-100"
        >
          {session.archived ? (
            <ArchiveRestore className="h-3 w-3" />
          ) : (
            <Archive className="h-3 w-3" />
          )}
        </button>

        <button
          type="button"
          data-delete-session-btn={session.id}
          aria-label={`删除会话：${session.title}`}
          title="删除会话"
          onClick={(e) => {
            e.stopPropagation();
            setConfirmDeleteSessionId(session.id);
          }}
          className="sc-pressable inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-muted opacity-65 transition-all hover:bg-rose-500/15 hover:text-rose-600 focus:opacity-100 lg:opacity-0 lg:group-hover:opacity-100 dark:hover:text-rose-400"
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </div>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-frame text-ink select-none">
      {/* 顶部区：极简品牌（无副标题）+ 全局唯一新建对话 + 6 项主导航 */}
      <div
        className={`shrink-0 space-y-2.5 ${
          isCollapsed ? 'px-2 pt-3 pb-2' : 'px-3 pt-3 pb-2.5'
        }`}
      >
        {isCollapsed ? (
          <div className="flex flex-col items-center gap-2">
            <BrandLogo size={36} title="SocraticCalc" />
            <button
              type="button"
              data-sidebar-toggle="true"
              aria-label="展开侧边栏"
              title="展开侧边栏"
              onClick={onToggleCollapse}
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-muted transition-colors hover:bg-canvas/70 hover:text-ink"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <BrandLogo size={32} title="SocraticCalc" />
              <h1
                data-brand-title="true"
                className="truncate text-sm font-bold tracking-tight text-ink"
              >
                SocraticCalc
              </h1>
            </div>

            {variant === 'desktop' ? (
              <button
                type="button"
                data-sidebar-toggle="true"
                aria-label="折叠侧边栏"
                title="折叠侧边栏"
                onClick={onToggleCollapse}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-canvas/75 hover:text-ink"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                aria-label="关闭侧边栏"
                onClick={onCloseDrawer}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-canvas/75 hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        )}

        {/* 全局唯一「+ 新建对话」完整按钮（恢复清爽单键，Agent 已升格为一级菜单） */}
        <button
          type="button"
          data-sidebar-new-chat="true"
          onClick={onCreateSession}
          title="新建对话"
          aria-label="新建对话"
          className={`flex items-center rounded-xl border border-border bg-canvas/85 font-medium text-ink shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all hover:border-accent/35 hover:bg-canvas ${
            isCollapsed
              ? 'mx-auto h-9 w-9 justify-center p-0'
              : 'w-full justify-start gap-2 px-2.5 py-2 text-xs'
          }`}
        >
          <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
            <Plus className="h-3.5 w-3.5" />
          </span>
          {!isCollapsed && <span className="truncate">新建对话</span>}
        </button>

        {/* 主功能导航（7 个一级入口平铺并列；Agent 行支持直进双栏工作台 + 悬浮右侧抽屉快捷钮） */}
        <nav aria-label="主功能导航" data-sidebar-flat-nav="true" className="space-y-0.5">
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const isAgentTab = tab.id === 'agent';
            const isActive = activeTab === tab.id;
            const hasBadge = Boolean(tab.badgeCount && tab.badgeCount > 0);
            const showAgentDot =
              isAgentTab &&
              personalAgentHasAlert &&
              !isActive &&
              !personalAgentDrawerOpen;
            const showAgentDrawerBtn =
              isAgentTab &&
              !isCollapsed &&
              !isActive &&
              Boolean(onOpenPersonalAgentDrawer);

            if (showAgentDrawerBtn) {
              return (
                <div key={tab.id} className="group relative flex items-center">
                  <button
                    type="button"
                    data-nav-tab={tab.id}
                    title={tab.description}
                    aria-label={tab.label}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => onSelectTab(tab.id)}
                    className={`relative flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-xs transition-all ${
                      personalAgentDrawerOpen
                        ? 'bg-canvas/80 pr-8 font-semibold text-ink ring-1 ring-ink/[0.06]'
                        : 'font-medium text-ink/75 hover:bg-canvas/60 hover:text-ink group-hover:pr-8'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          personalAgentDrawerOpen ? 'text-accent' : 'text-muted'
                        }`}
                      />
                      <span className="truncate">{tab.label}</span>
                    </span>
                    {showAgentDot && (
                      <span
                        data-agent-alert-dot="true"
                        aria-hidden="true"
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500 transition-opacity group-hover:opacity-0"
                      />
                    )}
                  </button>

                  <button
                    type="button"
                    data-agent-drawer-btn="true"
                    title="右侧抽屉打开 (Ctrl+K)"
                    aria-label="在右侧抽屉打开 Agent"
                    aria-pressed={personalAgentDrawerOpen}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenPersonalAgentDrawer?.();
                    }}
                    className={`absolute right-1 inline-flex h-6 w-6 items-center justify-center rounded-lg transition-all ${
                      personalAgentDrawerOpen
                        ? 'bg-accent-soft text-accent opacity-100'
                        : 'text-muted opacity-0 hover:bg-canvas hover:text-accent focus:opacity-100 group-hover:opacity-100'
                    }`}
                  >
                    <PanelRightOpen className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            }

            return (
              <button
                key={tab.id}
                type="button"
                data-nav-tab={tab.id}
                title={
                  tab.description
                    ? isCollapsed
                      ? `${tab.label}：${tab.description}`
                      : tab.description
                    : isCollapsed
                      ? tab.label
                      : undefined
                }
                aria-label={tab.label}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onSelectTab(tab.id)}
                className={`relative flex items-center rounded-xl text-xs transition-all ${
                  isCollapsed
                    ? 'mx-auto h-9 w-9 justify-center p-0'
                    : 'w-full justify-between gap-2 px-2.5 py-1.5'
                } ${
                  isActive
                    ? 'bg-canvas font-semibold text-ink shadow-sm ring-1 ring-ink/[0.07]'
                    : 'font-medium text-ink/75 hover:bg-canvas/60 hover:text-ink'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isActive ? 'text-accent' : 'text-muted'
                    }`}
                  />
                  {!isCollapsed && <span className="truncate">{tab.label}</span>}
                </span>
                {isCollapsed ? (
                  hasBadge ? (
                    <span
                      data-due-flashcard-badge="true"
                      className="tabular-nums absolute right-0.5 top-0.5 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-accent px-1 font-mono text-[9px] font-bold text-white"
                    >
                      {(tab.badgeCount ?? 0) > 99 ? '99+' : tab.badgeCount}
                    </span>
                  ) : showAgentDot ? (
                    <span
                      data-agent-alert-dot="true"
                      aria-hidden="true"
                      className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-rose-500"
                    />
                  ) : null
                ) : (
                  <span className="flex shrink-0 items-center gap-1.5">
                    {hasBadge && (
                      <span
                        data-due-flashcard-badge="true"
                        className="tabular-nums inline-flex h-4 min-w-[18px] items-center justify-center rounded-full bg-accent-soft px-1.5 font-mono text-[10px] font-semibold text-accent"
                      >
                        {(tab.badgeCount ?? 0) > 99 ? '99+' : tab.badgeCount}
                      </span>
                    )}
                    {showAgentDot && (
                      <span
                        data-agent-alert-dot="true"
                        aria-hidden="true"
                        className="h-1.5 w-1.5 rounded-full bg-rose-500"
                      />
                    )}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* 中部独立滚动区：会话目录 + 单行右上 📁+ 与 🎛 */}
      {isCollapsed ? (
        <div className="flex-1" />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
          <section aria-label="会话列表" className="space-y-1.5">
            <div className="flex items-center justify-between px-1">
              <span className="truncate text-[11px] font-semibold tracking-wide text-muted">
                {archivedOnly ? '已归档会话' : '近期会话'}
              </span>
              <div className="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  data-new-subject-btn="true"
                  aria-label="新增学习方向"
                  title="新增学习方向"
                  onClick={onOpenNewSubject}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-canvas/75 hover:text-accent"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                </button>
                <FilterSortPopover
                  groupBy={groupBy}
                  onChangeGroupBy={setGroupBy}
                  sortBy={sortBy}
                  onChangeSortBy={setSortBy}
                  showArchivedToggle
                  archivedOnly={archivedOnly}
                  archivedCount={archivedCount}
                  onToggleArchivedOnly={setArchivedOnly}
                  subjects={filterSubjects}
                  selectedSubjectId={selectedSubjectId}
                  onChangeSelectedSubjectId={setSelectedSubjectId}
                  align="right"
                  buttonLabel="分组与筛选"
                  testId="sidebar"
                />
              </div>
            </div>

            {filteredAndSortedSessions.length === 0 ? (
              <p className="px-2 py-2.5 text-[11px] text-muted/70">
                {archivedOnly ? '暂无已归档会话' : '暂无近期会话'}
              </p>
            ) : groupBy === 'none' ? (
              <div className="space-y-0.5">
                {filteredAndSortedSessions.map(renderSessionRow)}
              </div>
            ) : (
              <div className="space-y-1.5">
                {groupedSessions.map((group) => {
                  const isGroupCollapsed = Boolean(collapsedGroups[group.key]);
                  return (
                    <div
                      key={group.key}
                      data-session-group={group.key}
                      className="space-y-0.5"
                    >
                      <button
                        type="button"
                        aria-expanded={!isGroupCollapsed}
                        onClick={() =>
                          setCollapsedGroups((prev) => ({
                            ...prev,
                            [group.key]: !prev[group.key]
                          }))
                        }
                        className="flex w-full items-center justify-between gap-1 rounded-lg px-1.5 py-1 text-[11px] font-semibold text-muted transition-colors hover:bg-canvas/55 hover:text-ink"
                      >
                        <span className="flex min-w-0 items-center gap-1">
                          <ChevronDown
                            className={`h-3 w-3 shrink-0 transition-transform duration-200 ${
                              isGroupCollapsed ? '-rotate-90' : 'rotate-0'
                            }`}
                          />
                          {groupBy === 'subject' && (
                            <Folder className="h-3 w-3 shrink-0 text-accent/80" />
                          )}
                          <span className="truncate">{group.label}</span>
                        </span>
                        <span className="tabular-nums font-mono text-[10px] opacity-75">
                          {group.items.length}
                        </span>
                      </button>

                      <div
                        className="sc-collapse"
                        data-open={isGroupCollapsed ? 'false' : 'true'}
                        aria-hidden={isGroupCollapsed}
                      >
                        <div className="sc-collapse-inner">
                          <div className="space-y-0.5 pl-3 pt-0.5">
                            {group.items.map(renderSessionRow)}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* 底部固定区：轻量透明控制条（不出现满宽亮色横条） */}
      <div
        className={`shrink-0 border-t border-ink/[0.07] ${
          isCollapsed ? 'space-y-1 px-2 py-2.5' : 'space-y-1 px-2.5 py-2'
        } ${variant === 'drawer' ? 'safe-bottom' : ''}`}
      >
        {isCollapsed ? (
          <div className="flex flex-col items-center gap-1">
            <button
              type="button"
              data-personalization-trigger="true"
              aria-label="打开个性化"
              title="个性化主题与排版"
              onClick={onTogglePersonalization}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
                personalizationOpen
                  ? 'bg-canvas text-accent shadow-sm ring-1 ring-ink/[0.08]'
                  : 'text-muted hover:bg-canvas/70 hover:text-ink'
              }`}
            >
              <Palette className="h-4 w-4" />
            </button>

            <button
              type="button"
              aria-label="打开设置"
              title={
                syncStatus === 'disabled'
                  ? '模型、同步与备份设置'
                  : syncStatus === 'syncing'
                    ? '跨端同步中…'
                    : syncStatus === 'error'
                      ? '跨端同步异常（点击打开设置）'
                      : syncStatus === 'offline_queued'
                        ? `离线待同步 ${syncPendingCount} 项`
                        : '跨端已同步（点击打开设置）'
              }
              onClick={onOpenSettings}
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl text-muted transition-colors hover:bg-canvas/70 hover:text-ink"
            >
              <Settings className="h-4 w-4" />
              {syncStatus !== 'disabled' && (
                <span
                  aria-hidden="true"
                  data-sidebar-sync-dot={syncStatus}
                  className={`absolute right-2 top-2 h-1.5 w-1.5 rounded-full ${
                    syncStatus === 'syncing'
                      ? 'animate-pulse bg-accent'
                      : syncStatus === 'error'
                        ? 'bg-rose-500'
                        : syncStatus === 'offline_queued'
                          ? 'bg-amber-500'
                          : 'bg-emerald-500'
                  }`}
                />
              )}
            </button>
          </div>
        ) : (
          <>
            {syncStatus !== 'disabled' && (
              <div ref={syncPopoverContainerRef} className="relative">
                <div className="flex w-full items-center justify-between gap-1 rounded-xl px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:bg-canvas/65 hover:text-ink">
                  <button
                    type="button"
                    data-sidebar-sync-status={syncStatus}
                    aria-expanded={syncPopoverOpen}
                    onClick={() => setSyncPopoverOpen((v) => !v)}
                    title="点击查看端到端加密同步状态与快捷操作"
                    className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                  >
                    <span className="inline-flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          syncStatus === 'syncing'
                            ? 'animate-pulse bg-accent'
                            : syncStatus === 'error'
                              ? 'bg-rose-500'
                              : syncStatus === 'offline_queued'
                                ? 'bg-amber-500'
                                : 'bg-emerald-500'
                        }`}
                      />
                      <span className="truncate">
                        {syncStatus === 'syncing'
                          ? '云端同步中…'
                          : syncStatus === 'error'
                            ? '同步异常'
                            : syncStatus === 'offline_queued'
                              ? `待同步 ${syncPendingCount} 项`
                              : '跨端已同步'}
                      </span>
                    </span>
                    <span className="shrink-0 text-[10px] opacity-70">
                      {syncStatus === 'error'
                        ? '详情'
                        : syncLastSyncedAt
                          ? formatRelativeCompact(syncLastSyncedAt)
                          : '未同步'}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label="立即同步"
                    title="立即同步"
                    disabled={syncStatus === 'syncing'}
                    onClick={() => onTriggerSyncNow?.()}
                    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface hover:text-accent disabled:opacity-45"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`}
                    />
                  </button>
                </div>

                {syncPopoverOpen && (
                  <div
                    role="dialog"
                    aria-label="跨端加密同步状态"
                    data-sidebar-sync-popover="true"
                    className="sc-popover-enter absolute bottom-full left-0 right-0 z-40 mb-1.5 rounded-2xl border border-ink/12 bg-canvas p-3 text-xs text-ink shadow-xl"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-ink">
                        E2EE 跨端同步
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          syncStatus === 'error'
                            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                            : syncStatus === 'offline_queued'
                              ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                              : syncStatus === 'syncing'
                                ? 'bg-accent-soft text-accent'
                                : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {syncStatus === 'syncing'
                          ? '同步中'
                          : syncStatus === 'error'
                            ? '异常'
                            : syncStatus === 'offline_queued'
                              ? '离线待推'
                              : '已同步'}
                      </span>
                    </div>

                    <div className="mt-2 space-y-1 text-[11px] text-muted">
                      <div className="flex items-center justify-between">
                        <span>最近同步</span>
                        <span className="font-mono text-ink/80">
                          {formatSyncTimeLabel(syncLastSyncedAt)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span>待推队列</span>
                        <span className="font-mono text-ink/80">
                          {syncPendingCount} 项 · {syncIsOnline ? '在线' : '离线'}
                        </span>
                      </div>
                    </div>

                    {syncLastError && (
                      <p className="mt-2 break-words rounded-lg border border-rose-500/25 bg-rose-500/10 px-2 py-1 text-[10px] leading-relaxed text-rose-700 dark:text-rose-300">
                        {syncLastError}
                      </p>
                    )}

                    <div className="mt-2.5 flex items-center gap-1.5">
                      <button
                        type="button"
                        data-sidebar-sync-now-btn="true"
                        disabled={syncStatus === 'syncing'}
                        onClick={() => {
                          onTriggerSyncNow?.();
                          setSyncPopoverOpen(false);
                        }}
                        className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl bg-accent px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`h-3 w-3 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`}
                        />
                        <span>立即同步</span>
                      </button>
                      <button
                        type="button"
                        data-sidebar-sync-settings-btn="true"
                        onClick={() => {
                          setSyncPopoverOpen(false);
                          (onOpenSyncSettings ?? onOpenSettings)();
                        }}
                        className="inline-flex items-center justify-center rounded-xl border border-ink/12 bg-surface/70 px-2.5 py-1.5 text-[11px] font-medium text-ink hover:bg-surface"
                      >
                        配对设置
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center gap-1">
              <button
                type="button"
                data-personalization-trigger="true"
                aria-label="打开个性化"
                onClick={onTogglePersonalization}
                className={`inline-flex h-8 flex-1 items-center justify-start gap-2 rounded-xl px-2.5 text-xs font-medium transition-colors ${
                  personalizationOpen
                    ? 'bg-canvas text-accent shadow-sm ring-1 ring-ink/[0.08]'
                    : 'text-ink/75 hover:bg-canvas/65 hover:text-ink'
                }`}
                title="个性化主题与排版"
              >
                <Palette className="h-3.5 w-3.5 text-muted" />
                <span>外观与排版</span>
              </button>

              <button
                type="button"
                aria-label="打开设置"
                onClick={onOpenSettings}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-muted transition-colors hover:bg-canvas/65 hover:text-ink"
                title="模型与备份设置"
              >
                <Settings className="h-4 w-4" />
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
