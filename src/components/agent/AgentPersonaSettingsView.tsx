/**
 * PersonalAgent 人格设定、每日提醒、上下文压缩与高危「完全权限」配置视图
 */

import React from 'react';
import { Bell, RotateCcw, ShieldAlert, Shrink } from 'lucide-react';
import { PERSONAL_AGENT_WINDOW_SIZE } from '../../lib/agent/personalAgentContext';
import { PERSONAL_AGENT_PRESETS } from '../../lib/agent/personalAgentProfile';
import type { CoachWeeklyThreadMeta } from '../../types/coach';
import type {
  PersonalAgentProfile,
  PersonalAgentStyle,
  PersonalAgentThreadMeta
} from '../../types/personalAgent';

export interface AgentPersonaSettingsViewProps {
  profileDraft: PersonalAgentProfile;
  onChangeProfileDraft: React.Dispatch<
    React.SetStateAction<PersonalAgentProfile>
  >;
  messagesCount: number;
  isSending: boolean;
  threadMeta: PersonalAgentThreadMeta;
  activeTrack?: 'general' | 'coach';
  coachWeekMeta?: CoachWeeklyThreadMeta | null;
  coachMessagesCount?: number;
  notifyHint: string;
  compactTip: string;
  fullAutoMode: boolean;
  onToggleBrowserNotify: () => void;
  onCompactNow: () => void;
  onClearThread: () => void;
  onToggleFullAuto: (next: boolean) => void;
  onSaveProfile: () => void;
  onBackToChat: () => void;
}

export const AgentPersonaSettingsView: React.FC<
  AgentPersonaSettingsViewProps
