import { useEffect, useRef, useState } from 'react';

export const MOBILE_BACK_EXIT_WINDOW_MS = 2000;
export const MOBILE_BACK_GUARD_MEDIA_QUERY = '(max-width: 1023px)';

/**
 * 真正能授予触屏/桌面 User Activation 的交互事件：
 * - 注意：在 Chromium 触屏设备上，pointerdown / touchstart 并不会置位 navigator.userActivation.hasBeenActive
 *   （因为手指按下可能是滑动滚动），必须监听 pointerup / touchend / click / keydown 并校验激活态。
 */
export const USER_ACTIVATION_EVENTS = [
  'pointerup',
  'touchend',
  'click',
  'keydown'
] as const;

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

export function hasBrowserUserActivationApi(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = (
    navigator as Navigator & {
      userActivation?: { hasBeenActive?: boolean; isActive?: boolean };
    }
  ).userActivation;
  return Boolean(ua && typeof ua.hasBeenActive === 'boolean');
}

export function hasBrowserStickyActivation(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = (
    navigator as Navigator & {
      userActivation?: { hasBeenActive?: boolean; isActive?: boolean };
    }
  ).userActivation;
  return Boolean(ua?.hasBeenActive || ua?.isActive);
}

/**
 * 压入移动端返回守卫哨兵：
 * - armedByUser=false：旧环境无 userActivation API 时的挂载兜底哨兵；
 * - armedByUser=true：真实用户激活后的哨兵（若当前已持有 armedByUser=true 绝不重复压栈）。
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
  /** 打开任意弹层/抽屉/模态框时顺手补压（仅在已获得真实用户激活且尚未持有激活哨兵时执行） */
  armFromOverlayOpen: () => boolean;
  /** 销毁并移除尚未触发的一次性交互监听 */
  dispose: () => void;
  /** 当前是否已经历真实用户激活 */
  hasUserActivated: () => boolean;
}

/**
 * 绑定一次性 User Activation 返回哨兵补压器：
 * - 监听 pointerup / touchend / click / keydown（{ capture: true, passive: true }）；
 * - 强校验 isUserActivationReady()（浏览器支持 navigator.userActivation 时必须 hasBeenActive === true）：
 *   未获得激活态的触屏滑动绝不提前消耗监听、绝不压入会被 Chrome 跳过的假栈；
 * - 首次真实激活后立即补压一次 `{ ...guardState, __scBackGuard: true, armedByUser: true }` 并移除全部监听，
 *   防止重复压栈导致需按 3 次才退出。
 */
export function attachUserActivationGuardArmer(params: {
  target: ActivationTargetLike;
  historyObj: HistoryLike;
  isGuardEnabled: () => boolean;
  initialActivated?: boolean;
  isUserActivationReady?: () => boolean;
  onUserActivated?: () => void;
}): UserActivationGuardArmer {
  const {
    target,
    historyObj,
    isGuardEnabled,
    initialActivated = false,
    isUserActivationReady = () =>
      !hasBrowserUserActivationApi() || hasBrowserStickyActivation(),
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
    for (const evtName of USER_ACTIVATION_EVENTS) {
      target.removeEventListener(evtName, handleActivation, listenerOptions);
    }
  };

  const handleActivation: EventListener = () => {
    if (!isUserActivationReady()) {
      // 触屏滑动等未授予 User Activation 的事件，保持监听等待下一次真正点击
      return;
    }
    activated = true;
    detach();
    if (isGuardEnabled()) {
      pushGuardHistoryEntry({ armedByUser: true, historyObj });
    }
    onUserActivated?.();
  };

  if (!activated) {
    listenerAttached = true;
    for (const evtName of USER_ACTIVATION_EVENTS) {
      target.addEventListener(evtName, handleActivation, listenerOptions);
    }
  }

  return {
    armFromOverlayOpen: () => {
      if (!isGuardEnabled()) return false;
      if (!activated && !isUserActivationReady()) return false;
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

export interface UseMobileBackGuardOptions {
  hasOpenOverlay: boolean;
  activeTab: string;
  onCloseTopOverlay: () => void;
  onNavigateHome: () => void;
  exitWindowMs?: number;
}

/**
 * 移动端防误触返回 Hook（仅在 max-width: 1023px 生效，绝不干扰桌面端历史导航）。
 * - 解决 Chrome / Android PWA History Manipulation Intervention：
 *   不在未激活时压入会被跳过且污染栈深的假记录，而是在首次真正触发 User Activation
 *   （pointerup / touchend / click / keydown 且 navigator.userActivation.hasBeenActive === true）
 *   或打开弹层/抽屉时精准补压 1 条激活态哨兵，确保首次返回稳定拦截、二次返回立即退出。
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

    const uaApiSupported = hasBrowserUserActivationApi();
    const alreadyActive =
      hasBrowserStickyActivation() ||
      isUserArmedGuardHistoryState(window.history.state);
    userActivatedRef.current = alreadyActive;

    // 仅在已具备 User Activation（或旧浏览器无 userActivation API）时在挂载阶段压入初始哨兵；
    // 现代移动 Chrome 首次打开前不压未激活假栈，等待首次真实点击一次性精准补压，保证栈内仅 1 个有效哨兵
    if (mql.matches && (alreadyActive || !uaApiSupported)) {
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
        if (userActivatedRef.current || !uaApiSupported) {
          pushGuardHistoryEntry({ armedByUser: userActivatedRef.current });
        }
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
        // - 此时游标位于已激活的初始历史项，2 秒内二次返回直接原生退出 PWA/页面（共 2 次）；
        // - 若超 2 秒未二次返回，自动补回守卫哨兵恢复防误触保护。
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
