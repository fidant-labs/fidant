// The states the dev panel can put the transfer pages in. A state is only data:
// the real page draws it (see `preview` on SendPage and ReceivePage).
//
// Sender states are built by running actions through the real reducer
// (@fidant/transfer/sender-state), so a state the reducer cannot reach cannot be shown.
// A name keeps its link from state to state, so its card changes in place.

import { CODE_RESULTS, MAX_LINKS } from "@fidant/protocol";
import { type Field, MAX_FIELDS } from "@fidant/transfer/form";
import { createLink, type Link } from "@fidant/transfer/link";
import {
  initialSenderState,
  type SenderAction,
  type SenderState,
  update,
} from "@fidant/transfer/sender-state";
import { MAX_TEXT_LENGTH, textFile } from "@fidant/transfer/text-secret";
import { transfer as en } from "../i18n/site-transfer-en.ts";
import type { ReceivePreview, Submission } from "../pages/receive/ReceivePage.tsx";
import type { View } from "../pages/receive/view.ts";
import { MAX_REQUEST_LINKS } from "../pages/request/group-full.ts";
import type { RequestPreview } from "../pages/request/RequestPage.tsx";
import type { SendPreview } from "../pages/send/SendPage.tsx";
import type { SubmitPreview } from "../pages/submit/SubmitPage.tsx";

export type DevState = { group: string; name: string } & (
  | { page: "send"; preview(): SendPreview }
  | { page: "submit"; preview(): SubmitPreview }
  | { page: "receive"; preview(): ReceivePreview }
  | { page: "request"; preview(): RequestPreview }
);

const MB = 1_000_000;
const SIZE = 48 * MB;
const NUMBER = "4827 1503 9962";
const SHA256 = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
const ATTEMPT = "preview";

/** A file that says it is `size` bytes without holding them. */
const FILE = new File([], "Annual report 2026.pdf", { type: "application/pdf" });
Object.defineProperty(FILE, "size", { value: SIZE });

type Step = (linkId: string) => SenderAction;
type Person = { name: string; email?: string; check?: boolean; request?: boolean; steps?: Step[] };

const joined =
  (turn = true, attempt = ATTEMPT): Step =>
  (linkId) => ({
    type: "joined",
    linkId,
    attempt,
    iceServers: [],
    turn,
    allowRelay: turn,
  });
const on =
  (
    type:
      | "channel-open"
      | "checked"
      | "check-differs"
      | "accepted"
      | "end-sent"
      | "dropped"
      | "timeout"
      | "stalled"
      | "declined"
      | "unsendable"
      | "closed",
  ): Step =>
  (linkId) => ({ type, linkId });
const progress =
  (bytesSent: number): Step =>
  (linkId) => ({ type: "progress", linkId, bytesSent });
const receipt =
  (match: boolean): Step =>
  (linkId) => ({ type: "receipt", linkId, match });
const path =
  (way: "direct" | "relay"): Step =>
  (linkId) => ({ type: "path", linkId, attempt: ATTEMPT, path: way });
const outdated =
  (older: "sender" | "recipient"): Step =>
  (linkId) => ({ type: "outdated", linkId, older });
const mail =
  (status: "sent" | "failed" | "limit" | "verifying" | "verified", marked = true): Step =>
  (linkId) => ({
    type: "email",
    linkId,
    status,
    ...(marked ? { mark: "preview" } : { fresh: createLink(location.origin) }),
  });
const serverLost: Step = () => ({ type: "server-lost" });
const fileLost: Step = () => ({ type: "file-lost" });
const turnUp: Step = (linkId) => ({ type: "turn-up", linkId, attempt: ATTEMPT });

const OPEN = [joined(), on("channel-open"), path("direct")];
const SENDING = [...OPEN, on("accepted"), progress(SIZE * 0.4)];
const DELIVERED = [...SENDING, receipt(true)];
const RELAYED = [joined(), on("channel-open"), path("relay"), on("accepted"), receipt(true)];
const differs = (attempt = ATTEMPT) => [
  joined(true, attempt),
  on("channel-open"),
  on("check-differs"),
];

const links = new Map<string, Link>();

function build(people: Person[]): SenderState {
  let state = initialSenderState;
  for (const { name, email, check, request, steps = [] } of people) {
    const link = links.get(name) ?? createLink(location.origin);
    links.set(name, link);
    state = update(state, {
      type: "add",
      link,
      name,
      ...(email && { email }),
      ...(check && { check }),
      ...(request && { jobKey: "preview" }),
    }).state;
    for (const step of steps) {
      state = update(state, step(link.linkId)).state;
    }
  }
  return state;
}

/**
 * A send page with these people on the list, each with an open safety number if it is checking.
 * Only "Safety number" leaves its dialog open; elsewhere the check is put off, or the dialog
 * would cover the page on every reload.
 */
