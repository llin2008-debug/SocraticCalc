/**
 * 移动端触控环境判定与软键盘防误弹辅助工具
 * - 命中 pointer: coarse 或视口宽度 < 768px 时视为移动端：禁止任何自动聚焦，仅用户主动点击输入框时弹出键盘
 * - 切页/切换视图时主动 blur 当前激活元素，收起残留软键盘
 */

export const MOBILE_TOUCH_BREAKPOINT_PX = 768;
export const MOBILE_CAPTURE_BREAKPOINT_PX = 1024;

export interface ViewportMatchEnv {
  innerWidth?: number;
  matchMedia?: (query: string) => { matches: boolean };
}

/**
 * 判断当前是否处于移动/触控环境（pointer: coarse 或 innerWidth < 768）。
 */
export function isMobileTouchViewport(env?: ViewportMatchEnv): boolean {
  const width =
    typeof env?.innerWidth === 'number'
      ? env.innerWidth
      : typeof window !== 'undefined'
        ? window.innerWidth
        : 1024;
  if (width < MOBILE_TOUCH_BREAKPOINT_PX) {
    return true;
  }

  const mm =
    env?.matchMedia ??
    (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia.bind(window)
      : undefined);

  if (mm) {
    try {
      if (mm('(pointer: coarse)').matches) {
        return true;
      }
    } catch {
      // 忽略受限环境 matchMedia 异常
    }
  }

  return false;
}

/**
 * 判断传图/附件入口是否应弹出移动端「拍照 / 相册」双项悬浮菜单：
 * - 命中视口宽度 < 1024px (< lg) 或 `(pointer: coarse)` 触控设备时返回 true；
 * - 桌面宽屏精细指针设备返回 false，保持单击直开文件选择器。
 */
export function shouldUseMobileCaptureMenu(env?: ViewportMatchEnv): boolean {
  const width =
    typeof env?.innerWidth === 'number'
      ? env.innerWidth
      : typeof window !== 'undefined'
        ? window.innerWidth
        : 1024;
  if (width < MOBILE_CAPTURE_BREAKPOINT_PX) {
    return true;
  }

  const mm =
    env?.matchMedia ??
    (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia.bind(window)
      : undefined);

  if (mm) {
    try {
      if (mm('(pointer: coarse)').matches) {
        return true;
      }
    } catch {
      // 忽略受限环境 matchMedia 异常
    }
  }

  return false;
}

/**
 * 仅在非移动/非触控桌面环境下允许自动聚焦。
 */
export function shouldAllowAutoFocus(env?: ViewportMatchEnv): boolean {
  return !isMobileTouchViewport(env);
}

/**
 * PersonalAgentPane 的 DDL/待办面板默认展开状态：
 * 移动端（innerWidth < 768）默认折叠，桌面端默认展开。
 */
export function getDefaultAgentPlanExpanded(viewportWidth?: number): boolean {
  const width =
    typeof viewportWidth === 'number'
      ? viewportWidth
      : typeof window !== 'undefined'
        ? window.innerWidth
        : 1024;
  return width >= MOBILE_TOUCH_BREAKPOINT_PX;
}

/**
 * 仅桌面端聚焦目标元素，移动端静默跳过，避免切页或弹层触发软键盘。
 */
export function focusElementIfDesktop(
  el: { focus: (options?: FocusOptions) => void } | null | undefined,
  options: FocusOptions = { preventScroll: true },
  env?: ViewportMatchEnv
): boolean {
  if (!el || !shouldAllowAutoFocus(env)) return false;
  try {
    el.focus(options);
    return true;
  } catch {
    return false;
  }
}

/**
 * 收起当前残留焦点与移动端软键盘。
 */
export function blurActiveElement(
  doc?: { activeElement?: unknown } | null
): void {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : null);
  if (!targetDoc) return;
  try {
    (targetDoc.activeElement as HTMLElement | null)?.blur?.();
  } catch {
    // 忽略异常
  }
}
