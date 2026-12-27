// Says when a page's or the CLI's sockets have been without the server for LOST_AFTER_MS. A page then
// shows its LostServer bar, and the CLI prints a line (serverLines in apps/cli/src/send-words.ts). The
// send and submit pages have one socket (use-sender.ts), and the Request a file page one per waiting
// link (pages/request/RequestLink.tsx).

/** How long the server may stay unreachable before anyone is told: short drops (a server restart) reconnect quietly. */
const LOST_AFTER_MS = 10_000;

export type ServerWatch = {
  /** The socket of `source` starts to open, which can hang without closing, or it closed and tries again. */
  lost(source?: unknown): void;
  /** The socket of `source` opened, or `source` needs the server no more. */
  clear(source?: unknown): void;
};

/** Calls `show(true)` once any source was lost for LOST_AFTER_MS, and `show(false)` once none is. */
export function serverWatch(show: (lost: boolean) => void): ServerWatch {
  const down = new Map<unknown, ReturnType<typeof setTimeout>>();
  return {
    lost(source) {
      if (!down.has(source)) {
        down.set(
          source,
          setTimeout(() => show(true), LOST_AFTER_MS),
        );
      }
    },
    clear(source) {
      clearTimeout(down.get(source));
      down.delete(source);
      if (down.size === 0) {
        show(false);
      }
    },
  };
}