function sending(people: Person[], more: SendPreview = {}, later = true): SendPreview {
  const sender = build(people);
  const checks = Object.fromEntries(
    sender.recipients
      .filter((r) => r.status === "checking")
      .map((r, i) => [
        r.linkId,
        i === 1 ? { number: NUMBER, said: true } : { number: NUMBER, later },
      ]),
  );
  return { file: FILE, hash: { status: "ready", hex: SHA256 }, sender, checks, ...more };
}

/** The send page's steps, which head its states in the panel; a secret's states sit in the same steps. */
const SEND_STEPS = {
  1: "Step 1 · What to send",
  2: "Step 2 · Recipients and links",
} as const;
type SendStep = keyof typeof SEND_STEPS;
/** A step's problems, which the panel lists under the step's own states. */
const errors = (step: number) => `Step ${step} · Errors`;
/** The send page's states that show a problem, by name, file and secret alike. */
const SEND_ERRORS = new Set([
  "File could not be read",
  "File name not allowed",
  "File name too long",
  "File too big",
  "File from the CLI lost",
  "Server unreachable before Continue",
  "Too long",
  "Too long after Continue",
  "Form errors",
  "Name already on the list",
  "List full",
  "Every link problem",
  "Server unreachable, emailed link lost",
  "Server unreachable",
  "File could not be read after links",
  "File from the CLI lost after links",
]);
const sendGroup = (step: SendStep, name: string) =>
  SEND_ERRORS.has(name) ? errors(step) : SEND_STEPS[step];
const send = (step: SendStep, name: string, preview: () => SendPreview): DevState => ({
  group: sendGroup(step, name),
  name,
  page: "send",
  preview,
});

const SECRET = "correct horse battery staple";
// A secret at the length limit, in lines like a pasted key, so the boxes reach their cap.
const LONG_SECRET = Array.from(
  { length: 200 },
  (_, i) => `${String(i + 1).padStart(3, "0")} ${"0Ol1Il".repeat(8)}`,
)
  .join("\n")
  .slice(0, MAX_TEXT_LENGTH);
const secret = (step: SendStep, name: string, preview: () => SendPreview): DevState => ({
  group: sendGroup(step, name),
  name: `Secret: ${name}`,
  page: "send",
  preview: () => ({ file: textFile(SECRET), text: SECRET, ...preview() }),
});

const receive = (group: string, name: string, preview: ReceivePreview): DevState => ({
  group,
  name,
  page: "receive",
  preview: () => preview,
});

/** The Request a file page's steps, which head its states in the panel. */
const STEPS = {
  1: "Step 1 · What to ask for",
  2: "Step 2 · Create the links",
  3: "Step 3 · Waiting",
  4: "Step 3 · Received",
} as const;
/** The request page's states that show a problem. */
const REQUEST_ERRORS = new Set([
  "Label missing",
  "Label not allowed",
  "Your name not allowed",
  "Your name too long with the form",
  "Form full",
  "Group with a file field",
  "Link cap reached",
  "Another sender connected",
  "Fingerprint doesn't match",
]);
const ask = (step: keyof typeof STEPS, name: string, preview: RequestPreview): DevState => ({
  group: REQUEST_ERRORS.has(name) ? errors(step === 4 ? 3 : step) : STEPS[step],
  name,
  page: "request",
  preview: () => preview,
});

const FILE_OFFER = {
  name: "Annual report 2026.pdf",
  size: SIZE,
  type: "application/pdf",
  from: "Anna Lind",
  text: false,
};
/** A file or a secret sent as a bundle, before Receive (decision 0111). */
const SENT_OFFER = {
  name: "bundle",
  size: SIZE + 60,
  type: "application/x-fidant-bundle",
  from: "Anna Lind",
  text: false,
  bundle: true as const,
};
const TEXT_OFFER = { name: "", size: SECRET.length, type: "", from: "Anna Lind", text: true };
const verify = (more: Partial<Extract<View, { s: "verify" }>>): ReceivePreview => ({
  view: {
    s: "verify",
    to: "a***@example.se",
    asked: true,
    sending: false,
    result: undefined,
    ...more,
  },
  emailed: true,
});

