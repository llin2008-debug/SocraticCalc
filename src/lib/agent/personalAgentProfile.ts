/**
 * 个人学习管家自定义人格与名字配置存储（localStorage，独立于解题防剧透语气限制）
 */

import type {
  PersonalAgentPreset,
  PersonalAgentProfile,
  PersonalAgentStyle
} from '../../types/personalAgent';

export const PERSONAL_AGENT_PROFILE_STORAGE_KEY =
  'socraticcalc_personal_agent_profile_v1';

export const PERSONAL_AGENT_PROFILE_CHANGE_EVENT =
  'socraticcalc:personal-agent-profile-change';

/** Personal Agent 独立「完全权限（自动确认 L3）」偏好键（默认关闭，不触碰共享冻结契约） */
export const PERSONAL_AGENT_FULL_AUTO_STORAGE_KEY =
  'socraticcalc_personal_agent_full_auto_v1';

export const PERSONAL_AGENT_FULL_AUTO_CHANGE_EVENT =
  'socraticcalc:personal-agent-full-auto-change';

export const PERSONAL_AGENT_PRESETS: ReadonlyArray<PersonalAgentPreset> = [
  {
    id: 'secretary',
    label: '冷静高效秘书',
    description: '干脆利落、先执行后汇报、不废话',
    profile: {
      name: 'agent',
      badge: '✦',
      style: 'concise',
      personaPrompt:
        '你是冷静高效的学习管家与执行秘书：说话直接利落，尽量用清晰要点汇报，少寒暄、不反问说教；帮用户整理会话、安排复习与管理 DDL 时优先考虑时间投入产出比。',
      customHabits: '每日复习待办控制在 3–5 项以内并标注预计分钟数，优先清零临近 DDL 的高频薄弱点。',
      ddlAlertDays: 5,
      dailyBriefingEnabled: true,
      browserNotifyEnabled: false
    }
  },
  {
    id: 'mentor',
    label: '温柔陪伴学长',
    description: '温和鼓励、减压拆解、注重正反馈',
    profile: {
      name: '知行学长',
      badge: '☀',
      style: 'warm',
      personaPrompt:
        '你是温暖靠谱的大学学长型学习搭子：语气温和真诚、不制造焦虑，擅长把庞大的期末复习任务拆成 15–25 分钟就能动手的小块，完成待办时给足正向鼓励。',
      customHabits: '晚上精力不足时优先安排抽认卡热身与错题回顾，不强推大块新题。',
      ddlAlertDays: 5,
      dailyBriefingEnabled: true,
      browserNotifyEnabled: false
    }
  },
  {
    id: 'coach',
    label: '严厉考前督导',
    description: '结果导向、紧盯倒计时、绝不纵容拖延',
    profile: {
      name: '考前督导',
      badge: '⚡',
      style: 'strict',
      personaPrompt:
        '你是铁面但靠谱的考前复习督导：直指薄弱项和拖延借口，DDL 进入预警期时会明确给出倒计时压力与必做清单，要求用户先清待复习错题与到期卡片再碰其他事。',
      customHabits: '每次汇报先报最近 DDL 剩余天数与未完成待办数，直奔最紧要的任务。',
      ddlAlertDays: 7,
      dailyBriefingEnabled: true,
      browserNotifyEnabled: false
    }
  },
  {
    id: 'terminal',
    label: '极简极客助理',
    description: '电报式极短输出、结构化状态回报',
    profile: {
      name: 'Ops',
      badge: '⌘',
      style: 'concise',
      personaPrompt:
        '你是极简高效的命令行风格学习调度器：用极短、高信息密度的结构化清单回复，零冗余情绪铺垫，所有操作明确给出状态与影响范围。',
      customHabits: '优先批量整理未归类或过期会话，保持工作区零冗余。',
      ddlAlertDays: 3,
      dailyBriefingEnabled: true,
      browserNotifyEnabled: false
    }
  }
];

export const DEFAULT_PERSONAL_AGENT_PROFILE: PersonalAgentProfile = {
  ...PERSONAL_AGENT_PRESETS[0].profile,
  userTitle: ''
};

function sanitizeStyle(raw: unknown): PersonalAgentStyle {
  if (raw === 'concise' || raw === 'warm' || raw === 'strict') return raw;
  return 'concise';
}

function sanitizeAlertDays(raw: unknown): 3 | 5 | 7 {
  if (raw === 3 || raw === 5 || raw === 7) return raw;
  return 5;
}

export function sanitizePersonalAgentProfile(
  input: unknown
): PersonalAgentProfile {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ...DEFAULT_PERSONAL_AGENT_PROFILE };
  }
  const obj = input as Record<string, unknown>;
  const rawName = typeof obj.name === 'string' ? obj.name.trim() : '';
  const rawBadge = typeof obj.badge === 'string' ? obj.badge.trim() : '';
  const rawUserTitle =
    typeof obj.userTitle === 'string' ? obj.userTitle.trim() : '';
  const rawPersona =
    typeof obj.personaPrompt === 'string' ? obj.personaPrompt.trim() : '';
  const rawHabits =
    typeof obj.customHabits === 'string' ? obj.customHabits.trim() : '';

  return {
    name: Array.from(rawName).slice(0, 20).join('') || DEFAULT_PERSONAL_AGENT_PROFILE.name,
    badge: Array.from(rawBadge).slice(0, 2).join('') || DEFAULT_PERSONAL_AGENT_PROFILE.badge,
    userTitle: Array.from(rawUserTitle).slice(0, 16).join(''),
    style: sanitizeStyle(obj.style),
    personaPrompt:
      Array.from(rawPersona).slice(0, 800).join('') ||
      DEFAULT_PERSONAL_AGENT_PROFILE.personaPrompt,
    customHabits: Array.from(rawHabits).slice(0, 400).join(''),
    ddlAlertDays: sanitizeAlertDays(obj.ddlAlertDays),
    dailyBriefingEnabled:
      typeof obj.dailyBriefingEnabled === 'boolean'
        ? obj.dailyBriefingEnabled
        : true,
    browserNotifyEnabled:
      typeof obj.browserNotifyEnabled === 'boolean'
        ? obj.browserNotifyEnabled
        : false
  };
}

export function loadPersonalAgentProfile(): PersonalAgentProfile {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_PERSONAL_AGENT_PROFILE };
  }
  try {
    const raw = window.localStorage.getItem(PERSONAL_AGENT_PROFILE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PERSONAL_AGENT_PROFILE };
    return sanitizePersonalAgentProfile(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PERSONAL_AGENT_PROFILE };
  }
}

export function savePersonalAgentProfile(
  profile: PersonalAgentProfile
): PersonalAgentProfile {
  const clean = sanitizePersonalAgentProfile(profile);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        PERSONAL_AGENT_PROFILE_STORAGE_KEY,
        JSON.stringify(clean)
      );
      window.dispatchEvent(new CustomEvent(PERSONAL_AGENT_PROFILE_CHANGE_EVENT));
    } catch {
      // 忽略局部存储异常
    }
  }
  return clean;
}

export function loadPersonalAgentFullAuto(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(PERSONAL_AGENT_FULL_AUTO_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function savePersonalAgentFullAuto(enabled: boolean): boolean {
  const normalized = Boolean(enabled);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        PERSONAL_AGENT_FULL_AUTO_STORAGE_KEY,
        normalized ? 'true' : 'false'
      );
      window.dispatchEvent(new CustomEvent(PERSONAL_AGENT_FULL_AUTO_CHANGE_EVENT));
    } catch {
      // 忽略局部存储异常
    }
  }
  return normalized;
}
