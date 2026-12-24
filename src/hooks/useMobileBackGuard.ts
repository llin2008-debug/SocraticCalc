import { useEffect, useRef, useState } from 'react';

export const MOBILE_BACK_EXIT_WINDOW_MS = 2000;
export const MOBILE_BACK_GUARD_MEDIA_QUERY = '(max-width: 1023px)';

export interface MobileBackGuardState {
  hasOpenOverlay: boolean;
  activeTab: string;
  lastExitPromptAt: number | null;
  nowMs: number;
  exitWindowMs?: number;
}

export type MobileBackAction =
  | 'close_overlay'
  | 'navigate_home'
  | 'prompt_exit'
  | 'allow_exit';

/**
 * 移动端防误触返回纯决策函数（分层优先级）：
 * 1. 若有已打开的弹层/抽屉 -> 优先关闭弹层；
 * 2. 若无弹层且不在 home 标签页 -> 优先切回 home；
 * 3. 若已在顶层 home 且距上次提示超出窗口（或未提示） -> 弹出轻量退出提示；
 * 4. 若在窗口内二次返回 -> 放行退出。
 */
export function resolveMobileBackAction(
  state: MobileBackGuardState
): MobileBackAction {
  if (state.hasOpenOverlay) {
    return 'close_overlay';
  }
  if (state.activeTab !== 'home') {
    return 'navigate_home';
  }
  const windowMs = state.exitWindowMs ?? MOBILE_BACK_EXIT_WINDOW_MS;
  if (
    state.lastExitPromptAt !== null &&
    state.nowMs >= state.lastExitPromptAt &&
    state.nowMs - state.lastExitPromptAt <= windowMs
  ) {
    return 'allow_exit';
  }
  return 'prompt_exit';
}

interface GuardHistoryState {
  __scBackGuard?: boolean;
}

function isGuardHistoryState(state: unknown): boolean {
  return Boolean(
    state &&
      typeof state === 'object' &&
      (state as GuardHistoryState).__scBackGuard === true
  );
}

function pushGuardHistoryEntry(): void {
  if (typeof window === 'undefined') return;
  if (isGuardHistoryState(window.history.state)) return;
  try {
    window.history.pushState({ __scBackGuard: true }, '');
  } catch {
    // 某些受限沙箱环境可能拒绝 pushState，静默降级
  }
}

export interface UseMobileBackGuardOptions {
  hasOpenOverlay: boolean;
  activeTab: string;
  onCloseTopOverlay: () => void;
  onNavigateHome: () => void;
  exitWindowMs?: number;
}

/**
 * 移动端防误触返回 Hook（仅在 max-width: 1023px 生效，绝不干扰桌面端历史导航）。
 */
export function useMobileBackGuard({
  hasOpenOverlay,
  activeTab,
  onCloseTopOverlay,
  onNavigateHome,
  exitWindowMs = MOBILE_BACK_EXIT_WINDOW_MS
}: UseMobileBackGuardOptions): { exitToastVisible: boolean } {
  const [exitToastVisible, setExitToastVisible] = useState(false);

  const latestRef = useRef({
    hasOpenOverlay,
    activeTab,
    onCloseTopOverlay,
    onNavigateHome,
    exitWindowMs
  });
  latestRef.current = {
    hasOpenOverlay,
    activeTab,
    onCloseTopOverlay,
    onNavigateHome,
    exitWindowMs
  };

  const lastExitPromptAtRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const bypassTimerRef = useRef<number | null>(null);
  const bypassingRef = useRef(false);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }

    const mql = window.matchMedia(MOBILE_BACK_GUARD_MEDIA_QUERY);

    const clearExitPrompt = () => {
      lastExitPromptAtRef.current = null;
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      setExitToastVisible(false);
    };

    if (mql.matches) {
      pushGuardHistoryEntry();
    }

    const handleMediaChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        pushGuardHistoryEntry();
      } else {
        clearExitPrompt();
      }
    };

    const handlePopState = () => {
      if (!mql.matches) {
        return;
      }

      if (bypassingRef.current) {
        bypassingRef.current = false;
        if (bypassTimerRef.current !== null) {
          window.clearTimeout(bypassTimerRef.current);
          bypassTimerRef.current = null;
        }
        return;
      }

      const current = latestRef.current;
      const nowMs = Date.now();
      const action = resolveMobileBackAction({
        hasOpenOverlay: current.hasOpenOverlay,
        activeTab: current.activeTab,
        lastExitPromptAt: lastExitPromptAtRef.current,
        nowMs,
        exitWindowMs: current.exitWindowMs
      });

      if (action === 'close_overlay') {
        clearExitPrompt();
        current.onCloseTopOverlay();
        pushGuardHistoryEntry();
        return;
      }

      if (action === 'navigate_home') {
        clearExitPrompt();
        current.onNavigateHome();
        pushGuardHistoryEntry();
        return;
      }

      if (action === 'prompt_exit') {
        clearExitPrompt();
        lastExitPromptAtRef.current = nowMs;
        setExitToastVisible(true);
        toastTimerRef.current = window.setTimeout(() => {
          lastExitPromptAtRef.current = null;
          toastTimerRef.current = null;
          setExitToastVisible(false);
        }, current.exitWindowMs);
        pushGuardHistoryEntry();
        return;
      }

      // allow_exit：窗口内二次返回，不再补回守卫，放行并主动再退一步完成真实退出/回退
      clearExitPrompt();
      bypassingRef.current = true;
      if (bypassTimerRef.current !== null) {
        window.clearTimeout(bypassTimerRef.current);
      }
      bypassTimerRef.current = window.setTimeout(() => {
        bypassingRef.current = false;
        bypassTimerRef.current = null;
      }, 300);
      window.history.back();
    };

    window.addEventListener('popstate', handlePopState);
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handleMediaChange);
    } else if (typeof mql.addListener === 'function') {
      mql.addListener(handleMediaChange);
    }

    return () => {
      window.removeEventListener('popstate', handlePopState);
      if (typeof mql.removeEventListener === 'function') {
        mql.removeEventListener('change', handleMediaChange);
      } else if (typeof mql.removeListener === 'function') {
        mql.removeListener(handleMediaChange);
      }
      clearExitPrompt();
      if (bypassTimerRef.current !== null) {
        window.clearTimeout(bypassTimerRef.current);
        bypassTimerRef.current = null;
      }
      bypassingRef.current = false;
    };
  }, []);

  return { exitToastVisible };
}
