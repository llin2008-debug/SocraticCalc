import React, { useMemo } from 'react';
import {
  Calculator,
  FileSpreadsheet,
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
import type { ExamSetWithStats } from '../../types/examSet';
import { SUBJECT_LABELS, type ChatSession } from '../chat/chatStorage';

export type AppSidebarTabId = 'chat' | 'notebook' | 'rag' | 'flashcards' | 'memory';

export interface AppSidebarNavItem {
  id: AppSidebarTabId;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}

export interface AppSidebarProps {
  variant: 'desktop' | 'drawer';
  collapsed: boolean;
  activeTab: AppSidebarTabId;
  visibleTabs: AppSidebarNavItem[];
  sessions: ChatSession[];
  activeSessionId: string;
  sendingSessionId: string | null;
  examSets: ExamSetWithStats[];
  demoMode: boolean;
  personalizationOpen: boolean;
  onToggleCollapse: () => void;
  onCloseDrawer?: () => void;
  onSelectTab: (tab: AppSidebarTabId) => void;
  onCreateSession: () => void;
  onSelectSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onSelectExamSet: (examSetId: string) => void;
  onToggleDemoMode: () => void;
  onTogglePersonalization: () => void;
  onOpenSettings: () => void;
}

export const AppSidebar: React.FC<AppSidebarProps> = ({
  variant,
  collapsed,
  activeTab,
  visibleTabs,
  sessions,
  activeSessionId,
  sendingSessionId,
  examSets,
  demoMode,
  personalizationOpen,
  onToggleCollapse,
  onCloseDrawer,
  onSelectTab,
  onCreateSession,
  onSelectSession,
  onDeleteSession,
  onSelectExamSet,
  onToggleDemoMode,
  onTogglePersonalization,
  onOpenSettings
}) => {
  const isCollapsed = variant === 'desktop' && collapsed;

  const sortedSessions = useMemo(
    () =>
      [...sessions]
        .sort(
          (a, b) =>
            new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
        )
        .slice(0, 20),
    [sessions]
  );

  const recentExamSets = useMemo(() => examSets.slice(0, 6), [examSets]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-frame text-ink select-none">
      {/* 顶部区：Logo + 折叠/关闭 + 新建解题 + 主导航 */}
      <div
        className={`shrink-0 space-y-2.5 ${
          isCollapsed ? 'px-2 pt-3 pb-2' : 'px-3 pt-3 pb-2.5'
        }`}
      >
        {isCollapsed ? (
          <div className="flex flex-col items-center gap-2">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-white shadow-sm"
              title="SocraticCalc · 高数 / 线代"
            >
              <Calculator className="h-4 w-4" />
            </div>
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
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent text-white shadow-sm">
                <Calculator className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h1 className="truncate text-sm font-bold tracking-tight text-ink">
                  SocraticCalc
                </h1>
                <p className="truncate text-[10px] font-medium text-muted">
                  高数 · 线代防剧透助教
                </p>
              </div>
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

        {/* 暖赭石「+ 新建解题」主按钮 */}
        <button
          type="button"
          data-sidebar-new-chat="true"
          onClick={onCreateSession}
          title="新建解题对话"
          aria-label="新建解题"
          className={`flex items-center justify-center gap-1.5 rounded-xl bg-accent font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover ${
            isCollapsed ? 'mx-auto h-9 w-9 p-0' : 'w-full px-3 py-2 text-xs'
          }`}
        >
          <Plus className="h-4 w-4 shrink-0" />
          {!isCollapsed && <span>新建解题</span>}
        </button>

        {/* 主功能导航 */}
        <nav aria-label="主功能导航" className="space-y-1">
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-nav-tab={tab.id}
                title={isCollapsed ? tab.label : undefined}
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
        </nav>
      </div>

      {/* 中部独立滚动区：我的试卷 + 近期会话 */}
      {isCollapsed ? (
        <div className="flex-1" />
      ) : (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-2">
          {/* 我的试卷 */}
          <section aria-label="我的试卷" className="space-y-1.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-semibold tracking-wide text-muted">
                我的试卷
              </span>
              <button
                type="button"
                onClick={() => onSelectTab('rag')}
                className="text-[10px] font-medium text-accent hover:underline"
              >
                全部
              </button>
            </div>

            {recentExamSets.length === 0 ? (
              <button
                type="button"
                onClick={() => onSelectTab('rag')}
                className="flex w-full items-center gap-2 rounded-xl border border-dashed border-ink/15 px-2.5 py-2 text-left text-[11px] text-muted transition-colors hover:border-accent/35 hover:text-ink"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-muted" />
                <span className="truncate">暂无试卷 · 去导入</span>
              </button>
            ) : (
              <div className="space-y-1">
                {recentExamSets.map((examSet) => {
                  const allDone =
                    examSet.totalCount > 0 &&
                    examSet.doneCount === examSet.totalCount;
                  return (
                    <button
                      key={examSet.id}
                      type="button"
                      data-sidebar-examset={examSet.id}
                      onClick={() => onSelectExamSet(examSet.id)}
                      className="flex w-full items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left text-xs transition-colors hover:bg-canvas/70"
                      title={examSet.title}
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={`inline-flex shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold ${
                            examSet.course === 'calculus'
                              ? 'bg-accent-soft text-accent'
                              : 'bg-surface text-ink/75 ring-1 ring-inset ring-ink/10'
                          }`}
                        >
                          {SUBJECT_LABELS[examSet.course].short}
                        </span>
                        <span className="truncate text-[11px] font-medium text-ink/90">
                          {examSet.title}
                        </span>
                      </div>
                      <span
                        className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                          allDone
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-canvas/80 text-muted'
                        }`}
                      >
                        {examSet.doneCount}/{examSet.totalCount}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* 近期会话 */}
          <section aria-label="近期会话" className="space-y-1.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-semibold tracking-wide text-muted">
                近期会话
              </span>
              <span className="text-[10px] font-mono text-muted">
                {sessions.length}
              </span>
            </div>

            <div className="space-y-1">
              {sortedSessions.map((session) => {
                const isSelected =
                  activeTab === 'chat' && session.id === activeSessionId;
                const isGenerating = session.id === sendingSessionId;
                return (
                  <div
                    key={session.id}
                    className={`group flex items-center gap-1 rounded-xl px-1.5 py-1 transition-colors ${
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
                      {isGenerating && (
                        <span
                          aria-label="生成中"
                          className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-accent"
                        />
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
              })}
            </div>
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
