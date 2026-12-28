import { useEffect, useState } from 'react';
import { getLocalDateKey } from '../lib/db/studyPlanRepo';

/**
 * 响应本地跨午夜（00:00）与页面切回前台的实时日期键 Hook（YYYY-MM-DD）
 * - 避免长时间挂起或跨零点不刷新导致今日计划/学习盒仍停留在昨日
 */
export function useLiveTodayKey(): string {
  const [todayKey, setTodayKey] = useState<string>(() => getLocalDateKey());

  useEffect(() => {
    let midnightTimer: number | null = null;

    const syncNow = () => {
      const next = getLocalDateKey();
      setTodayKey((prev) => (prev === next ? prev : next));
    };

    const scheduleNextMidnight = () => {
      if (midnightTimer !== null) {
        window.clearTimeout(midnightTimer);
      }
      const now = new Date();
      const nextMidnight = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
        0,
        0,
        1
      );
      const delayMs = Math.max(1000, nextMidnight.getTime() - now.getTime());
      midnightTimer = window.setTimeout(() => {
        syncNow();
        scheduleNextMidnight();
      }, delayMs);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncNow();
        scheduleNextMidnight();
      }
    };

    const handleFocus = () => {
      syncNow();
    };

    scheduleNextMidnight();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocus);

    return () => {
      if (midnightTimer !== null) {
        window.clearTimeout(midnightTimer);
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
    };
  }, []);

  return todayKey;
}
