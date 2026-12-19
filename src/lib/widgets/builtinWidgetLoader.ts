import { BUILTIN_WIDGET_IDS } from '../plugins/pluginRepo';
import type { WidgetSourceBundle } from './widgetSrcdocBuilder';

/**
 * 动态懒加载官方内置数学沙箱组件 ?raw 源码，确保不打进首屏主包
 */
export async function loadBuiltinWidgetSource(
  widgetId: string
): Promise<WidgetSourceBundle | null> {
  if (widgetId === BUILTIN_WIDGET_IDS.FUNCTION_PLOT) {
    const mod = await import('./builtin/functionPlotLoader');
    return mod.FUNCTION_PLOT_SOURCE;
  }
  if (widgetId === BUILTIN_WIDGET_IDS.MATRIX_RREF) {
    const mod = await import('./builtin/matrixRrefLoader');
    return mod.MATRIX_RREF_SOURCE;
  }
  return null;
}
