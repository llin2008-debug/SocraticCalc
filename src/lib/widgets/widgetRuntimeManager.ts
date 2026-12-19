export const MAX_CONCURRENT_WIDGETS = 3;

interface ActiveWidgetEntry {
  instanceId: string;
  suspend: () => void;
}

const activeWidgets: ActiveWidgetEntry[] = [];
const freshlyInvokedInstanceKeys = new Set<string>();

/**
 * 标记本次会话运行时新唤起的 widget instanceKey：
 * - 页面刷新后该内存集合自动清空，因此所有历史恢复的 widget 一律默认为「点击运行」
 */
export function markWidgetFreshlyInvoked(instanceKey: string): void {
  if (instanceKey) {
    freshlyInvokedInstanceKeys.add(instanceKey);
  }
}

export function isWidgetFreshlyInvoked(instanceKey: string): boolean {
  return freshlyInvokedInstanceKeys.has(instanceKey);
}

/**
 * 注册一个进入运行态的沙箱 iframe 实例。
 * 若同时在线实例超过 MAX_CONCURRENT_WIDGETS（3），自动挂起最早启动的实例。
 */
export function registerActiveWidget(
  instanceId: string,
  suspend: () => void
): void {
  const existingIdx = activeWidgets.findIndex(
    (entry) => entry.instanceId === instanceId
  );
  if (existingIdx !== -1) {
    activeWidgets.splice(existingIdx, 1);
  }
  activeWidgets.push({ instanceId, suspend });

  while (activeWidgets.length > MAX_CONCURRENT_WIDGETS) {
    const oldest = activeWidgets.shift();
    if (oldest && oldest.instanceId !== instanceId) {
      oldest.suspend();
    }
  }
}

export function unregisterActiveWidget(instanceId: string): void {
  const idx = activeWidgets.findIndex(
    (entry) => entry.instanceId === instanceId
  );
  if (idx !== -1) {
    activeWidgets.splice(idx, 1);
  }
}

export function getActiveWidgetCount(): number {
  return activeWidgets.length;
}
