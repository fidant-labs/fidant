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
 * the Request a file page does as a recipient that fidant request doesn't yet (0106).
 */
export const OTHER_GAPS: readonly (Gap & { issue: `FID-${number}` })[] = [
  {
    issue: "FID-673",
    why: "On macOS alone the menu shares a link through the system's share menu; the page's Share button works wherever the browser has one, as Chrome and Edge do on Windows.",
  },
  {
    issue: "FID-760",
    why: "fidant submit fills a request form of one field only, a file or a text; the submit page fills a form of up to 10 and sends them as one bundle (0109).",
  },
  {
    issue: "FID-753",
    why: "fidant request ends the run on a lost connection; the request page continues the transfer by an ICE restart, which node-datachannel can't take.",
  },
  {
    issue: "FID-754",
    why: "fidant request saves the file without asking; the request page shows the offer and waits for the requester's Receive click.",
  },
  {
    issue: "FID-759",
    why: 'fidant request sends a fixed form of one file field labelled "File"; the request page lets its user add up to 10 file and text fields, label them and receive them as one bundle (0107, 0109), and fidant request takes no template link (0119).',
  },
  {
    issue: "FID-755",
    why: "fidant request fails a reply that holds a shared secret, with exit 21; the request page receives and shows it.",
  },
  {
    issue: "FID-782",
    why: "fidant submit can't answer a request form with a choice field, and fidant request can't ask for one; the submit page picks one option or several, and the request page lets its user add choice fields (0115).",
  },
  {
    issue: "FID-771",
    why: "fidant request makes one-to-one requests only; the request page can also make a group request, which collects text, choice and file submissions from anyone with the link (0108, 0116).",
  },
  {
    issue: "FID-805",
    why: "fidant request can't make a link that asks for the safety number; the request page's \"Safety number\" link shows the sender's number in a dialog and holds the file until its user says it matches (0120).",
  },
];