function arrivedFile(saved?: true): View {
  const { name, type, size } = FILE_OFFER;
  const file = { label: "", kind: "file" as const, name, type, size, blob: new Blob([]) };
  return {
    s: "done",
    offer: FILE_OFFER,
    blob: undefined,
    sha256: SHA256,
    items: [{ ...file, ...(saved && { saved }) }],
  };
}
/** Two files held in memory, where the browser has no folder picker, and with `text` a secret too. */
function heldFiles(text?: string): View {
  const file = { label: "", kind: "file" as const, type: "", blob: new Blob([]) };
  const secret = { label: "", kind: "text" as const, name: "", type: "", size: 0 };
  return {
    s: "done",
    offer: SENT_OFFER,
    blob: undefined,
    sha256: SHA256,
    items: [
      { ...file, name: FILE_OFFER.name, size: SIZE },
      { ...file, name: "Signed contract.pdf", size: 180 * 1024 },
      ...(text ? [{ ...secret, blob: new Blob([text]) }] : []),
    ],
  };
}
const WAITING = { s: "connecting", waiting: true } as const;
const submit = (name: string, preview: () => SubmitPreview): DevState => ({
  group: "Submit to a request",
  name,
  page: "submit",
  preview,
});
/** The submit page's one link after these steps. */
const submission = (steps: Step[]) => build([{ name: "request", request: true, steps }]);
/** A file submitted to a one-file request, its link after these steps. */
const submittedFile = (steps: Step[]): SubmitPreview => ({
  form: [{ kind: "file", label: "Signed contract" }],
  file: FILE,
  hash: { status: "ready", hex: SHA256 },
  sender: submission(steps),
  submitted: true,
});
const FINGERPRINT = "q3J9xT2mVb7LkP0sWd4HfA";
const SEVERAL: Field[] = [
  { kind: "file", label: "Signed contract" },
  { kind: "text", label: "API key" },
  { kind: "choice", label: "Plan", multi: false, options: ["Small", "Medium", "Large"] },
];
const BUNDLE_OFFER = { ...FILE_OFFER, name: "", size: SIZE + 64 };
/** A link's state among others. */
const SEVERAL_RECEIVED: View = {
  s: "done",
  offer: BUNDLE_OFFER,
  blob: undefined,
  sha256: SHA256,
  items: [
    {
      label: "Signed contract",
      kind: "file",
      name: FILE.name,
      type: FILE.type,
      size: SIZE,
      blob: new Blob([]),
    },
    {
      label: "API key",
      kind: "text",
      name: "",
      type: "",
      size: SECRET.length,
      blob: new Blob([SECRET]),
    },
    {
      label: "Plan",
      kind: "choice",
      name: "",
      type: "",
      size: "Medium".length,
      blob: new Blob(["Medium"]),
    },
  ],
};
const ONE = {
  answers: { view: SEVERAL_RECEIVED },
  waiting: { view: WAITING },
  receiving: { view: { s: "receiving", offer: BUNDLE_OFFER, bytes: SIZE * 0.4, left: 12 } },
  number: { view: { s: "offer", offer: SENT_OFFER }, number: NUMBER, sender: FINGERPRINT },
  differs: {
    number: NUMBER,
    said: false,
    lastCheck: "differed",
    typed: FINGERPRINT,
    sender: FINGERPRINT,
  },
  unsaved: { view: arrivedFile() },
  done: { view: arrivedFile(true) },
  failed: { view: { s: "refused", problem: "senderLeft" } },
  held: {
    view: { s: "offer", offer: SENT_OFFER },
    typed: `X${FINGERPRINT.slice(1)}`,
    sender: FINGERPRINT,
  },
} satisfies Record<string, NonNullable<RequestPreview["each"]>[number]>;
const LUNCH: Field[] = [
  { kind: "text", label: "Main course" },
  { kind: "text", label: "Allergies" },
  { kind: "file", label: "Receipt" },
];
/** A group's file, held in memory until Download (decision 0116). */
const groupFile = (name: string, size: number) => ({ label: "Receipt", name, size, blob: FILE });
const SUBMISSIONS: Submission[] = [
  {
    from: "Anna Lind",
    items: [
      { label: "Main course", text: "Fish" },
      { label: "Allergies", text: "None" },
      groupFile("Receipt Anna.pdf", 180 * 1024),
    ],
  },
  {
    from: "",
    items: [
      { label: "Main course", text: "Vegetarian" },
      { label: "Allergies", text: "Nuts" },
      groupFile("IMG_2041.jpg", 3 * MB),
    ],
  },
  {
    from: "Erik",
    items: [
      { label: "Main course", text: "Meat" },
      { label: "Allergies", text: "" },
      groupFile("kvitto.png", 640 * 1024),
    ],
  },
];

type ProblemKey = keyof typeof en.receive.problems;
/** Problems shown as refused, with no Try again; the rest offer it. */
const REFUSED: ReadonlySet<ProblemKey> = new Set([
  "unbound",
  "used",
  "busy",
  "outdated",
  "requestOutdated",
  "senderOutdated",
  "senderLeft",
  "requestSenderOutdated",
]);
const PROBLEMS = (Object.keys(en.receive.problems) as ProblemKey[]).filter((k) => k !== "badLink");
const problem = (key: ProblemKey, text: boolean): ReceivePreview => ({
  view: { s: REFUSED.has(key) ? "refused" : "failed", problem: key, text },
});

