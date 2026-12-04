// What the send page does that this command does not, yet. The two are senders
// on the same core (packages/transfer), and they stay on par: a change to how
// files are sent lands in both, or adds a gap here with the Linear issue that
// closes it (AGENTS.md, "Feature parity"). Both run the sender controller
// (packages/transfer/src/sender-controller.ts): the page with every capability
// (ALL_CAPABILITIES), the command with COMMAND_CAPABILITIES (sender.ts).
// parity.test.ts checks that neither sends or dispatches anything beside it, and
// fails when the command lacks a capability that no gap here names, and when a
// gap listed here is closed.

export type Gap = {
  /** The Linear issue that closes the gap, or null when the command never needs it. */
  issue: `FID-${number}` | null;
  why: string;
};

/** Keyed "capability:<Capability>", a Capability from packages/transfer/src/sender-controller.ts. */
export const GAPS: Readonly<Record<string, Gap>> = {
  "capability:check": { issue: "FID-517", why: "No safety number." },
  "capability:email": {
    issue: "FID-380",
    why: "Email is off (0030); it returns with verified transfers.",
  },
  "capability:handoff": {
    issue: null,
    why: "Nothing hands the command a file; only the page sends a file another program hands it.",
  },
  "capability:outdated-refusal": {
    issue: "FID-713",
    why: "On another frame version the command, without the menu, removes the recipient's link, or exits with 21 and closes its socket, which unbinds the joiner. In the menu the link stays hosted and its joiner stays bound until it leaves.",
  },
  "capability:reset": { issue: null, why: "The command sends one file per run." },
  "capability:restarts": {
    issue: "FID-564",
    why: "The relay fallback after a stall is a new join, not the page's ICE restart: one round slower, and one-sided, because the recipient's page adds the relay only on a restart offer. After a takeover (0033), too, a recipient's ask for a restart ends its attempt and it joins again.",
  },
};

/** Gaps the reading of the code can't see. Listed for people; each names its issue. */
export const OTHER_GAPS: readonly (Gap & { issue: `FID-${number}` })[] = [
  {
    issue: "FID-564",
    why: "Only the command reserves a relay address, so a recipient that can reach the relay only over TCP or TLS can't connect.",
  },
  {
    issue: "FID-673",
    why: "On macOS alone the menu shares a link through the system's share menu; the page's Share button works wherever the browser has one, as Chrome and Edge do on Windows.",
  },
];
