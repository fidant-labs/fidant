// `fidant <file>` without the menu (--print-links, 0061): one plain link, or one per `--to` name
// (0070), each sent to the first browser that opens it, with its files, a secret text
// or both. A view
// of the sender in sender.ts. With `target` (fidant submit, 0063) it sends on a request link instead,
// to the page that made the request, and hands out no link.

import type { RequestTarget } from "@fidant/transfer/request";
import {
  CHECK_LIMIT,
  CHECKSUM_MISMATCH,
  findRecipient,
  LINK_CLOSED,
  RECIPIENT_OUTDATED,
  type Recipient,
  SENDER_OUTDATED,
  TOO_SLOW,
  TOO_SMALL_FOR_TEXT,
  wentStraight,
} from "@fidant/transfer/sender-state";
import { REHOST_AFTER_MS } from "@fidant/transfer/signaling-client";
import { type IdleTimer, idleTimer } from "./idle-timer.ts";
import type { ChoiceField } from "./pick.ts";
import { createSender, type SenderInput, type SenderSeams } from "./sender.ts";
import type { SignalingServer } from "./signaling.ts";

/**
 * `unsendable`: the connection couldn't carry a secret text in one chunk, so nothing was sent.
 * `interrupted`: the wait ran out after a connection was lost once all of the file had gone out, so
 * it may have arrived (0223).
 * `outdated`: this CLI speaks an older frame version than the recipient's page;
 * `peer-outdated`: the recipient's page speaks an older one than this CLI.
 * `taken`: submitting to a request, the wait ran out while the server still refused the link,
 * because another connection holds it: most likely another sender. The server doesn't say when it
 * is this CLI's own old socket (0215), so a refusal just after a lost connection doesn't count.
 * `unfillable`: submitting to a request, its form asks for something this run doesn't send
 * (sender.ts's formProblem, 0107), so nothing was sent.
 * `used-up`: submitting to a request, its side connected as often as one run allows (0127).
 * `differs` and `no-number`: submitting to a request with the number asked about (0127), the
 * numbers differ, or the link is a group's and has none, so nothing was sent.
 * `too-slow`: submitting to a request, its side stopped the submission after accepting it, because
 * it took too long (0125) or its files are too large (0222), which the CLI can't tell apart.
 * `closed`: submitting to a request, its page proved that its link takes no more (0227).
 */
export type SendOutcome =
  | "delivered"
  | "declined"
  | "mismatch"
  | "unsendable"
  | "outdated"
  | "peer-outdated"
  | "failed"
  | "timeout"
  | "interrupted"
  | "taken"
  | "unfillable"
  | "used-up"
  | "differs"
  | "no-number"
  | "too-slow"
  | "closed";

