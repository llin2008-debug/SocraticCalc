import React, { useMemo, useState } from 'react';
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
  Plus,
  Settings,
  Sparkles,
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
import {
  resolveSubjectMeta,
  UNCLASSIFIED_SUBJECT_ID,
  UNCLASSIFIED_SUBJECT_META
} from '../../lib/subjects/subjectStorage';
import type { ChatSession } from '../chat/chatStorage';
import { FilterSortPopover } from '../common/FilterSortPopover';

export type AppSidebarTabId =
  | 'home'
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
  demoMode: boolean;
  personalizationOpen: boolean;
  onToggleCollapse: () => void;
  onCloseDrawer?: () => void;
  onSelectTab: (tab: AppSidebarTabId) => void;
  onCreateSession: () => void;
  onSelectSession: (sessionId: string) => void;
  onToggleArchiveSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onOpenNewSubject: () => void;
  onSelectExamSet?: (examSetId: string) => void;
  onToggleDemoMode: () => void;
  onTogglePersonalization: () => void;
  onOpenSettings: () => void;
}

function formatRelativeCompact(iso: string): string {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d`;
  return `${Math.floor(diffDay / 30)}mo`;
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
  demoMode,
  personalizationOpen,
  onToggleCollapse,
  onCloseDrawer,
  onSelectTab,
  onCreateSession,
  onSelectSession,
  onToggleArchiveSession,
  onDeleteSession,
  onOpenNewSubject,
  onToggleDemoMode,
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
  const [secondaryOpen, setSecondaryOpen] = useState<boolean>(() =>
    visibleTabs.some((t) => t.group === 'secondary' && t.id === activeTab)
  );

  const primaryTabs = useMemo(
    () => visibleTabs.filter((t) => t.group === 'primary'),
    [visibleTabs]
  );
  const secondaryTabs = useMemo(
    () => visibleTabs.filter((t) => t.group === 'secondary'),
    [visibleTabs]
  );
  const secondaryBadgeTotal = useMemo(
    () => secondaryTabs.reduce((sum, t) => sum + (t.badgeCount ?? 0), 0),
    [secondaryTabs]
  );
  const activeInSecondary = secondaryTabs.some((t) => t.id === activeTab);
  const isSecondaryExpanded = secondaryOpen || activeInSecondary;

  const archivedCount = useMemo(
    () => sessions.filter((s) => s.archived).length,
    [sessions]
  );

  const filteredAndSortedSessions = useMemo(() => {
    const filtered = sessions.filter((session) => {
      if (archivedOnly ? !session.archived : Boolean(session.archived)) {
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
  }, [archivedOnly, selectedSubjectId, sessions, sortBy, subjects]);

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
    const timeStr = formatRelativeCompact(
      sortBy === 'createdAt' ? session.createdAt : session.updatedAt
    );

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
          aria-label={`删除会话：${session.title}`}
          title="删除会话"
          onClick={(e) => {
            e.stopPropagation();
            onDeleteSession(session.id);
          }}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-muted opacity-65 transition-all hover:bg-rose-500/15 hover:text-rose-600 focus:opacity-100 lg:opacity-0 lg:group-hover:opacity-100 dark:hover:text-rose-400"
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

        {/* 全局唯一「+ 新建对话」主按钮 */}
        <button
          type="button"
          data-sidebar-new-chat="true"
          onClick={onCreateSession}
          title="新建对话"
          aria-label="新建对话"
          className={`flex items-center justify-center gap-1.5 rounded-xl bg-accent font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover ${
            isCollapsed ? 'mx-auto h-9 w-9 p-0' : 'w-full px-3 py-2 text-xs'
          }`}
        >
          <Plus className="h-4 w-4 shrink-0" />
          {!isCollapsed && <span>新建对话</span>}
        </button>

        {/* 主功能导航（两级分组：主工作区 + 可折叠次级区） */}
        <nav aria-label="主功能导航" className="space-y-1.5">
          <div data-sidebar-group="primary" className="space-y-0.5">
            {primaryTabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-nav-tab={tab.id}
                  title={tab.description || (isCollapsed ? tab.label : undefined)}
                  aria-label={tab.label}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => onSelectTab(tab.id)}
                  className={`flex items-center rounded-xl text-xs transition-all ${
                    isCollapsed
                      ? 'mx-auto h-9 w-9 justify-center p-0'
                      : 'w-full gap-2.5 px-2.5 py-2'
                  } ${
                    isActive
                      ? 'bg-canvas/95 font-semibold text-accent shadow-sm ring-1 ring-ink/10'
                      : 'font-medium text-ink/75 hover:bg-canvas/60 hover:text-ink'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {!isCollapsed && <span className="truncate">{tab.label}</span>}
                </button>
              );
            })}
          </div>

          {secondaryTabs.length > 0 && (
            <div
              data-sidebar-group="secondary"
              className="border-t border-ink/10 pt-1.5"
            >
              {isCollapsed ? (
                <div className="space-y-0.5">
                  {secondaryTabs.map((tab) => {
                    const Icon = tab.icon;
                    const isActive = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        data-nav-tab={tab.id}
                        title={tab.description ? `${tab.label}：${tab.description}` : tab.label}
                        aria-label={tab.label}
                        aria-current={isActive ? 'page' : undefined}
                        onClick={() => onSelectTab(tab.id)}
                        className={`relative mx-auto flex h-9 w-9 items-center justify-center rounded-xl transition-all ${
                          isActive
                            ? 'bg-canvas/95 font-semibold text-accent shadow-sm ring-1 ring-ink/10'
                            : 'text-ink/70 hover:bg-canvas/60 hover:text-ink'
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        {tab.badgeCount && tab.badgeCount > 0 ? (
                          <span
                            data-due-flashcard-badge="true"
                            className="absolute right-0.5 top-0.5 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-accent px-1 font-mono text-[9px] font-bold text-white"
                          >
                            {tab.badgeCount > 99 ? '99+' : tab.badgeCount}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    data-sidebar-secondary-toggle="true"
                    aria-expanded={isSecondaryExpanded}
                    onClick={() => setSecondaryOpen((prev) => !prev)}
                    className="flex w-full items-center justify-between gap-1.5 rounded-lg px-2 py-1 text-[11px] font-semibold text-muted transition-colors hover:bg-canvas/55 hover:text-ink"
                  >
                    <span className="truncate">Agent 记忆与工坊</span>
                    <span className="flex shrink-0 items-center gap-1">
                      {!isSecondaryExpanded && secondaryBadgeTotal > 0 && (
                        <span
                          data-due-flashcard-badge="true"
                          className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-accent px-1 font-mono text-[9px] font-bold text-white"
                        >
                          {secondaryBadgeTotal > 99 ? '99+' : secondaryBadgeTotal}
                        </span>
                      )}
                      <ChevronDown
                        className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${
                          isSecondaryExpanded ? 'rotate-0' : '-rotate-90'
                        }`}
                      />
                    </span>
                  </button>

                  <div
                    className="sc-collapse"
                    data-open={isSecondaryExpanded ? 'true' : 'false'}
                    aria-hidden={!isSecondaryExpanded}
                  >
                    <div className="sc-collapse-inner">
                      <div className="space-y-0.5 pt-1">
                        {secondaryTabs.map((tab) => {
                          const Icon = tab.icon;
                          const isActive = activeTab === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              data-nav-tab={tab.id}
                              title={tab.description || tab.label}
                              aria-label={tab.label}
                              aria-current={isActive ? 'page' : undefined}
                              onClick={() => onSelectTab(tab.id)}
                              className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-xs transition-all ${
                                isActive
                                  ? 'bg-canvas/95 font-semibold text-accent shadow-sm ring-1 ring-ink/10'
                                  : 'font-medium text-ink/75 hover:bg-canvas/60 hover:text-ink'
                              }`}
                            >
                              <span className="flex min-w-0 items-center gap-2.5">
                                <Icon className="h-4 w-4 shrink-0" />
                                <span className="truncate">{tab.label}</span>
                              </span>
                              {tab.badgeCount && tab.badgeCount > 0 ? (
                                <span
                                  data-due-flashcard-badge="true"
                                  className="inline-flex h-4 min-w-[18px] shrink-0 items-center justify-center rounded-full bg-accent px-1.5 font-mono text-[10px] font-bold text-white"
                                >
                                  {tab.badgeCount > 99 ? '99+' : tab.badgeCount}
                                </span>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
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
              <div className="rounded-xl border border-dashed border-ink/15 px-2.5 py-4 text-center text-[11px] text-muted">
                {archivedOnly ? '暂无已归档会话' : '暂无匹配会话'}
              </div>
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
                        <span className="font-mono text-[10px] opacity-75">
                          {group.items.length}
                        </span>
                      </button>

                      <div
                        className="sc-collapse"
                        data-open={isGroupCollapsed ? 'false' : 'true'}
                        aria-hidden={isGroupCollapsed}
                      >
                        <div className="sc-collapse-inner">
                          <div className="space-y-0.5 pl-1 pt-0.5">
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

      {/* 底部固定区：演示开 + 个性化 + 设置 */}
      <div
        className={`shrink-0 border-t border-ink/10 ${
          isCollapsed ? 'space-y-1.5 px-2 py-2.5' : 'space-y-1.5 p-2.5'
        } ${variant === 'drawer' ? 'safe-bottom' : ''}`}
      >
        {isCollapsed ? (
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              role="switch"
              aria-checked={demoMode}
              aria-label={demoMode ? '演示开（点击关闭）' : '演示关（点击开启）'}
              title={demoMode ? '演示开（点击切换）' : '演示关（点击切换）'}
              onClick={onToggleDemoMode}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-colors ${
                demoMode
                  ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'border-ink/10 bg-canvas/70 text-muted hover:text-ink'
              }`}
            >
              <Sparkles className="h-4 w-4" />
            </button>

            <button
              type="button"
              data-personalization-trigger="true"
              aria-label="打开个性化"
              title="个性化主题与排版"
              onClick={onTogglePersonalization}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-colors ${
                personalizationOpen
                  ? 'border-accent bg-accent-soft text-accent'
                  : 'border-ink/10 bg-canvas/75 text-muted hover:text-ink'
              }`}
            >
              <Palette className="h-4 w-4 text-accent" />
            </button>

            <button
              type="button"
              aria-label="打开设置"
              title="模型与备份设置"
              onClick={onOpenSettings}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-ink/10 bg-canvas/75 text-muted transition-colors hover:bg-canvas hover:text-ink"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              role="switch"
              aria-checked={demoMode}
              onClick={onToggleDemoMode}
              className={`flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                demoMode
                  ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'border-ink/10 bg-canvas/70 text-muted hover:text-ink'
              }`}
              title="切换免 API Key 演示模式"
            >
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                <span>{demoMode ? '演示开' : '演示关'}</span>
              </span>
              <span
                aria-hidden="true"
                className={`inline-flex h-3.5 w-6 items-center rounded-full p-0.5 transition-colors ${
                  demoMode
                    ? 'justify-end bg-emerald-500'
                    : 'justify-start bg-ink/25'
                }`}
              >
                <span className="h-2.5 w-2.5 rounded-full bg-white shadow-sm" />
              </span>
            </button>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-personalization-trigger="true"
                aria-label="打开个性化"
                onClick={onTogglePersonalization}
                className={`inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
                  personalizationOpen
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-ink/10 bg-canvas/75 text-ink/85 hover:bg-canvas hover:text-ink'
                }`}
                title="个性化主题与排版"
              >
                <Palette className="h-3.5 w-3.5 text-accent" />
                <span>个性化</span>
              </button>

              <button
                type="button"
                aria-label="打开设置"
                onClick={onOpenSettings}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-ink/10 bg-canvas/75 text-muted transition-colors hover:bg-canvas hover:text-ink"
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
