// What the send page does that this CLI does not, yet. The two are senders
// on the same core (packages/transfer), and they stay on par: a change to how
// files are sent lands in both, or adds a gap here with the Linear issue that
// closes it (AGENTS.md, "Feature parity"). Both run the sender controller
// (packages/transfer/src/sender-controller.ts): the page with every capability
// (ALL_CAPABILITIES), the CLI with CLI_CAPABILITIES (sender.ts).
// parity.test.ts checks that neither sends or dispatches anything beside it, and
// fails when the CLI lacks a capability that no gap here names, and when a
// gap listed here is closed.

export type Gap = {
  /** The Linear issue that closes the gap, or null when the CLI never needs it. */
  issue: `FID-${number}` | null;
  why: string;
};

/** Keyed "capability:<Capability>", a Capability from packages/transfer/src/sender-controller.ts. */
export const GAPS: Readonly<Record<string, Gap>> = {
  "capability:email": {
    issue: "FID-380",
    why: "Email is off (0030); it returns with verified transfers.",
  },
  "capability:reset": { issue: null, why: "The CLI sends one file per run." },
  "capability:restarts": {
    issue: "FID-718",
    why: "The relay fallback after a stall is a new join, not the page's ICE restart: one round slower. After a takeover (0033), too, a recipient's ask for a restart ends its attempt and it joins again.",
  },
};

/**
 * Gaps the reading of the code can't see. Listed for people; each names its issue. With them, what
 * the Request a file page does as a recipient that fidant request doesn't yet (0106), and what the
 * receive page does that fidant receive doesn't (0146).
 */
export const OTHER_GAPS: readonly (Gap & { issue: `FID-${number}` })[] = [
  {
    issue: "FID-673",
    why: "On macOS alone the menu shares a link through the system's share menu; the page's Share button works wherever the browser has one, as Chrome and Edge do on Windows.",
  },
  {
    issue: "FID-718",
    why: "With --group, a lost connection ends the submission in fidant request; the request page can recover it inside the same pairing by an ICE restart, which node-datachannel can't take.",
  },
  {
    issue: "FID-834",
    why: "fidant request can't ask for a choice, or for a text under a label of its own; the request page can (0107, 0115).",
  },
  {
    issue: "FID-835",
    why: "fidant request takes no template link; the request page opens one with the form filled in (0119).",
  },
  {
    issue: "FID-843",
    why: "fidant request --group always takes up to 100 submissions; the request page lets its user pick a lower limit for each group link (0138).",
  },
  {
    issue: "FID-380",
    why: "fidant receive takes no emailed link, which needs a code sent to the recipient; the receive page asks for it. Email is off (0030).",
  },
  {
    issue: "FID-718",
    why: "With the safety number on, a lost connection ends fidant receive, and a new run starts over; the receive page can recover it on the same connection by an ICE restart, or continue on Try again.",
  },
];
