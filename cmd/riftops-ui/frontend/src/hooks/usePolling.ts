import { useEffect, useRef } from 'react';

/**
 * Runs `task` on a fixed interval while `enabled` is true, skipping ticks while
 * the document is hidden and refreshing once when visibility returns.
 */
export function usePolling(task: () => void | Promise<void>, intervalMs: number, enabled = true) {
  const taskRef = useRef(task);
  taskRef.current = task;

  useEffect(() => {
    if (!enabled || intervalMs <= 0) return;

    const runIfVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      void taskRef.current();
    };

    const timer = window.setInterval(runIfVisible, intervalMs);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void taskRef.current();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [enabled, intervalMs]);
}
