// Collects a group's submissions on one request link (fidant request --group, 0128): one receiver
// (receiver.ts) per submission, each with its own pin, files and cleanup, so one that fails touches
// no other. One receiver waits parked on the link, and the next one parks once it is paired, while
// groupWaits allows: at most MAX_GROUP_PAIRINGS at once, `max` saved, and their files plus
// what each receiver reserves within MAX_GROUP_TAB_BYTES. The request page's group card
// (apps/web/src/pages/request/RequestLink.tsx) does the same with its receive pages.
//
// A submission counts as soon as its files are saved. Its receiver then holds its socket
// for up to 5 s (0124 point 6), which takes no place among the 4, and which the collector waits for only before it ends.
//
// An answer that its sender sends again because the receipt was lost isn't saved a second time and
// takes no place (0235). A receiver parked anew gets that sender at once, in place of the one that
// waits, which would get it only after 30 s (0255).
//
// It ends when the link is full, when close() or stop() ended its last receiver, or after a
// receiver ended in a way that every later one would. It logs nothing.

import { MAX_GROUP_FILES_BYTES } from "@fidant/transfer/bundle";
import { groupWaits } from "@fidant/transfer/group-caps";
import {
  type Receiver,
  type ReceiverEnd,
  type ReceiverEvent,
  type ReceiverOptions,
  receiveRequest,
} from "./receiver.ts";

/** Before parking again after a receiver that ended before it was paired (0118 point 4). */
const REPARK_MS = 5000;
/** How long accepted files may take after close() (0128 point 4). */
const DRAIN_MS = 300_000;

/** What one receiver says, from its first `waiting` to its end. */
export type Report = {
  /** Every event but `saved` and `repeated`, which are ends. */
  onEvent(event: ReceiverEvent): void;
  /** Said once: when its files are saved, or when the receiver ended any other way. */
  onEnd(end: ReceiverEnd): void;
};

export type CollectorEnd = {
  /** How many submissions were saved. */
  saved: number;
  /** Why it stopped early: the server can't hold a request, or the folder or disk takes no file. */
  problem?: "old-server" | "save";
};

export type Collector = {
  /** Resolves once the last receiver ended and nothing parks any more. */
  done: Promise<CollectorEnd>;
  /** Takes no new submission; accepted files get DRAIN_MS to finish. */
  close(): void;
  /** Stops every receiver at once; resolves with `done`. */
  stop(): Promise<CollectorEnd>;
};

export function collectRequest(
  options: Omit<ReceiverOptions, "onEvent" | "group" | "listed"> & {
    /** The most submissions the link takes (0222); MAX_SUBMISSIONS when left out. */
    max?: number;
    /** Called for each receiver as it parks. */
    report(): Report;
    /** For tests. */
    receive?: typeof receiveRequest;
  },
): Collector {
  const { report, receive = receiveRequest, max, ...receiverOptions } = options;
  /** What each receiver reserves until its offer says the files' size. */
  const reserved = options.maxSize ?? MAX_GROUP_FILES_BYTES;
  /** Each sender key's latest saved answer, in memory until the run ends (0235). */
  const listed = new Map<string, string>();
  /** The receivers that haven't saved their files or ended, at most one of them not paired. */
  const runs = new Map<Receiver, { paired: boolean; accepted: boolean }>();
  /** How many receivers aren't done: `runs`, and those that delivered and hold their socket. */
  let open = 0;
  let saved = 0;
  /** The bytes of the saved files. */
  let held = 0;
  let problem: CollectorEnd["problem"];
  let closing = false;
  let repark: ReturnType<typeof setTimeout> | undefined;
  let drain: ReturnType<typeof setTimeout> | undefined;
  const { promise: done, resolve } = Promise.withResolvers<CollectorEnd>();

  /** Parks one more receiver, unless one is parked or there is no room for it. */
  const park = () => {
    clearTimeout(repark);
    repark = undefined;
    if (
      closing ||
      [...runs.values()].some((run) => !run.paired) ||
      !groupWaits(saved, runs.size, held, reserved, max)
    ) {
      return;
    }
    const run = { paired: false, accepted: false };
    /** The files' total size, once the offer says it; until then what the receiver reserves. */
    let size = reserved;
    const { onEvent, onEnd } = report();
    const receiver = receive({
      ...receiverOptions,
      group: true,
      listed,
      onEvent: (event) => {
        if (event.type === "saved" || event.type === "repeated") {
          ended(event);
          return;
        }
        onEvent(event);
        if (event.type === "paired" && !run.paired) {
          run.paired = true;
          park();
        } else if (event.type === "sender-key") {
          run.accepted = true;
        } else if (event.type === "receipt-lost") {
          for (const [parked, { paired }] of runs) {
            if (!paired) {
              runs.delete(parked);
              void parked.stop();
            }
          }
          park();
        } else if (event.type === "offer") {
          size = event.size;
        }
      },
    });
    runs.set(receiver, run);
    open++;
    const ended = (end: ReceiverEnd) => {
      if (!runs.delete(receiver)) {
        // Told when its files were saved, or came again.
        return;
      }
      onEnd(end);
      if (end.type === "saved") {
        saved++;
        held += size;
      } else if (end.type === "error" && (end.problem === "old-server" || end.problem === "save")) {
        problem ??= end.problem;
        close();
      }
      if (run.paired) {
        park();
      } else if (!closing) {
        repark = setTimeout(() => {
          park();
          finish();
        }, REPARK_MS);
      }
    };
    void receiver.done.then((end) => {
      ended(end);
      open--;
      finish();
    });
  };

  /** Ends the collecting once every receiver is done and none is due. */
  const finish = () => {
    if (open === 0 && repark === undefined) {
      clearTimeout(drain);
      resolve({ saved, ...(problem && { problem }) });
    }
  };

  /** Parks no more, and stops every receiver, or only those that accepted no file. */
  const windDown = (all: boolean) => {
    closing = true;
    clearTimeout(repark);
    repark = undefined;
    for (const [receiver, run] of runs) {
      if (all || !run.accepted) {
        void receiver.stop();
      }
    }
    finish();
  };
  const stop = () => {
    clearTimeout(drain);
    windDown(true);
    return done;
  };
  const close = () => {
    if (!closing) {
      drain = setTimeout(stop, DRAIN_MS);
      windDown(false);
    }
  };

  park();
  return { done, close, stop };
}
