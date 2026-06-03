export const TASK_ROW_SWIPE_ACTION_FALLBACK_MS = 650;

type TimeoutId = ReturnType<typeof setTimeout>;

interface SwipeActionScheduler {
  setTimeout: (callback: () => void, ms: number) => TimeoutId;
  clearTimeout: (id: TimeoutId) => void;
}

const defaultScheduler: SwipeActionScheduler = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (id) => clearTimeout(id),
};

export function createTaskRowSwipeActionCommitter(
  commitAction: () => void,
  fallbackMs = TASK_ROW_SWIPE_ACTION_FALLBACK_MS,
  scheduler: SwipeActionScheduler = defaultScheduler,
) {
  let committed = false;
  const fallbackId = scheduler.setTimeout(commit, fallbackMs);

  function commit() {
    if (committed) return;
    committed = true;
    scheduler.clearTimeout(fallbackId);
    commitAction();
  }

  return { commit };
}