/** The files at `paths`, then the secret `texts` (checked by secretProblem), or with `target` also `picks`, and how to send them. */
export type SendOptions = SenderInput & {
  /** Like https://fidant.se. The links are built on it. */
  origin: string;
  /** The signaling server to host the links on. */
  signalingUrl: string;
  relayUrls: SignalingServer["relayUrls"];
  relay?: boolean;
  /** The sender's own name, shown to the recipient. */
  from?: string;
  /**
   * One link per name, in this order. Empty: one unnamed link. The names stay in this
   * process: they go only to `log`, `onLink` and the results, never to the network.
   */
  names: readonly string[];
  /**
   * Called once per link, in `names` order, with its name ("" when unnamed) and its URL, which
   * carries its secret. Never called with `target`.
   */
  onLink?(name: string, url: string): void;
  /**
   * The job's side of a request link (request.ts's joinRequest): sends on the request's own
   * link to the page that made it, as one unnamed recipient. `names` must be empty.
   */
  target?: Pick<RequestTarget, "link" | "jobKey">;
  /** Status lines for a person; never file content or keys. */
  log(line: string): void;
  /**
   * Bytes a recipient has taken so far, out of `size`. With a secret in the send, `size` gives
   * the secret's length away: never show it. Never called when the answer to a request holds a
   * pick, or a text that was asked for: the size would narrow the pick down (0130 point 10).
   */
  onProgress?(name: string, sent: number, size: number): void;
  /** With `target`: the requester's name, once, if the form has one (sender.ts's onRequester). */
  onRequester?(name: string): void;
  /** With `target`: each field's label and kind, once (sender.ts's onLabel). */
  onLabel?(label: string): void;
  /** With `target`: asks about each connection's safety number until one matches (sender.ts's askNumber). `waitMs` stops as for `askText`. */
  askNumber?(number: string, signal: AbortSignal): Promise<boolean | undefined>;
  /**
   * With `target`: asks for the text of one field (sender.ts's askText). `waitMs` stops until it
   * settles, then starts over.
   */
  askText?(label: string, signal: AbortSignal): Promise<string>;
  /** With `target` and no `picks`: asks for the answer to one choice field (sender.ts's askPick), as `askText` does. */
  askPick?(field: ChoiceField, signal: AbortSignal): Promise<string>;
  /** With `target`: the connection's safety number, when the request's FORM asks for it (0120). */
  onCheckNumber?(number: string): void;
  /** Called once per recipient, as it ends, with the outcome and `straight` the result will carry. */
  onEnd?(name: string, outcome: SendOutcome, straight: boolean): void;
  /**
   * Milliseconds to wait, for each recipient on its own, while nobody is on its link or it has
   * yet to press Receive, starting over once the file is offered; a download under way is
   * never cut off, nor a person asked for a text or a pick (`askText`, `askPick`) or about the
   * safety number (`askNumber`).
   */
  waitMs?: number;
  signal?: AbortSignal;
  /**
   * Called once, after every `names` link is out and while the run goes on, with `add`, which
   * adds a recipient later in the run. Names are not checked here: the caller checks them.
   */
  onReady?(add: AddRecipient): void;
  /** For tests: the sender's seams (sender.ts). */
  sender?: SenderSeams;
};

/**
 * Adds a recipient named `name` to a running send. "added": its link went out through `onLink`,
 * it has its own `waitMs` from now, and the run waits for it like any other. "full": the sender
 * could add no more links (MAX_LINKS), and nothing changed. "ended": every recipient has ended or
 * the run was aborted, so nobody is added.
 */
export type AddRecipient = (name: string) => "added" | "full" | "ended";

/** How one recipient ended: `name` is "" for the unnamed link. `straight`: delivered, and all of it is known to have gone directly. */
export type SendResult = { name: string; outcome: SendOutcome; straight: boolean };

/** How a recipient's transfer ended, or undefined while it can still change. */
export function outcomeOf(recipient: Recipient): SendOutcome | undefined {
  switch (recipient.status) {
    case "delivered":
      return "delivered";
    case "declined":
      return "declined";
    case "failed":
      switch (recipient.error) {
        case CHECKSUM_MISMATCH:
          return "mismatch";
        case TOO_SMALL_FOR_TEXT:
          return "unsendable";
        case SENDER_OUTDATED:
          return "outdated";
        case RECIPIENT_OUTDATED:
          return "peer-outdated";
        case CHECK_LIMIT:
          return recipient.jobKey === undefined ? "failed" : "used-up";
        case TOO_SLOW:
          return "too-slow";
        case LINK_CLOSED:
          return "closed";
        default:
          return "failed";
      }
    default:
      return undefined;
  }
}

/** One link's view of its recipient while the run goes on. */
type Tracked = {
  name: string;
  linkId?: string;
  status: string;
  /** A connection was lost after all of the file had gone out. */
  interrupted?: true;
  sent: number;
  timer?: IdleTimer;
  outcome?: SendOutcome;
  straight: boolean;
};

/**
 * Sends the files at `paths`, then the secret `texts`, on one link per name (or one unnamed link),
 * each to the first browser that opens it, and to any recipient `onReady`'s `add` adds later.
 * Each recipient ends on its own; a link that ends other than delivered is removed while the
 * others go on (0070). Resolves once every recipient has ended, with their outcomes in `names`
 * order and then in the order they were added.
 */