export const STATES: readonly DevState[] = [
  send(1, "Empty", () => ({})),
  send(1, "File chosen, checksum pending", () => ({
    file: FILE,
    hash: { status: "preparing" },
  })),
  send(1, "File chosen", () => ({ file: FILE, hash: { status: "ready", hex: SHA256 } })),
  send(1, "Your name given", () => ({
    file: FILE,
    hash: { status: "ready", hex: SHA256 },
    from: "Peter",
  })),
  send(1, "File from the CLI to confirm", () => ({
    handed: Object.assign(FILE, { close() {}, onLost() {} }),
  })),
  send(1, "File could not be read", () => ({ fileError: "pickedLost" })),
  send(1, "File name not allowed", () => ({ fileError: "unsafe" })),
  send(1, "File name too long", () => ({ fileError: "tooLong" })),
  send(1, "File too big", () => ({ fileError: "tooBig" })),
  send(1, "One of several files too big", () => ({
    file: FILE,
    fileError: { problem: "tooBig", name: "backup.tar", noneAdded: true },
  })),
  send(1, "File from the CLI lost", () => ({ fileError: "localLost" })),
  send(1, "Another file from the CLI", () => ({ file: FILE, fileError: "localNewTab" })),
  send(2, "File could not be read after links", () => ({
    sender: build([
      { name: "Anna", steps: DELIVERED },
      { name: "Erik", steps: [fileLost] },
    ]),
    fileError: "pickedLostLinks",
  })),
  send(2, "File from the CLI lost after links", () => ({
    sender: build([
      { name: "Anna", steps: DELIVERED },
      { name: "Erik", steps: [fileLost] },
    ]),
    fileError: "localLostLinks",
  })),
  send(2, "Form errors", () => ({
    file: FILE,
    hash: { status: "ready", hex: SHA256 },
    mail: true,
    useEmail: true,
    nameError: "missing",
    fromError: "unsafe",
    emailError: true,
    continued: true,
  })),
  send(2, "Name already on the list", () => sending([{ name: "Anna" }], { nameError: "taken" })),
  send(2, "Empty", () => ({
    file: FILE,
    hash: { status: "ready", hex: SHA256 },
    continued: true,
  })),
  send(2, "Safety number chosen", () => ({
    file: FILE,
    hash: { status: "ready", hex: SHA256 },
    continued: true,
    linkKind: "check",
  })),
  send(2, "Several added", () => sending([{ name: "Anna" }, { name: "Bo" }, { name: "Carl" }])),
  send(2, "Email offered", () => ({
    file: FILE,
    hash: { status: "ready", hex: SHA256 },
    mail: true,
    continued: true,
  })),
  send(2, "Email chosen", () => ({
    file: FILE,
    hash: { status: "ready", hex: SHA256 },
    mail: true,
    useEmail: true,
    continued: true,
  })),
  send(2, "Waiting for the recipient", () => sending([{ name: "Anna" }])),
  send(2, "Connecting", () => sending([{ name: "Anna", steps: [joined()] }])),
  send(2, "Safety number", () =>
    sending(
      [
        { name: "Anna", check: true, steps: [joined(), on("channel-open")] },
        { name: "Björn (said it matches)", check: true, steps: [joined(), on("channel-open")] },
      ],
      {},
      false,
    ),
  ),
  send(2, "Asked to allow the relay", () =>
    sending([{ name: "Anna", steps: [joined(false), turnUp, on("stalled")] }]),
  ),
  send(2, "Offered", () => sending([{ name: "Anna", steps: OPEN }])),
  send(2, "Sending", () => sending([{ name: "Anna", steps: SENDING }], { from: "Anna Lind" })),
  send(2, "Sending through the relay", () =>
    sending([
      {
        name: "Anna",
        steps: [joined(), on("channel-open"), path("relay"), on("accepted"), progress(SIZE * 0.4)],
      },
    ]),
  ),
  send(2, "Delivered to one", () =>
    sending([{ name: "Anna", steps: DELIVERED }], { from: "Peter" }),
  ),
  send(2, "Delivered to all", () =>
    sending([
      { name: "Anna", steps: DELIVERED },
      { name: "Björn", steps: DELIVERED },
      { name: "Cecilia", steps: DELIVERED },
    ]),
  ),
  send(2, "Delivered directly and through the relay", () =>
    sending([
      { name: "Anna", steps: DELIVERED },
      { name: "Björn", steps: RELAYED },
    ]),
  ),
  send(2, "Every link status", () =>
    sending([
      { name: "Waiting" },
      { name: "Connecting", steps: [joined()] },
      { name: "Checking", check: true, steps: [joined(), on("channel-open")] },
      { name: "Offered", steps: OPEN },
      { name: "Receiving", steps: SENDING },
      { name: "Delivered", steps: DELIVERED },
      { name: "Declined", steps: [...OPEN, on("declined")] },
    ]),
  ),
  send(2, "Every link problem", () =>
    sending([
      { name: "Checksum differed", steps: [...SENDING, receipt(false)] },
      { name: "Interrupted", steps: [...SENDING, on("dropped")] },
      { name: "Could not connect", steps: [joined(), on("timeout")] },
      {
        name: "Could not connect, no relay up",
        steps: [joined(false), on("stalled"), on("timeout")],
      },
      { name: "Numbers differed", check: true, steps: differs() },
      {
        name: "Number not confirmed in time",
        check: true,
        steps: [joined(), on("channel-open"), on("timeout")],
      },
      {
        name: "Check failed too often",
        check: true,
        steps: ["1", "2", "3", "4", "5"].flatMap(differs),
      },
      { name: "This page is older", steps: [joined(), outdated("sender")] },
      { name: "Their page is older", steps: [joined(), outdated("recipient")] },
    ]),
  ),
  send(2, "Numbers differed", () => sending([{ name: "Anna", check: true, steps: differs() }])),
  send(2, "Numbers differed, opened again", () =>
    sending([{ name: "Anna", check: true, steps: [...differs(), joined(true, "again")] }]),
  ),
  send(2, "Numbers differed, new number", () =>
    sending(
      [
        {
          name: "Anna",
          check: true,
          steps: [...differs(), joined(true, "again"), on("channel-open")],
        },
      ],
      {},
      false,
    ),
  ),
  send(2, "Check cut off", () =>
    sending([{ name: "Anna", check: true, steps: [joined(), on("channel-open"), on("dropped")] }]),
  ),
  send(2, "Check cut off, opened again", () =>
    sending([
      {
        name: "Anna",
        check: true,
        steps: [joined(), on("channel-open"), on("dropped"), joined(true, "again")],
      },
    ]),
  ),
  send(2, "May have arrived", () =>
    sending([{ name: "Anna", steps: [...SENDING, on("end-sent"), on("dropped")] }]),
  ),
  send(2, "May have arrived, waiting again", () =>
    sending([
      {
        name: "Anna",
        steps: [
          ...SENDING,
          on("end-sent"),
          on("dropped"),
          joined(true, "again"),
          on("channel-open"),
          on("dropped"),
        ],
      },
    ]),
  ),
  send(2, "May have arrived, three links", () =>
    sending([
      { name: "Anna", steps: [...SENDING, on("end-sent"), on("dropped")] },
      { name: "Erik", steps: DELIVERED },
      {
        name: "Sara",
        steps: [
          ...SENDING,
          on("end-sent"),
          on("dropped"),
          joined(true, "again"),
          on("channel-open"),
          on("dropped"),
        ],
      },
    ]),
  ),
  send(2, "May have arrived, then numbers differed", () =>
    sending([
      {
        name: "Anna",
        check: true,
        steps: [
          joined(),
          on("channel-open"),
          on("checked"),
          on("accepted"),
          on("end-sent"),
          on("dropped"),
          ...differs("again"),
        ],
      },
    ]),
  ),
  send(2, "Numbers differed five times", () =>
    sending([{ name: "Anna", check: true, steps: ["1", "2", "3", "4", "5"].flatMap(differs) }]),
  ),
  send(2, "Every email status", () =>
    sending(
      [
        { name: "Sending", email: "anna@example.se" },
        { name: "Sent", email: "bjorn@example.se", steps: [mail("sent")] },
        {
          name: "Verifying",
          email: "cecilia@example.se",
          steps: [mail("sent"), mail("verifying")],
        },
        { name: "Verified", email: "david@example.se", steps: [mail("sent"), mail("verified")] },
        { name: "Failed", email: "erik@example.se", steps: [mail("failed", false)] },
        { name: "Limit", email: "frida@example.se", steps: [mail("limit", false)] },
      ],
      { mail: true, from: "Peter" },
    ),
  ),
  // `server-lost` unbinds every emailed link at once, so it gets a state of its own.
  send(2, "Server unreachable, emailed link lost", () =>
    sending(
      [
        { name: "Anna" },
        { name: "Björn", email: "bjorn@example.se", steps: [mail("sent"), serverLost] },
      ],
      { mail: true, lostServer: true },
    ),
  ),
  send(2, "Server unreachable", () => sending([{ name: "Anna" }], { lostServer: true })),
  send(1, "Server unreachable before Continue", () => ({
    file: FILE,
    hash: { status: "ready", hex: SHA256 },
    lostServer: true,
  })),
  send(2, "List full", () =>
    sending(Array.from({ length: MAX_LINKS }, (_, i) => ({ name: `Person ${i + 1}` }))),
  ),

  {
    group: sendGroup(1, "Empty"),
    name: "Secret: Empty",
    page: "send",
    preview: () => ({ text: "" }),
  },
  {
    group: sendGroup(1, "Too long"),
    name: "Secret: Too long",
    page: "send",
    preview: () => ({ text: "x".repeat(MAX_TEXT_LENGTH + 1) }),
  },
  {
    group: sendGroup(1, "Too long after Continue"),
    name: "Secret: Too long after Continue",
    page: "send",
    preview: () => ({ text: "x".repeat(MAX_TEXT_LENGTH + 1), continued: true }),
  },
  secret(1, "Typed", () => ({})),
  {
    group: sendGroup(1, "Typed, long"),
    name: "Secret: Typed, long",
    page: "send",
    preview: () => ({ file: textFile(LONG_SECRET), text: LONG_SECRET }),
  },
  secret(2, "Empty", () => ({ continued: true })),
  secret(2, "Safety number chosen", () => ({ continued: true, linkKind: "check" })),
  secret(2, "Waiting for the recipient", () => ({ sender: build([{ name: "Anna" }]) })),
  secret(2, "Every link status", () => ({
    sender: build([
      { name: "Waiting" },
      { name: "Connecting", steps: [joined()] },
      { name: "Offered", steps: OPEN },
      { name: "Receiving", steps: [...OPEN, on("accepted")] },
      { name: "Delivered", steps: [...OPEN, on("accepted"), receipt(true)] },
      { name: "Declined", steps: [...OPEN, on("declined")] },
      { name: "Connection too small", steps: [joined(), on("unsendable")] },
    ]),
  })),
  secret(2, "Delivered to all", () => ({
    sender: build([{ name: "Anna", steps: [...OPEN, on("accepted"), receipt(true)] }]),
  })),
  secret(2, "Server unreachable", () => ({ sender: build([{ name: "Anna" }]), lostServer: true })),
  secret(1, "Server unreachable before Continue", () => ({ lostServer: true })),

  receive("Receive", "Link malformed", {}),
  receive("Receive", "Connecting", { view: { s: "connecting" } }),
  receive("Receive", "Waiting for the sender to allow our relay", {
    view: { s: "connecting", asking: true },
  }),
  receive("Receive", "Email code: not asked yet", verify({ asked: false })),
  receive("Receive", "Email code: sending", verify({ sending: true })),
  ...CODE_RESULTS.map((result) => receive("Receive", `Email code: ${result}`, verify({ result }))),
  receive("Receive", "Safety number: loading", { view: { s: "check", number: undefined } }),
  receive("Receive", "Safety number", { view: { s: "check", number: NUMBER } }),
  receive("Receive", "Safety number: said it matches", {
    view: { s: "check", number: NUMBER, said: true },
  }),
  receive("Receive", "Something offered", {
    view: { s: "offer", offer: SENT_OFFER },
    path: "direct",
  }),
  receive("Receive", "Something offered, sender unnamed", {
    view: { s: "offer", offer: { ...SENT_OFFER, from: "" } },
    path: "direct",
  }),
  receive("Receive", "Something offered, by an emailed link", {
    view: { s: "offer", offer: SENT_OFFER },
    path: "direct",
    emailed: true,
  }),
  receive("Receive", "Something offered, through the relay", {
    view: { s: "offer", offer: SENT_OFFER },
    path: "relay",
  }),
  receive("Receive", "Something large offered", {
    view: { s: "offer", offer: { ...SENT_OFFER, size: 8000 * MB } },
    path: "direct",
  }),
  receive("Receive", "Receiving a file", {
    view: { s: "receiving", offer: FILE_OFFER, bytes: SIZE * 0.4, left: 42 },
    path: "direct",
  }),
  receive("Receive", "File received", {
    view: { s: "done", offer: FILE_OFFER, blob: undefined, sha256: SHA256 },
    path: "direct",
  }),
  receive("Receive", "File received, sender not told", {
    view: { s: "done", offer: FILE_OFFER, blob: undefined, sha256: SHA256, untold: true },
    path: "direct",
  }),
  receive("Receive", "File received through the relay", {
    view: { s: "done", offer: FILE_OFFER, blob: undefined, sha256: SHA256 },
    path: "relay",
  }),
  receive("Receive", "Two files to download", { view: heldFiles(), path: "direct" }),
  receive("Receive", "Two files to download and a secret", {
    view: heldFiles(SECRET),
    path: "direct",
  }),
  receive("Receive", "Save dialog didn't open, or was closed", {
    view: { s: "save", offer: FILE_OFFER },
    path: "direct",
  }),
  receive("Receive", "Something declined", { view: { s: "declined" } }),
  receive("Receive", "Receiving a secret", {
    view: { s: "receiving", offer: TEXT_OFFER, bytes: 0 },
    path: "direct",
  }),
  receive("Receive", "Secret shown", {
    view: { s: "done", offer: TEXT_OFFER, blob: new Blob([SECRET]), sha256: SHA256 },
    path: "direct",
  }),
  receive("Receive", "Secret shown, sender not told", {
    view: {
      s: "done",
      offer: TEXT_OFFER,
      blob: new Blob([SECRET]),
      sha256: SHA256,
      untold: true,
    },
    path: "direct",
  }),
  receive("Receive", "Long secret shown", {
    view: {
      s: "done",
      offer: { ...TEXT_OFFER, size: LONG_SECRET.length },
      blob: new Blob([LONG_SECRET]),
      sha256: SHA256,
    },
    path: "direct",
  }),

  ask(1, "Empty form", { building: { fields: [] } }),
  ask(1, "Form with fields", { building: { fields: SEVERAL }, requester: "Anna Lind" }),
  ask(1, "Label missing", {
    building: { fields: [{ kind: "file", label: "" }], touched: true },
  }),
  ask(1, "Label not allowed", {
    building: { fields: [{ kind: "text", label: "API   key" }] },
  }),
  ask(1, "Form full", {
    building: {
      fields: Array.from({ length: MAX_FIELDS }, (_, i) => ({
        kind: i % 2 ? "text" : "file",
        label: `Field ${i + 1}`,
      })),
    },
  }),
  ask(2, "Create the links", { building: { fields: SEVERAL, continued: true } }),
  ask(2, "Group with a file field", {
    building: { fields: SEVERAL, continued: true, group: true },
  }),
  ask(1, "Your name not allowed", {
    building: { fields: SEVERAL, continued: true },
    requester: "Anna   Lind",
    fromError: "unsafe",
  }),
  ask(1, "Your name too long with the form", {
    building: { fields: SEVERAL, continued: true },
    requester: "Anna Lind",
    fromError: "tooLong",
  }),
  ask(3, "Waiting for a sender", { view: WAITING }),
  ask(3, "Server unreachable", { view: WAITING, lostServer: true }),
  ask(3, "Two links", { view: WAITING, links: 2 }),
  ask(3, "Two links, one receiving", { each: [ONE.waiting, ONE.receiving] }),
  ask(3, "Two links, a safety number to compare", { each: [ONE.waiting, ONE.number] }),
  ask(3, "A safety number to compare after one that differed", {
    each: [{ ...ONE.number, lastCheck: "differed" }],
  }),
  ask(3, "A safety number to compare after one that was cut off", {
    each: [{ ...ONE.number, lastCheck: "cut" }],
  }),
  ask(3, "A safety number that differs, a fingerprint that matches", {
    each: [{ ...ONE.number, ...ONE.differs }],
  }),
  ask(4, "A safety number that differs, declined", {
    each: [{ ...ONE.differs, view: { s: "declined" }, typed: "", number: "" }],
  }),
  ask(3, "A safety number that differs, its sender gone", {
    each: [{ ...ONE.differs, view: WAITING, typed: "", number: "" }],
  }),
  ask(4, "A safety number that differs, already arriving", {
    each: [{ ...ONE.receiving, ...ONE.differs }],
  }),
  ask(4, "A safety number that differs, arrived", {
    each: [{ ...ONE.answers, ...ONE.differs, number: "" }],
    fields: SEVERAL,
  }),
  ask(3, "Two links, a file to save", { each: [ONE.waiting, ONE.unsaved] }),
  ask(3, "Two links, one failed", { each: [ONE.waiting, ONE.failed] }),
  ask(3, "Two links, a reply held back", { each: [ONE.waiting, ONE.held] }),
  ask(3, "Two links, both done", { each: [ONE.done, ONE.done] }),
  ask(3, "Link cap reached", { view: WAITING, links: MAX_REQUEST_LINKS }),
  ask(3, "Fingerprint, no sender yet", { view: WAITING, typed: FINGERPRINT }),
  ask(3, "Fingerprint, part of it", {
    view: WAITING,
    typed: FINGERPRINT.slice(0, 9),
    sender: FINGERPRINT,
  }),
  ask(4, "Fingerprint matches", {
    view: { s: "offer", offer: SENT_OFFER },
    path: "direct",
    typed: FINGERPRINT,
    sender: FINGERPRINT,
  }),
  ask(3, "Fingerprint matched, its sender gone", {
    view: WAITING,
    typed: FINGERPRINT,
    sender: FINGERPRINT,
  }),
  ask(3, "Fingerprint doesn't match", {
    view: { s: "offer", offer: SENT_OFFER },
    path: "direct",
    typed: `X${FINGERPRINT.slice(1)}`,
    sender: FINGERPRINT,
  }),
  ask(4, "File offered", { view: { s: "offer", offer: SENT_OFFER }, path: "direct" }),
  ask(4, "File received", {
    view: { s: "done", offer: FILE_OFFER, blob: undefined, sha256: SHA256 },
    path: "direct",
  }),
  ask(4, "File received, sender not told", {
    view: { s: "done", offer: FILE_OFFER, blob: undefined, sha256: SHA256, untold: true },
    path: "direct",
  }),
  ask(3, "Several, waiting", { view: WAITING, fields: SEVERAL }),
  ask(4, "Several, offered", {
    view: { s: "offer", offer: BUNDLE_OFFER },
    path: "direct",
    fields: SEVERAL,
  }),
  ask(4, "Several, receiving", {
    view: { s: "receiving", offer: BUNDLE_OFFER, bytes: BUNDLE_OFFER.size / 3, left: 12 },
    path: "relay",
    fields: SEVERAL,
  }),
  ask(4, "Several, received", {
    view: SEVERAL_RECEIVED,
    path: "direct",
    fields: SEVERAL,
  }),
  ask(3, "Another sender connected", problem("taken", false)),
  ask(3, "Sender left mid-download", problem("senderLeft", false)),
  ask(3, "Sender's Fidant out of date", problem("requestSenderOutdated", false)),
  ask(3, "This page out of date", problem("requestOutdated", false)),
  ask(3, "Group, waiting", { view: WAITING, fields: LUNCH, group: true }),
  ask(4, "Group, submissions", {
    view: WAITING,
    fields: LUNCH,
    group: true,
    submissions: SUBMISSIONS,
  }),
  ask(4, "Group, confirm stop", {
    view: WAITING,
    fields: LUNCH,
    group: true,
    submissions: SUBMISSIONS,
    confirming: true,
  }),
  ask(4, "Group, full", {
    fields: LUNCH,
    group: true,
    max: SUBMISSIONS.length,
    submissions: SUBMISSIONS,
  }),
  ask(4, "Group, stopped", { fields: LUNCH, group: true, submissions: SUBMISSIONS, stopped: true }),

  submit("Waiting for the requester's page", () => ({})),
  submit("One file asked", () => ({ form: [{ kind: "file", label: "Signed contract" }] })),
  submit("Requester gave a name", () => ({
    form: [{ kind: "file", label: "Signed contract" }],
    requester: "Anna Lind",
  })),
  submit("File chosen", () => ({
    form: [{ kind: "file", label: "Signed contract" }],
    file: FILE,
    hash: { status: "ready", hex: SHA256 },
  })),
  submit("File could not be read", () => ({
    form: [{ kind: "file", label: "Signed contract" }],
    fileError: "pickedLostField",
  })),
  submit("File lost after Submit", () => ({
    form: [{ kind: "file", label: "Signed contract" }],
    fileError: "pickedLostSubmitted",
  })),
  submit("One text asked", () => ({ form: [{ kind: "text", label: "API key" }] })),
  submit("Several fields", () => ({ form: SEVERAL })),
  submit("Group request", () => ({ form: LUNCH, group: true })),
  submit("Couldn't connect", () => ({
    sender: submission([joined(), on("timeout")]),
  })),
  submit("Group link closed", () => ({ sender: submission([joined(), on("closed")]) })),
  submit("Asks for our relay", () => ({
    sender: submission([joined(false), turnUp, on("stalled")]),
  })),
  submit("Submitted, waiting", () => submittedFile([])),
  submit("Submitted, asks for our relay", () =>
    submittedFile([joined(false), turnUp, on("stalled")]),
  ),
  submit("Sending", () => submittedFile(SENDING)),
  submit("Safety number", () => ({
    ...submittedFile([joined(), on("channel-open"), path("direct")]),
    number: "482 913",
  })),
  submit("Delivered", () => submittedFile(DELIVERED)),
  submit("Delivered through the relay", () => submittedFile(RELAYED)),
  submit("Declined", () => submittedFile([joined(), on("channel-open"), on("declined")])),
  submit("Interrupted", () => submittedFile([...SENDING, on("dropped")])),
  submit("Submitted, group link closed", () => submittedFile([joined(), on("closed")])),
  submit("Interrupted, may have arrived", () =>
    submittedFile([...SENDING, on("end-sent"), on("dropped")]),
  ),
  submit("Connecting again, may have arrived", () =>
    submittedFile([...SENDING, on("end-sent"), on("dropped"), joined(true, "again")]),
  ),
  submit("Couldn't connect again, may have arrived", () =>
    submittedFile([
      ...SENDING,
      on("end-sent"),
      on("dropped"),
      joined(true, "again"),
      on("timeout"),
    ]),
  ),
  submit("Took too long", () => submittedFile([...SENDING, on("declined")])),
  submit("Server unreachable", () => ({
    form: [{ kind: "file", label: "Signed contract" }],
    lostServer: true,
  })),
  submit("Form changed", () => ({
    form: [{ kind: "file", label: "Signed contract" }],
    formChanged: true,
  })),
  submit("Broken link", () => ({ broken: true })),

  ...PROBLEMS.map((key) => receive("Receive problems", key, problem(key, false))),
  ...PROBLEMS.filter((key) => key in en.secret.problems).map((key) =>
    receive("Receive problems, secret", key, problem(key, true)),
  ),
];
