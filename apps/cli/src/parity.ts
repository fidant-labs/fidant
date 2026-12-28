// What the pages do that this CLI does not, yet. The two are senders
// on the same core (packages/transfer), and they stay on par: a change to how
// files are sent lands in both, or adds a gap here with the Linear issue that
// closes it (AGENTS.md, "Feature parity"). Both run the sender controller
// (packages/transfer/src/sender-controller.ts): the page with every capability
// (ALL_CAPABILITIES), the CLI with CLI_CAPABILITIES (sender.ts). As recipients,
// the receive and request pages and the CLI's receive and request run the
// receiver controller (packages/transfer/src/receiver-controller.ts) the same
// way: the page with its ALL_CAPABILITIES, the CLI with CLI_CAPABILITIES
// (receiver.ts). parity.test.ts checks that none of them sends or dispatches
// anything beside its controller, and fails when the CLI lacks a capability
// that no gap here names, and when a gap listed here is closed.

export type Gap = {
  /** The Linear issue that closes the gap, or null when none will: `why` says why we leave it. */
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

/** Keyed "capability:<ReceiverCapability>", from packages/transfer/src/receiver-controller.ts. */
export const RECIPIENT_GAPS: Readonly<Record<string, Gap>> = {
  "capability:email": {
    issue: "FID-380",
    why: "fidant receive takes no emailed link, which needs a code sent to the recipient; the receive page asks for it. Email is off (0030).",
  },
  "capability:restarts": {
    issue: "FID-718",
    why: "A lost connection can't be recovered by an ICE restart, which node-datachannel can't take: with the safety number on it ends fidant receive, and with --group it ends the submission in fidant request. The receive and request pages recover it inside the same pairing.",
  },
};

/**
 * Gaps the reading of the code can't see. Listed for people. With them, what the Request a file
 * page does as a recipient that fidant request doesn't yet (0106).
 */
export const OTHER_GAPS: readonly Gap[] = [
  {
    issue: null,
    why: "We live with this one (FID-984, closed as won't do). The CLI counts a direct route as stalled 3 s after the answer, also a slow one that would connect: as the sender it then asks for the relay, and fidant receive and fidant request say they wait for the sender to allow it. The pages give such a route up to 10 s, except in Firefox (0176). node-datachannel doesn't say that the other side's checks arrive.",
  },
  {
    issue: null,
    why: "fidant receive and fidant request never say that what they took came straight from the sender's device, as the pages do, because they name no route at all (0181, 0203).",
  },
  {
    issue: null,
    why: "The CLI gives none of the pages' short safety tips: to send a link in a private message, to compare the safety number in a call (only fidant submit --check says so), to ask about a file you didn't expect, and that files aren't scanned for viruses (FID-56).",
  },
  {
    issue: "FID-673",
    why: "On macOS alone the menu shares a link through the system's share menu; the page's Share button works wherever the browser has one, as Chrome and Edge do on Windows.",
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
];
