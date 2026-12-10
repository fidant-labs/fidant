// A deadline that runs only while the sender is idle: `--wait` limits how long it waits
// for a recipient to open the link and press Receive, never a download under way. In
// `fidant request` it limits the wait until a sender's offer is accepted, and each question about a
// safety number or a file starts a full window again (0126, 0132). With `--group` it
// limits the whole collecting (0128).

export type IdleTimer = {
  /** Stops the running window, if any, and starts a full new one if `idle`. */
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
    handle = setTimeout(() => {
      handle = undefined;
      onExpire();
    }, ms);
  };
  start();
  return {
    update(idle) {
      clear();
      if (idle) {
        start();
      }
    },
    stop: clear,
  };
}
