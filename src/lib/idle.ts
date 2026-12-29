/**
 * Reports when someone stops using the app, and when they come back. Kept apart from
 * the browser so it can be tested with a fake clock.
 */
export function createIdleWatcher(idleAfterMs: number, onChange: (idle: boolean) => void) {
  let lastActive = Date.now();
  let idle = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const check = () => {
    const remaining = lastActive + idleAfterMs - Date.now();
    if (remaining > 0) {
      timer = setTimeout(check, remaining);
    } else {
      timer = undefined;
      idle = true;
      onChange(true);
    }
  };
  timer = setTimeout(check, idleAfterMs);

  return {
    /** Cheap enough to call on every pointer move: it usually only notes the time. */
    active() {
      // A sleeping laptop also pauses timers, so check the clock too.
      const wasAway = idle || Date.now() - lastActive >= idleAfterMs;
      lastActive = Date.now();
      if (!wasAway) return;
      idle = false;
      clearTimeout(timer);
      timer = setTimeout(check, idleAfterMs);
      onChange(false);
    },
    stop: () => clearTimeout(timer),
  };
}