> = ({
  profileDraft,
  onChangeProfileDraft,
  messagesCount,
  isSending,
  threadMeta,
  activeTrack = 'general',
  coachWeekMeta = null,
  coachMessagesCount = 0,
  notifyHint,
  compactTip,
  fullAutoMode,
  onToggleBrowserNotify,
  onCompactNow,
  onClearThread,
  onToggleFullAuto,
  onSaveProfile,
  onBackToChat
}) => {
  const isCoachTrack = activeTrack === 'coach';
  const activeCount = isCoachTrack ? coachMessagesCount : messagesCount;
  const activeSummary = isCoachTrack
    ? coachWeekMeta?.contextSummary ?? ''
    : threadMeta.contextSummary;
  const activeSummarizedCount = isCoachTrack
    ? coachWeekMeta?.summarizedCount ?? 0
    : threadMeta.summarizedCount;

  return (
  <div
    data-personal-agent-settings="true"
    className="min-h-0 flex-1 overflow-y-auto p-4 space-y-4 text-xs"
  >
    <div className="flex items-center justify-between">
      <div>
        <h3 className="text-sm font-semibold text-ink">自定义个人助理人格</h3>
        <p className="mt-0.5 text-[11px] text-muted">
          人设与称呼仅作用于日常轨；本周教练轨保持严肃循证口径，共享排程习惯与长期记忆
        </p>
      </div>
      <button
        type="button"
        onClick={onBackToChat}
        className="rounded-lg px-2 py-1 text-xs text-muted hover:bg-surface hover:text-ink"
      >
        返回对话
      </button>
    </div>

    {/* 4 套一键预设 */}
    <div className="space-y-1.5">
      <span className="text-[11px] font-medium text-muted">快捷人格预设</span>
      <div className="grid grid-cols-2 gap-1.5">
        {PERSONAL_AGENT_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() =>
              onChangeProfileDraft((prev) => ({
                ...preset.profile,
                userTitle: prev.userTitle
              }))
            }
            className="rounded-xl border border-border/80 bg-surface/40 p-2 text-left transition-colors hover:border-accent/45 hover:bg-surface"
          >
            <div className="flex items-center gap-1.5 font-semibold text-ink">
              <span className="text-accent">{preset.profile.badge}</span>
              <span className="truncate">{preset.label}</span>
            </div>
            <p className="mt-0.5 line-clamp-1 text-[10px] text-muted">
              {preset.description}
            </p>
          </button>
        ))}
      </div>
    </div>

    {/* 名字 + 徽标 + 对用户的称呼 */}
    <div className="grid grid-cols-3 gap-2">
      <label className="col-span-2 space-y-1">
        <span className="text-[11px] font-medium text-muted">助理名字</span>
        <input
          type="text"
          data-agent-profile-name-input="true"
          maxLength={20}
          value={profileDraft.name}
          onChange={(e) =>
            onChangeProfileDraft((prev) => ({ ...prev, name: e.target.value }))
          }
          placeholder="如：agent / 考前督导"
          className="w-full rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent/55 focus:outline-none"
        />
      </label>
      <label className="space-y-1">
        <span className="text-[11px] font-medium text-muted">徽标</span>
        <input
          type="text"
          maxLength={2}
          value={profileDraft.badge}
          onChange={(e) =>
            onChangeProfileDraft((prev) => ({ ...prev, badge: e.target.value }))
          }
          placeholder="✦"
          className="w-full rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-center text-xs text-ink focus:border-accent/55 focus:outline-none"
        />
      </label>
    </div>

    <div className="grid grid-cols-2 gap-2">
      <label className="space-y-1">
        <span className="text-[11px] font-medium text-muted">
          对你的称呼（选填）
        </span>
        <input
          type="text"
          maxLength={16}
          value={profileDraft.userTitle}
          onChange={(e) =>
            onChangeProfileDraft((prev) => ({
              ...prev,
              userTitle: e.target.value
            }))
          }
          placeholder="如：林同学 / 老板"
          className="w-full rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent/55 focus:outline-none"
        />
      </label>
      <div className="space-y-1">
        <span className="text-[11px] font-medium text-muted">DDL 提前预警</span>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-surface/80 p-0.5">
          {([3, 5, 7] as const).map((days) => (
            <button
              key={days}
              type="button"
              onClick={() =>
                onChangeProfileDraft((prev) => ({ ...prev, ddlAlertDays: days }))
              }
              className={`tabular-nums rounded-lg py-1 text-[11px] font-medium transition-all ${
                profileDraft.ddlAlertDays === days
                  ? 'bg-canvas text-ink shadow-sm'
                  : 'text-muted hover:text-ink'
              }`}
            >
              {days} 天
            </button>
          ))}
        </div>
      </div>
    </div>

    <div className="space-y-1">
      <span className="text-[11px] font-medium text-muted">沟通节奏</span>
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-surface/80 p-0.5">
        {(
          [
            ['concise', '极简干练'],
            ['warm', '温和陪伴'],
            ['strict', '严厉督导']
          ] as Array<[PersonalAgentStyle, string]>
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            onClick={() =>
              onChangeProfileDraft((prev) => ({ ...prev, style: val }))
            }
            className={`rounded-lg py-1 text-[11px] font-medium transition-all ${
              profileDraft.style === val
                ? 'bg-canvas text-ink shadow-sm'
                : 'text-muted hover:text-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>

    <label className="block space-y-1">
      <span className="flex items-center justify-between text-[11px] font-medium text-muted">
        <span>自由人设与口吻（最多 800 字）</span>
        <span className="tabular-nums opacity-75">
          {Array.from(profileDraft.personaPrompt).length}/800
        </span>
      </span>
      <textarea
        rows={4}
        maxLength={800}
        value={profileDraft.personaPrompt}
        onChange={(e) =>
          onChangeProfileDraft((prev) => ({
            ...prev,
            personaPrompt: e.target.value
          }))
        }
        placeholder="描述你希望它具备的角色背景、性格、语气或互动风格…"
        className="w-full resize-y rounded-xl border border-border bg-canvas p-2.5 text-xs leading-relaxed text-ink focus:border-accent/55 focus:outline-none"
      />
    </label>

    <label className="block space-y-1">
      <span className="flex items-center justify-between text-[11px] font-medium text-muted">
        <span>专属排程习惯与规则（最多 400 字）</span>
        <span className="tabular-nums opacity-75">
          {Array.from(profileDraft.customHabits).length}/400
        </span>
      </span>
      <textarea
        rows={2}
        maxLength={400}
        value={profileDraft.customHabits}
        onChange={(e) =>
          onChangeProfileDraft((prev) => ({
            ...prev,
            customHabits: e.target.value
          }))
        }
        placeholder="如：晚上 10 点后不排新难题，只排抽认卡与错题复习"
        className="w-full resize-y rounded-xl border border-border bg-canvas p-2.5 text-xs leading-relaxed text-ink focus:border-accent/55 focus:outline-none"
      />
    </label>

    {/* 每日推送设置（0 Token 简报 + 可选桌面通知） */}
    <div className="space-y-2 border-t border-ink/[0.06] pt-3">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ink">
        <Bell className="h-3.5 w-3.5 text-accent" />
        <span>每日推送提醒</span>
      </div>

      <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl bg-surface/50 px-3 py-2">
        <div className="min-w-0">
          <p className="font-medium text-ink">每日首次打开自动推送简报</p>
          <p className="mt-0.5 text-[10px] leading-relaxed text-muted">
            纯本地 0 Token 生成，汇总临近 DDL、到期抽认卡与昨日未完待办
          </p>
        </div>
        <input
          type="checkbox"
          data-agent-daily-briefing-toggle="true"
          checked={profileDraft.dailyBriefingEnabled}
          onChange={(e) =>
            onChangeProfileDraft((prev) => ({
              ...prev,
              dailyBriefingEnabled: e.target.checked
            }))
          }
          className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-accent"
        />
      </label>

      <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl bg-surface/50 px-3 py-2">
        <div className="min-w-0">
          <p className="font-medium text-ink">同步发送浏览器桌面通知</p>
          <p className="mt-0.5 text-[10px] leading-relaxed text-muted">
            默认关闭；开启后仅在当日首次打开有提醒内容时轻弹一次
          </p>
        </div>
        <input
          type="checkbox"
          data-agent-browser-notify-toggle="true"
          checked={profileDraft.browserNotifyEnabled}
          onChange={onToggleBrowserNotify}
          className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-accent"
        />
      </label>
      {notifyHint && (
        <p className="px-1 text-[10px] text-amber-700 dark:text-amber-300">
          {notifyHint}
        </p>
      )}
    </div>

    {/* 三层上下文长度透明管理 */}
    <div
      data-agent-context-section="true"
      className="space-y-2 border-t border-ink/[0.06] pt-3"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-ink">
          上下文管理（{isCoachTrack ? `本周教练 ${coachWeekMeta?.weekCode ?? ''}`.trim() : '日常轨'}）
        </span>
        <span className="tabular-nums text-[10px] text-muted">
          窗口{' '}
          {Math.min(
            Math.max(0, activeCount - activeSummarizedCount),
            PERSONAL_AGENT_WINDOW_SIZE
          )}
          /{PERSONAL_AGENT_WINDOW_SIZE} 条
          {activeSummary ? ` · 摘要 ${activeSummary.length} 字` : ''}
        </span>
      </div>

      <p className="text-[10px] leading-relaxed text-muted">
        双轨共用实时 L0 快照与经禁读锁脱敏的长期记忆（最多 5 条），仅携带最近 {PERSONAL_AGENT_WINDOW_SIZE} 条瘦身对话；超 16 条或跨天会自动按整块淘汰早期对话并归并为备忘摘要。
      </p>

      {activeSummary && (
        <div className="rounded-xl bg-surface/55 px-2.5 py-2 text-[10px] leading-relaxed text-muted">
          <span className="font-medium text-ink">
            当前{isCoachTrack ? '教练轨' : '日常轨'}早期备忘摘要：
          </span>
          {activeSummary}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-agent-compact-now-btn="true"
          onClick={onCompactNow}
          disabled={activeCount <= PERSONAL_AGENT_WINDOW_SIZE}
          className="inline-flex items-center gap-1 rounded-lg border border-border bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-surface disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Shrink className="h-3 w-3 text-accent" />
          <span>立即压缩早期记录</span>
        </button>
        <button
          type="button"
          data-agent-new-day-btn="true"
          onClick={onClearThread}
          disabled={isCoachTrack || messagesCount === 0 || isSending}
          className="inline-flex items-center gap-1 rounded-lg border border-border bg-canvas px-2.5 py-1 text-[11px] font-medium text-muted transition-colors hover:border-rose-500/35 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <RotateCcw className="h-3 w-3" />
          <span>{isCoachTrack ? '日常轨开启新一天' : '开启新一天（清空对话）'}</span>
        </button>
      </div>
      <p className="text-[10px] text-muted/80">
        {isCoachTrack
          ? '本周教练轨请在计划栏使用「滚周」封存本周周报并开启新周。'
          : '「开启新一天」仅清空本栏聊天上下文，DDL、今日待办、人格与长期记忆全部保留。'}
      </p>
      {compactTip && (
        <p className="text-[10px] font-medium text-[var(--success)]">
          {compactTip}
        </p>
      )}
    </div>

    {/* 高危操作权限（完全权限开关，默认关闭，即时持久化至 localStorage） */}
    <div
      data-agent-permission-section="true"
      className="space-y-2 border-t border-ink/[0.06] pt-3"
    >
      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ink">
        <ShieldAlert className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
        <span>高危操作权限</span>
      </div>

      <label
        className={`flex cursor-pointer items-start justify-between gap-3 rounded-xl px-3 py-2.5 transition-colors ${
          fullAutoMode
            ? 'border border-amber-500/40 bg-amber-500/[0.09]'
            : 'bg-surface/50'
        }`}
      >
        <div className="min-w-0">
          <p className="font-medium text-ink">
            完全权限（自动确认删除等高危操作）
          </p>
          <p className="mt-0.5 text-[10px] leading-relaxed text-muted">
            默认关闭；开启后删除会话/错题/抽认卡等操作将不再弹窗确认
          </p>
        </div>
        <input
          type="checkbox"
          data-agent-full-auto-toggle="true"
          checked={fullAutoMode}
          onChange={(e) => onToggleFullAuto(e.target.checked)}
          className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-amber-600"
        />
      </label>

      {fullAutoMode && (
        <p
          data-agent-full-auto-warning="true"
          className="rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-2.5 py-1.5 text-[11px] font-medium leading-relaxed text-amber-800 dark:text-amber-300"
        >
          已开启完全权限：开启后删除会话/错题/抽认卡等操作将不再弹窗确认，可随时在顶部点击「完全权限」徽标一键关闭。
        </p>
      )}
    </div>

    <div className="flex items-center justify-between border-t border-ink/[0.06] pt-3">
      <span className="text-[11px] text-muted">
        {fullAutoMode
          ? '完全权限已开启（L3 自动执行）· 密钥隔离恒生效'
          : 'L3 删数据确认与密钥隔离恒生效'}
      </span>
      <button
        type="button"
        data-agent-profile-save="true"
        onClick={onSaveProfile}
        className="sc-btn-primary rounded-xl px-4 py-1.5 text-xs font-medium shadow-sm"
      >
        保存设定
      </button>
    </div>
  </div>
  );
};
