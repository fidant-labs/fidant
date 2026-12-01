// What the send page does that this command does not, yet. The two are senders
// on the same core (packages/transfer), and they stay on par: a change to how
// files are sent lands in both, or adds a gap here with the Linear issue that
// closes it (AGENTS.md, "Feature parity"). parity.test.ts reads both senders and
// fails when the page gains a sender action or signaling message that neither
// the command has nor this list names, and when a gap listed here is closed.

export type Gap = {
  /** The Linear issue that closes the gap, or null when the command never needs it. */
  issue: `FID-${number}` | null;
  why: string;
};

/** Keyed "action:<SenderAction type>" or "message:<client message t>". */
export const GAPS: Readonly<Record<string, Gap>> = {
  "action:allow": {
    issue: "FID-535",
    why: "The relay is allowed per run; there is no per-link ask in the menu.",
  },
  "action:checked": { issue: "FID-517", why: "No safety number." },
  "action:check-differs": { issue: "FID-517", why: "No safety number." },
  "action:email": {
    issue: "FID-380",
    why: "Email is off (0030); it returns with verified transfers.",
  },
  "message:email": {
    issue: "FID-380",
    why: "Email is off (0030); it returns with verified transfers.",
  },
  "action:resume-refused": { issue: "FID-534", why: "No resume tokens (0033)." },
  "message:resume": { issue: "FID-534", why: "No resume tokens (0033)." },
  "action:unsendable": { issue: "FID-536", why: "Files only, no secret text." },
  "action:reset": { issue: null, why: "The command sends one file per run." },
};

/** Gaps the reading of the code can't see. Listed for people; each names its issue. */
export const OTHER_GAPS: readonly (Gap & { issue: `FID-${number}` })[] = [
  {
    issue: "FID-533",
    why: "No recovery after a drop: the polyfill can't restart ICE (0031). The relay fallback after a stall is a new join instead, one round slower than the page's restart, and one-sided: only the command reserves a relay address, so a recipient that can reach the relay only over TCP or TLS can't connect.",
  },
  { issue: "FID-537", why: "No sender's name, and no file type." },
  {
    issue: "FID-572",
    why: "A file name the page refuses is caught only when it is sent, after the links are made.",
  },
];
