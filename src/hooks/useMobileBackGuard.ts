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

export interface GuardHistoryState {
  __scBackGuard?: boolean;
  armedByUser?: boolean;
  [key: string]: unknown;
}

export interface HistoryLike {
  readonly state: unknown;
  pushState: (data: unknown, unused: string, url?: string | URL | null) => void;
  back?: () => void;
}

export function isGuardHistoryState(state: unknown): boolean {
  return Boolean(
    state &&
      typeof state === 'object' &&
      (state as GuardHistoryState).__scBackGuard === true
  );
}

export function isUserArmedGuardHistoryState(state: unknown): boolean {
  return Boolean(
    isGuardHistoryState(state) &&
      (state as GuardHistoryState).armedByUser === true
  );
}

/**
 * 压入移动端返回守卫哨兵：
 * - armedByUser=false：初始挂载哨兵（仅当当前历史态尚无任何守卫时压入）；
 * - armedByUser=true：用户激活态补压（仅当当前尚未持有 armedByUser=true 的激活哨兵时压入，绝不重复压栈）。
 * 返回本次是否实际执行了 pushState。
 */
export function pushGuardHistoryEntry(options?: {
  armedByUser?: boolean;
  historyObj?: HistoryLike;
}): boolean {
  const hist =
    options?.historyObj ??
    (typeof window !== 'undefined' ? window.history : undefined);
  if (!hist) return false;

  const armedByUser = Boolean(options?.armedByUser);
  if (armedByUser) {
    if (isUserArmedGuardHistoryState(hist.state)) {
      return false;
    }
  } else if (isGuardHistoryState(hist.state)) {
    return false;
  }

  const baseState =
    hist.state && typeof hist.state === 'object' && !Array.isArray(hist.state)
      ? (hist.state as Record<string, unknown>)
      : {};
  const nextState: GuardHistoryState = armedByUser
    ? { ...baseState, __scBackGuard: true, armedByUser: true }
    : { ...baseState, __scBackGuard: true };

  try {
    hist.pushState(nextState, '');
    return true;
  } catch {
    // 某些受限沙箱环境可能拒绝 pushState，静默降级
    return false;
  }
}

export interface ActivationTargetLike {
  addEventListener: (
    type: string,
    listener: EventListener,
    options?: AddEventListenerOptions | boolean
  ) => void;
  removeEventListener: (
    type: string,
    listener: EventListener,
    options?: EventListenerOptions | boolean
  ) => void;
}

export interface UserActivationGuardArmer {
  /** 打开任意弹层/抽屉/模态框时顺手补压（若尚未持有激活哨兵） */
  armFromOverlayOpen: () => boolean;
  /** 销毁并移除尚未触发的一次性交互监听 */
  dispose: () => void;
  /** 当前是否已经历真实用户激活 */
  hasUserActivated: () => boolean;
}

/**
 * 绑定一次性 User Activation 返回哨兵补压器：
 * - 监听 pointerdown / keydown（{ capture: true, passive: true }）；
 * - 首次真实用户交互后若当前尚未持有 armedByUser=true 哨兵，立即补压一次并移除监听，防止重复压栈导致需按 3 次才退出；
 * - 打开弹层/抽屉/模态框时若尚未持有激活哨兵也可顺手补压一次。
 */
export function attachUserActivationGuardArmer(params: {
  target: ActivationTargetLike;
  historyObj: HistoryLike;
  isGuardEnabled: () => boolean;
  initialActivated?: boolean;
  onUserActivated?: () => void;
}): UserActivationGuardArmer {
  const {
    target,
    historyObj,
    isGuardEnabled,
    initialActivated = false,
    onUserActivated
  } = params;

  const listenerOptions: AddEventListenerOptions = {
    capture: true,
    passive: true
  };

  let activated =
    initialActivated || isUserArmedGuardHistoryState(historyObj.state);
  let listenerAttached = false;

  const detach = () => {
    if (!listenerAttached) return;
    listenerAttached = false;
    target.removeEventListener('pointerdown', handleActivation, listenerOptions);
    target.removeEventListener('keydown', handleActivation, listenerOptions);
  };

  const handleActivation: EventListener = () => {
    activated = true;
    detach();
    if (isGuardEnabled()) {
      pushGuardHistoryEntry({ armedByUser: true, historyObj });
    }
    onUserActivated?.();
  };

  if (!activated) {
    listenerAttached = true;
    target.addEventListener('pointerdown', handleActivation, listenerOptions);
    target.addEventListener('keydown', handleActivation, listenerOptions);
  }

  return {
    armFromOverlayOpen: () => {
      if (!isGuardEnabled()) return false;
      activated = true;
      detach();
      const pushed = pushGuardHistoryEntry({ armedByUser: true, historyObj });
      onUserActivated?.();
      return pushed;
    },
    dispose: () => {
      detach();
    },
    hasUserActivated: () => activated
  };
}

