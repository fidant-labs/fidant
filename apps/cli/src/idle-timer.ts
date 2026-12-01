// A deadline that runs only while nobody is on the link: `--wait` limits how long
// the sender waits for a recipient, never a transfer that has started.

export type IdleTimer = {
  /** Call on every change: the timer runs while `idle`, and starts over after a drop. */
  update(idle: boolean): void;
  stop(): void;
};

export function idleTimer(ms: number, onExpire: () => void): IdleTimer {
  let handle: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    clearTimeout(handle);
    handle = undefined;
  };
  const start = () => {
    handle ??= setTimeout(() => {
      handle = undefined;
      onExpire();
    }, ms);
  };
  start();
  return {
    update(idle) {
      if (idle) {
        start();
      } else {
        clear();
      }
    },
    stop: clear,
  };
}