export async function send(options: SendOptions): Promise<SendResult[]> {
  const { askNumber, askText, askPick } = options;
  const tracked: Tracked[] = (options.names.length > 0 ? options.names : [""]).map((name) => ({
    name,
    status: "",
    // Progress from 0 bytes comes before the form, so before it's known whether anything is asked for.
    sent: askText || askPick ? 0 : -1,
    straight: false,
  }));
  const byLink = new Map<string, Tracked>();
  let done = false;
  let resolve: () => void = () => {};
  const finished = new Promise<void>((r) => {
    resolve = r;
  });
  // Submitting, the last `already-hosted` that isn't put down to a lost connection. The server
  // answers each re-host, every REHOST_AFTER_MS, with one while another connection holds the
  // request's link, so one within two of them means it still does when the wait runs out (0063).
  let refusedAt: number | undefined;
  const taken = () => refusedAt !== undefined && Date.now() - refusedAt <= 2 * REHOST_AFTER_MS;
  // Set once the sender exists; nothing below calls it before then.
  let removeLink: (linkId: string) => void = () => {};

  // Idle while nobody is on the link or the recipient has yet to press Receive, unless the run
  // itself waits for a person to answer about the number, or to type a text or a pick.
  let asking = false;
  const idle = (t: Tracked) => !asking && (t.status === "waiting" || t.status === "offered");
  const setAsking = (on: boolean) => {
    asking = on;
    for (const t of tracked) {
      // An ended one's timer has stopped for good.
      if (!t.outcome) {
        t.timer?.update(idle(t));
      }
    }
  };
  // Whether the answer holds a pick or a text that was asked for: then no progress, whose size
  // would tell of it. formProblem sends no given picks to a form without a choice.
  let sizeHidden = (options.picks?.length ?? 0) > 0;
  /** `ask` with `waitMs` stopped until it settles. */
  const paused =
    <T>(ask: (about: T, signal: AbortSignal) => Promise<string>) =>
    async (about: T, signal: AbortSignal) => {
      sizeHidden = true;
      setAsking(true);
      try {
        return await ask(about, signal);
      } finally {
        setAsking(false);
      }
    };

  const end = (t: Tracked, outcome: SendOutcome, straight = false) => {
    if (t.outcome || done) {
      return;
    }
    t.outcome = outcome;
    t.straight = straight;
    t.timer?.stop();
    options.onEnd?.(t.name, outcome, straight);
    if (tracked.every((other) => other.outcome)) {
      done = true;
      resolve();
      return;
    }
    const { linkId } = t;
    if (outcome !== "delivered" && linkId) {
      // onChange runs inside the sender's dispatch, so remove the link after it returns.
      // A delivered link stays hosted, so a late join is told "used".
      queueMicrotask(() => {
        if (!done) {
          removeLink(linkId);
        }
      });
    }
  };

  // "The recipient" for the unnamed link, as before; "Anna:" for a named one.
  const said = (t: Tracked, named: string, unnamed: string) =>
    t.name ? `${t.name}: ${named}` : unnamed;

  const input: SenderInput = {
    ...(options.paths && { paths: options.paths }),
    ...(options.texts && { texts: options.texts }),
    ...(options.picks && { picks: options.picks }),
  };
  const sender = await createSender({
    ...options.sender,
    ...input,
    origin: options.origin,
    signalingUrl: options.signalingUrl,
    relayUrls: options.relayUrls,
    relay: options.relay ?? false,
    ...(options.from && { from: options.from }),
    log: options.log,
    ...(options.target && {
      onRefused() {
        refusedAt = Date.now();
      },
      ...(options.onRequester && { onRequester: options.onRequester }),
      ...(options.onLabel && { onLabel: options.onLabel }),
      ...(askNumber && {
        async askNumber(number: string, signal: AbortSignal) {
          setAsking(true);
          try {
            return await askNumber(number, signal);
          } finally {
            setAsking(false);
          }
        },
        onUnchecked(linkId: string, why: "differs" | "no-number") {
          const t = byLink.get(linkId);
          if (t) {
            end(t, why);
          }
        },
      }),
      ...(askText && { askText: paused(askText) }),
      ...(askPick && { askPick: paused(askPick) }),
      ...(options.onCheckNumber && {
        onCheckNumber: (_linkId: string, number: string) => options.onCheckNumber?.(number),
      }),
      onFormProblem(linkId) {
        const t = byLink.get(linkId);
        if (t) {
          end(t, "unfillable");
        }
      },
    }),
    onChange(state) {
      for (const [linkId, t] of byLink) {
        if (t.outcome) {
          continue;
        }
        const recipient = findRecipient(state, linkId);
        if (!recipient) {
          continue;
        }
        if (recipient.unconfirmed) {
          t.interrupted = true;
        }
        if (recipient.status !== t.status) {
          t.status = recipient.status;
          // An idle status gets a full new window, also right after another idle status (offered
          // back to waiting).
          t.timer?.update(idle(t));
          if (t.status === "connecting") {
            options.log(
              said(t, "opened the link. Connecting…", "The recipient opened the link. Connecting…"),
            );
          } else if (t.status === "receiving") {
            const path = recipient.path
              ? ` (${recipient.path === "stun" ? "direct" : recipient.path})`
              : "";
            options.log(said(t, `connected${path}. Sending…`, `Connected${path}. Sending…`));
          }
        }
        // Only forward: a drop puts bytesSent back to 0, and the new attempt continues from the
        // offset the recipient kept, which can be behind what this run already reported. It counts
        // the bundle's header too (0111), so it stops at the size Sender.file gives.
        const sent = Math.min(recipient.bytesSent, sender.file.size);
        if (sent > t.sent && !sizeHidden) {
          t.sent = sent;
          options.onProgress?.(t.name, t.sent, sender.file.size);
        }
        const outcome = outcomeOf(recipient);
        if (outcome) {
          end(t, outcome, wentStraight(recipient));
        }
      }
    },
  });
  removeLink = (linkId) => sender.remove(linkId);
  const onAbort = () => {
    for (const t of tracked) {
      end(t, "failed");
    }
  };
  // The calls made while the first links go out and onReady runs (onLink, onEnd, onReady) are
  // inside the try, so one that throws still stops the timers, removes the abort listener and
  // closes the sender; `send` then rejects with that error, after the socket's close frame is
  // out. Later calls, from the sender's changes, the idle timers or `add`, are not covered.
  try {
    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.signal?.aborted) {
      // Aborted while the sender started: no listener fires for an abort that came before it,
      // and no link goes out.
      onAbort();
    }
    // Hosts `t`'s link and hands it out. False when the sender could add no link.
    const host = (t: Tracked): boolean => {
      const linkId = sender.add(t.name, options.target);
      const recipient = linkId ? findRecipient(sender.state(), linkId) : undefined;
      if (!linkId || !recipient) {
        return false;
      }
      t.linkId = linkId;
      // Its status now, so another link's change doesn't read as this one's and restart its window.
      t.status = recipient.status;
      byLink.set(linkId, t);
      if (options.waitMs !== undefined) {
        t.timer = idleTimer(options.waitMs, () =>
          end(t, t.interrupted ? "interrupted" : options.target && taken() ? "taken" : "timeout"),
        );
      }
      if (!options.target) {
        options.onLink?.(t.name, recipient.url);
      }
      return true;
    };
    for (const t of tracked) {
      if (done) {
        break;
      }
      if (!host(t)) {
        end(t, "failed");
      }
    }
    const add: AddRecipient = (name) => {
      if (done) {
        return "ended";
      }
      const t: Tracked = { name, status: "", sent: -1, straight: false };
      // Tracked before its link goes out, so an abort from within onLink ends it too.
      tracked.push(t);
      if (!host(t)) {
        tracked.splice(tracked.indexOf(t), 1);
        return "full";
      }
      return "added";
    };
    if (!done) {
      options.onReady?.(add);
    }
    await finished;
    return tracked.map((t) => ({
      name: t.name,
      outcome: t.outcome ?? "failed",
      straight: t.straight,
    }));
  } finally {
    for (const t of tracked) {
      t.timer?.stop();
    }
    options.signal?.removeEventListener("abort", onAbort);
    // Returns only once the socket's close frame is out, or the cap ran out, so a caller that
    // exits after it doesn't leave the server a 1006.
    await sender.close();
  }
}