function hasBrowserStickyActivation(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = (
    navigator as Navigator & {
      userActivation?: { hasBeenActive?: boolean };
    }
  ).userActivation;
  return Boolean(ua?.hasBeenActive);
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
 * - 解决 Chrome / Android PWA History Manipulation Intervention：在首次真实用户交互（pointerdown / keydown）
 *   或打开弹层/抽屉/模态框时补压带 armedByUser: true 的激活哨兵，且仅补压一次不重复压栈。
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
  const userActivatedRef = useRef(false);
  const mqlRef = useRef<MediaQueryList | null>(null);
  const armerRef = useRef<UserActivationGuardArmer | null>(null);

  const clearExitPrompt = () => {
    lastExitPromptAtRef.current = null;
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setExitToastVisible(false);
  };

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }

    const mql = window.matchMedia(MOBILE_BACK_GUARD_MEDIA_QUERY);
    mqlRef.current = mql;

    const alreadyActive =
      hasBrowserStickyActivation() ||
      isUserArmedGuardHistoryState(window.history.state);
    userActivatedRef.current = alreadyActive;

    if (mql.matches) {
      pushGuardHistoryEntry({ armedByUser: alreadyActive });
    }

    const armer = attachUserActivationGuardArmer({
      target: window,
      historyObj: window.history,
      isGuardEnabled: () => mql.matches,
      initialActivated: alreadyActive,
      onUserActivated: () => {
        userActivatedRef.current = true;
      }
    });
    armerRef.current = armer;

    const handleMediaChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        pushGuardHistoryEntry({ armedByUser: userActivatedRef.current });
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
        pushGuardHistoryEntry({ armedByUser: userActivatedRef.current });
        return;
      }

      if (action === 'navigate_home') {
        clearExitPrompt();
        current.onNavigateHome();
        pushGuardHistoryEntry({ armedByUser: userActivatedRef.current });
        return;
      }

      if (action === 'prompt_exit') {
        clearExitPrompt();
        lastExitPromptAtRef.current = nowMs;
        setExitToastVisible(true);
        // 在 2 秒确认窗口内暂不立即回压哨兵：
        // - Chrome Android PWA 中二次返回可直接跳过初始未激活栈并立即退出（共 2 次）；
        // - 非干预浏览器中二次返回若命中 popstate 则进入 allow_exit 放行退出（共 2 次）；
        // - 若超 2 秒用户未二次返回，则自动补回守卫哨兵恢复防误触保护。
        toastTimerRef.current = window.setTimeout(() => {
          lastExitPromptAtRef.current = null;
          toastTimerRef.current = null;
          setExitToastVisible(false);
          if (mql.matches) {
            pushGuardHistoryEntry({ armedByUser: userActivatedRef.current });
          }
        }, current.exitWindowMs);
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
      armer.dispose();
      armerRef.current = null;
      mqlRef.current = null;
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

  // 打开任意弹层/抽屉/模态框时，若尚未持有激活态哨兵，顺手补压一次并清掉残留退出提示
  useEffect(() => {
    if (!hasOpenOverlay) return;
    if (!mqlRef.current?.matches) return;
    clearExitPrompt();
    if (!isUserArmedGuardHistoryState(window.history.state)) {
      armerRef.current?.armFromOverlayOpen();
    }
  }, [hasOpenOverlay]);

  // 若用户在 2 秒退出提示窗口内切往非 home 标签页，清掉退出提示并重新挂回激活态哨兵
  useEffect(() => {
    if (activeTab === 'home') return;
    if (!mqlRef.current?.matches) return;
    clearExitPrompt();
    if (
      userActivatedRef.current &&
      !isUserArmedGuardHistoryState(window.history.state)
    ) {
      pushGuardHistoryEntry({ armedByUser: true });
    }
  }, [activeTab]);

  return { exitToastVisible };
}
