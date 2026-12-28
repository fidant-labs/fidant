// The text of the transfer pages: send (a file or a secret), request, receive and submit, with
// the trace log they share. One file for all of them, so fetching it doesn't tell which one opened.
// site-transfer-sv.ts must have the same keys; messages.test.ts checks it.

import type { ConnectionPath, ErrorCode, LoggedRefusal } from "@fidant/protocol";
import type { Role, Stated, What, Where, Who } from "../lib/trace-log.ts";

/** What the trace log's text needs besides a line: whose page it is, and how to write a size. */
export type TraceContext = { role: Role; size: (bytes: number) => string };

/**
 * The trace log's text (lib/trace-log.ts). Keyed by its kinds, so a new kind fails the typecheck
 * until it is worded here and in site-transfer-sv.ts. Lines get only the fields the model carries: 6-character
 * link IDs, counts, sizes, routes and reason codes.
 */
export type TraceTexts = {
  /** Names the Traces sheet and starts the Traces button's name from lg. */
  title: string;
  /** Each page's Traces button's name, with how many traces are still kept. */
  button: (left: number) => string;
  note: string;
  empty: string;
  /** The pill that names who holds a line's trace. */
  who: Record<Who, string>;
  /** The pill that names where the holder keeps it. */
  where: Record<Where, string>;
  what: {
    [K in What["kind"]]: (what: Extract<What, { kind: K }>, context: TraceContext) => string;
  };
  /** How long a trace lasts as documented, in a few words. */
  stated: Record<Stated, string>;
  /** How long this page saw a trace last; `span` is already formatted, like "29 s". */
  lasted: (span: string) => string;
  /** A trace that lasts until someone deletes it. */
  stays: string;
  refused: Record<LoggedRefusal, string>;
  errors: Record<ErrorCode, string>;
  paths: Record<ConnectionPath, string>;
};

/** A link ID as the log shows it: its 6-character prefix and an ellipsis. */
const id = (link: string) => `${link}…`;
/**
 * `channel` is set on a card made for a chat's channel, whose name is a label like `#general (2)`, not a person's.
 * `posted` says that the page posted the link there: only then does a text say where it was opened.
 */
const linkOf = (name: string, channel?: string) =>
  channel ? `the link for ${name}` : `${name}'s link`;
const LinkOf = (name: string, channel?: string) =>
  channel ? `The link for ${name}` : `${name}'s link`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const traces: TraceTexts = {
  title: "Traces",
  button: (left) => (left === 0 ? "Traces" : `Traces, ${left} still kept`),
  note: 'Times are when this page saw each event. "Lasted" is how long this page saw a trace last. Every other duration is how our server, our relay, the CDN and the browsers are built to behave, which this page can\'t check.',
  empty: "Nothing yet.",
  who: {
    server: "Server",
    relay: "Relay",
    cdn: "CDN",
    sender: "Sender",
    recipient: "Recipient",
    connection: "Connection",
  },
  where: {
    memory: "Memory",
    log: "Log",
    reports: "Reports",
    addressBar: "Address bar",
    disk: "Disk",
  },
  what: {
    connected: () =>
      "This page connected. It sees this page's IP address and the usual browser details any website gets.",
    holdsLink: ({ link }) => `Link ID ${id(link)}, never the part of the link that unlocks it.`,
    holdsLinkMaybe: ({ link }) =>
      `Link ID ${id(link)}, unless another connection holds it. Never the part of the link that unlocks it. Our server doesn't say which links it skipped.`,
    alreadyHosted: () =>
      "Took the other links and skipped any that another connection still holds. This page asks again shortly.",
    paired: ({ link }, { role }) =>
      role === "sender"
        ? `Paired a recipient's page with link ID ${id(link)}. It sees both pages' IP addresses.`
        : `Paired this page with the sender's on link ID ${id(link)}. It sees both pages' IP addresses.`,
    rejoined: ({ link }, { role }) =>
      role === "sender"
        ? `That the recipient's connection on link ID ${id(link)} dropped, and when, because their page joined again.`
        : `That this page's connection on link ID ${id(link)} dropped, and when, because it joined again.`,
    credentials: () => "Made relay credentials for this pair and sent them to both pages.",
    relayed: ({ link, count, bytes }, { size }) =>
      `Passed on ${plural(count, "encrypted setup message", "encrypted setup messages")} (${size(bytes)}) for link ID ${id(link)}, which it can't read, unless someone pasted the link after one of our Slack commands or into a mail to limit@relay.fidant.se.`,
    requestKey: ({ link }) =>
      `Passed on the sender's public key for link ID ${id(link)}, unencrypted, so our server and the load balancer in front of it can read it. The key is not secret and unlocks nothing on its own.`,
    serverToken: ({ link }) =>
      `A random token for this page's place in the transfer on link ID ${id(link)}, which it doesn't log.`,
    parked: ({ link }) =>
      `This page's request to join link ID ${id(link)}, which it holds until a sender connects to that link or this page's connection closes. It tells this page nothing while it waits.`,
    logHost: ({ links }) =>
      links === undefined
        ? "A line, if the links this page holds changed, with how many it holds, not counting any another connection holds, and without their IDs."
        : links === 0
          ? "A line that this page holds no links."
          : `A line that this page holds ${plural(links, "link", "links")}, without their IDs.`,
    logJoined: ({ link }, { role }) =>
      role === "sender"
        ? `A line that a recipient's page joined link ID ${id(link)}.`
        : `A line that this page joined link ID ${id(link)}.`,
    logParked: ({ link, maybe }) =>
      maybe
        ? `A line that this page waited for a sender on link ID ${id(link)}, if our server held its request before answering. The answer doesn't say.`
        : `A line that this page waited for a sender on link ID ${id(link)}.`,
    logRelay: ({ link, count, bytes }, { size }) =>
      `${plural(count, "line", "lines")} for setup messages on link ID ${id(link)}, with their sizes (${size(bytes)} in all).`,
    logRefused: ({ link, reason }, { role }) =>
      role === "sender"
        ? `A line that this page turned a recipient away on link ID ${id(link)}, with the reason: ${traces.refused[reason]}.`
        : `A line that this page was turned away on link ID ${id(link)}, with the reason: ${traces.refused[reason]}.`,
    logLeft: ({ link, later }, { role }) =>
      role === "sender"
        ? `A line that the recipient's page left link ID ${id(link)}.`
        : later
          ? `A line that this page left link ID ${id(link)}, if this page doesn't take its place back. Our server writes it when it lets go of this page's place.`
          : `A line that this page left link ID ${id(link)}.`,
    logHostGone: ({ link, later }, { role }) =>
      role === "sender"
        ? later
          ? `A line that this page was gone on link ID ${id(link)}, if the recipient's page is still there. Our server writes it when it lets go of this page's links.`
          : `A line that this page was gone on link ID ${id(link)}, because the recipient's page was still there.`
        : `A line that the sender was gone on link ID ${id(link)}.`,
    logHostClosed: ({ links }) =>
      links === undefined
        ? "A line that this page's connection closed, with how many links it still held then, without their IDs. No line if it held none."
        : `A line that this page's connection closed while it held ${plural(links, "link", "links")}, without their IDs.`,
    logPath: ({ path }) =>
      `A line with how the connection went: ${traces.paths[path]}. No link ID.`,
    logResume: ({ link, refused }) =>
      refused
        ? `A line that this page asked to take back its place on link ID ${id(link)}, and couldn't.`
        : `A line that this page took back its place on link ID ${id(link)}.`,
    logError: ({ code }) =>
      `A line that it rejected a message from this page: ${traces.errors[code]}.`,
    stunSees: () =>
      "Sees each browser's public IP address when the browser asks it for that address. It keeps no log of it, apart from a temporary log only to fix a fault or stop abuse.",
    relayAdded: () =>
      "Added to this connection, so it can see both browsers' IP addresses, even if a direct route wins.",
    relayCarries: () => "Carries the encrypted data between the two browsers. It can't unlock it.",
    cdnPath: ({ link }) =>
      `Saw this page's address, which holds the whole link ID ${id(link)}, and this browser's IP address, never the part of the link that unlocks it. It has its request logs off. Its own reports keep the 150 most requested page addresses of each day, without IP addresses. Not read yet: whether they keep this address as asked, with the link ID, or the name of the stored page sent in its place, which holds no link ID.`,
    linkKey: ({ link }) =>
      `Link ${id(link)} and the part that unlocks it, only in this tab's memory.`,
    relayCredentials: () => "Relay credentials from our server.",
    browserToken: ({ link }) =>
      `A random token from our server for this page's place in the transfer on link ID ${id(link)}, in memory.`,
    addressBar: ({ request }) =>
      request
        ? "The request link, with the requester's public key, in the address bar and the browser's history. It holds no secret."
        : "The link, with the part that unlocks it, in the address bar and the browser's history.",
    received: ({ secret, count }) =>
      secret
        ? `The ${count === 1 ? "secret" : "secrets"}, in this page's memory.`
        : "What you save, where you save it. A file you haven't saved is only in this page's memory.",
    newTransfer: () => "A new transfer starts here.",
    delivered: ({ secret, count }) =>
      secret
        ? `The ${count === 1 ? "secret" : "secrets"}, checked on arrival.`
        : `The ${count === 1 ? "file" : "files"} this page sent, checked on arrival. A file they haven't saved is only in their page's memory.`,
    path: ({ path }) => `Route: ${traces.paths[path]}.`,
  },
  stated: {
    connection: "while connected",
    dropped: "about 1 min",
    log14d: "14 days, usually gone by day 17",
    notKept: "not kept",
    tab: "until tab closes",
    credential5m: "5 min",
    relayNoLog: "not kept; a fault log up to 7 days",
    relayAllocation: "while the allocation lasts; a fault log up to 7 days",
    history: "until history is cleared",
    peerConnection: "while connected",
    attempt: "until transfer ends",
    cdnReports: "up to 60 days in CloudFront's reports",
  },
  lasted: (span) => `lasted ${span}`,
  stays: "until deleted",
  refused: {
    used: "the link was already used",
    busy: "the link was in use or had too many tries in a short time, or too many links already waited from the same address",
    unknown: "the link isn't open",
    drop: "the sender gave up on that attempt",
    starting: "our server had just started",
  },
  errors: {
    "bad-message": "a message it couldn't read",
    "wrong-role": "a message this page's role doesn't send",
    "already-hosted": "a link another connection holds",
    "already-joined": "a join for another link on the same connection",
    "not-on-link": "a message for a link this page isn't on",
  },
  paths: {
    direct: "direct, with no relay",
    stun: "direct, over the public addresses our relay helped find",
    relay: "through our relay",
    failed: "failed",
  },
};

/** Under every ending a sender who only left Fidant for another app can cause. It must hold for a link that is gone for good too. */
const goBack =
  "Ask the sender to check that the link is still there and keep Fidant open on the screen, then try again. If the link is gone, ask for a new one.";
/** When the recipient's own device was offline. */
const connectFirst = "Connect to the internet, then try again.";
const continues = "If the link still works, the download can continue where it stopped.";
/** The same after a connection that failed or was lost, which the network can cause too. */
const goBackFirst =
  "If the sender is on a phone, ask them to go back to Fidant before you try again.";
/** Titles that several endings share. */
const senderGone = "The sender is no longer connected";
const senderLost = "The connection to the sender was lost";
const unconfirmed = (continues = "") => ({
  title: "The safety number wasn't confirmed",
  body: `The connection ended before both of you had confirmed it, which has to happen within 5 minutes. Try again to compare a new number.${continues} If the link no longer works, ask the sender for a new one.`,
  offline: `The safety number wasn't confirmed. Connect to the internet, then try again to compare a new number.${continues}`,
});
/** What ends a request, or only pauses it. */
const requestEnds =
  "Closing or reloading the tab ends the request. In the background, the browser can pause it until you come back, and sometimes reloads it.";

export const transfer = {
  send: {
    continue: "Continue",
    title: "Send something securely",
    lede: "Add files, secrets or both, then make a link for each person. It all goes from this browser to them, encrypted, and is never uploaded or stored along the way.",
    addFile: "Add file",
    addSecret: "Add secret",
    step: (n: number, of: number) => `Step ${n} of ${of}`,
    peopleHeading: "Add recipients",
    peopleLede:
      "Add each person you want to send to. Each one gets their own link, which works once.",
    change: "Change",
    connectionOptions: "Connection options",
    addEmail: "Add recipient and email link",
    addEmailCheck: "Add recipient and email link with safety number",
    // One entry per kind of link; a later kind (BankID) adds its own.
    linkKind: {
      label: "Verification",
      plain: "Link",
      check: "Safety number",
    },
    share: "Share",
    shareFor: (name: string) => `Share link for ${name}`,
    // No-break spaces keep the count on one line.
    sendingBar: (delivered: number, total: number) =>
      `${delivered}\u00a0of\u00a0${total}\u00a0delivered`,
    /** After that count, for the links whose receipt was lost (decision 0244). */
    maybeArrived: (count: number) => `, ${count}\u00a0may\u00a0have\u00a0arrived`,
    keepOpen: "Keep the tab open",
    /** The same on a phone, which pauses a page that isn't on the screen, open or not. */
    keepOnScreen: "Keep this page on screen",
    // The bar shows these as two lines without full stops; a sentence built from them adds its own.
    allDone: "Every link has delivered what you sent",
    closeTab: "You can close this tab",
    notifyMe: "Notify me",
    notifyOn: "Notifications on",
    notifyBlocked: "Notifications blocked",
    summary: (done: number, total: number) =>
      `${done} of ${total} links have delivered what you sent`,
    delivered: "Delivered",
    doneTitle: "All delivered",
    lostServer:
      "Lost the connection to the server. Trying to reconnect… Anything already on its way can finish. Nobody new can connect until it's back, so keep this page open.",
    fromLabel: "Your name",
    optional: "(optional)",
    fromHint: "Shown to the people you send to.",
    fromHintEmail:
      "If we email a link, your name also goes in that email, marked as not verified. Our server puts it there and doesn't keep it.",
    allowRelay: "Use our relay if needed",
    /** `sized`: the relay can tell roughly how much goes. A secret sent alone is padded. */
    allowRelayHint: (sized: boolean) =>
      `Some networks block direct connections. Tick this and what you send goes through our relay in Stockholm when that happens, still encrypted. The relay sees both IP addresses${sized ? " and roughly the size" : ""}, but can't open it. Leave it unticked and this page asks you when a link can't connect directly and our relay is available. You can then allow the relay for that link. Tick it while links are asking and the relay is allowed for all of them. Either way the relay sees each IP address, because each browser learns its public address from the relay.`,
    ask: (name: string, channel?: string) =>
      `${LinkOf(name, channel)} was opened but couldn't connect directly. It is waiting for your answer: allow our relay?`,
    allowRelayFor: (name: string) => `Allow our relay for ${name}`,
    askTitle: "A link is waiting for you",
    askBody: "It couldn't connect directly. Open Fidant to allow our relay.",
    fromError: {
      unsafe:
        "Your name contains characters that can't be sent, or three or more spaces in a row. Remove them and try again.",
      tooLong:
        "Your name and a file name are too long together. Shorten your name or rename that file.",
    },
    chooseFile: "Choose a file",
    orDrop: "or drop here",
    fileError: {
      unsafe:
        "This file name contains characters that can't be sent, or three or more spaces in a row. Rename the file and try again.",
      tooLong: "This file name is too long to send. Rename the file and try again.",
      tooBig: "This file is too big to send. Fidant sends files up to 4 PiB.",
      /** A group request's submit page, over MAX_GROUP_FILES_BYTES (decision 0116, point 5). */
      groupTooBig:
        "A group request takes up to 32 MiB of files. To send more, ask the requester for a request link for one person.",
      tooMany:
        "One send holds up to 10 items, files and secrets together. Choose fewer files, or remove some.",
      local: "The file from the CLI didn't arrive. Run the CLI again, or choose the file here.",
      localBlocked:
        "This page couldn't reach the CLI on this computer. Your browser may have blocked it: if it asked whether this site may access other apps and services on this device and you chose Block, running the CLI again doesn't help until you allow it. In Chrome, click the icon to the left of the address and set Local network access to Allow. Firefox asks again on the next try, unless you told it to remember your choice; then remove that choice from the icon to the left of the address. Stop the CLI, then run it again, or choose the file here.",
      localLost:
        "The CLI stopped, so the file it handed over can't be sent any more. Run the CLI again, or choose the file here.",
      localLostLinks:
        "The CLI stopped, so the file it handed over can't be sent any more, and links that haven't got it no longer work. Run the CLI again, or remove everyone and choose the file here.",
      pickedLost:
        "This page can't read a file you chose, so it's no longer in the list. It may have been changed, moved or deleted. Choose it again.",
      pickedLostLinks:
        "This page can't read a file you chose, so links that haven't got it no longer work. It may have been changed, moved or deleted. Remove everyone, then choose what to send again.",
      /** The submit page, before and after Submit (decision 0220). */
      pickedLostField:
        "This page can't read the file you chose. It may have been changed, moved or deleted. Choose it again.",
      pickedLostSubmitted:
        "This page can't read the file you chose, so your submission was stopped. The file may have been changed, moved or deleted. Choose it again, then submit again.",
      localSafari:
        "Safari can't take a file from the CLI. Stop the CLI, then choose the file here, or run fidant send <file> to send it from the terminal.",
      /** The CLI's address opened in a tab that already has an item or a link. */
      localNewTab:
        "This page keeps what you've already added, so open the CLI's address in a new tab to send that file.",
    },
    /** After the error, when the refused pick held several files. */
    noneAdded: "None of the files you just chose were added.",
    fileChosen: (name: string, size: string) => `File chosen: ${name}, ${size}`,
    filesChosen: (count: number, size: string) => `${count} files chosen, ${size}`,
    removeSecret: "Remove secret",
    fromCommand:
      "Getting the file from the CLI… Your browser may first ask whether this site may access other apps and services on this device. Choose Allow, or the file can't arrive.",
    handed: {
      title: "Take this file from the CLI?",
      body: "A program on this computer handed it over. Take it only if you just ran fidant browser for it. This page can't tell if that program is the CLI.",
      take: "Take the file",
      other: "Choose another file",
    },
    preparing: "Preparing…",
    readFailed: "Couldn't read a file you chose. Choose it again.",
    lostLink: "What you chose can't be sent any more, so this link no longer works.",
    hashPending: "Not ready yet",
    locked: "Remove everyone to change your name or what you send.",
    lockedDone:
      "To change your name or what you send, choose Send a new file or secret in the green bar at the bottom.",
    newSend: "Send a new file or secret",
    cleared: "Ready for a new file or secret. The old links are gone from this page.",
    recipientLabel: "Who is it for?",
    recipientPlaceholder: "Their name",
    add: "Add recipient",
    addCheck: "Add recipient with safety number",
    nameError: {
      missing: "Enter a name.",
      taken: "That name is already on the list.",
    },
    emailChoice: "Email the link for me (less private)",
    emailMore: "What emailing a link means",
    emailLabel: "Their email address",
    emailError: "Enter a valid email address, like name@example.com.",
    emailNotice:
      "Our server will see this link's key once, to write the email. It doesn't store or log the key, but our mail service and anyone who reads the email on its way can see the key too. The link, key included, stays in the recipient's mailbox: anyone who can read that mailbox could receive what you send. For this link, our server could also put itself between you and the recipient. To see if it does, choose Safety number and compare it with the recipient. Sending the link yourself avoids all of this.",
    check: {
      hint: "With a safety number, you compare 6 digits with them by phone or in person before anything is sent, so you know nobody is in between.",
      ask: (name: string, channel?: string, posted = false) =>
        `Ask ${channel ? (posted ? `whoever opened the link in ${channel}` : "the person the link is for") : name} to read the number on their screen. Does it match?`,
      tip: "Do it in a call or face to face, so you can tell who you're talking to.",
      matches: "It matches",
      differs: "It differs",
      matchesFor: (name: string) => `It matches for ${name}`,
      differsFor: (name: string) => `It differs for ${name}`,
      titleFor: (name: string) => `Safety number for ${name}`,
      later: "Not now",
      compare: "Compare number",
      compareFor: (name: string) => `Compare number for ${name}`,
      waiting: "Waiting for them to confirm too",
      /** `sent`: the card says that an earlier try may have arrived, so opening the link again depends on that. */
      differed: (sent: boolean) =>
        `${sent ? "If it didn't arrive, ask" : "The link still works. Ask"} them to press Try again or open the link again, then compare the new number.`,
      /** On the card from when a number differed until one matches: anyone who has the link can say so (decision 0242). */
      mismatched:
        "The safety number was marked as different. A digit may have been misheard, or someone may have been in between.",
      /** In its place when the connection ended first, as an ordinary drop does too. */
      cut: "An earlier connection ended before the safety number was confirmed.",
      /** In the dialog, over a number to compare after one marked as different. */
      mismatchedBefore:
        "The number was marked as different before. Someone may be in between, so check every digit.",
      expired:
        "The safety number wasn't confirmed within 5 minutes. The link still works if you want to try again.",
      /** `warned`: the card says already that someone may have been in between. */
      limit: (times: number, channel: string | undefined, warned: boolean) =>
        `The check failed ${times} times, so this link no longer works. ${warned ? "" : "Someone may be trying to get between you. "}${channel ? `Create a new link for ${channel}.` : "Add the recipient under another name for a new link."}`,
    },
    fileFirst: "Add a file or a secret first.",
    full: (max: number) => `You can send to up to ${max} people at a time.`,
    recipients: "Recipients",
    steps: {
      waiting: "Waiting",
      checking: "Checking",
      opened: "Opened",
      receiving: "Receiving",
      delivered: "Done",
    },
    status: {
      waiting: (name: string, again = false) =>
        `Waiting for ${name}'s link to be opened${again ? " again" : ""}`,
      connecting: (name: string) => `Connecting through ${name}'s link…`,
      offered: (name: string, channel?: string) => `${LinkOf(name, channel)} has been opened`,
      declined: (name: string, channel?: string) =>
        `${LinkOf(name, channel)} was opened, but the recipient declined. The link still works.`,
      receiving: (name: string, channel?: string) => `Sending through ${linkOf(name, channel)}`,
      delivered: (name: string, channel?: string) => `Delivered through ${linkOf(name, channel)}`,
      interrupted: (name: string, channel?: string) =>
        `The transfer through ${linkOf(name, channel)} was interrupted. The link can be opened again to retry.`,
      /** In its place beside `unconfirmed` or `earlier`. `atEnd`: this try was the one lost after all of it went out. */
      interruptedMaybe: (atEnd: boolean, name: string, channel?: string) =>
        `The transfer through ${linkOf(name, channel)} was interrupted${atEnd ? " at the end" : ""}. If it didn't arrive, the link can be opened again.`,
      failed: (name: string, channel?: string) =>
        `What you sent didn't arrive intact through ${linkOf(name, channel)}. The link can be opened again to retry.`,
      /** Beside any of these, from when a try was lost after all of it went out until the next one starts (decision 0244). */
      unconfirmed: (name: string, channel?: string, posted = false) =>
        `What you sent may have arrived, so ask ${channel ? (posted ? `in ${channel}` : "the person the link is for") : name} before you send it again.`,
      /** The same from then on, until one is confirmed. */
      earlier: (name: string, channel?: string, posted = false) =>
        `An earlier try may have arrived, so ask ${channel ? (posted ? `in ${channel}` : "the person the link is for") : name} before you send it again.`,
      senderOutdated: (name: string, channel?: string) =>
        `${LinkOf(name, channel)} was opened on a newer version of Fidant. To send through a new link, reload this page and ${channel ? "create the link again" : `add ${name} again`}. Reloading clears every link on this page.`,
      recipientOutdated: (name: string, channel?: string, posted = false) =>
        `${LinkOf(name, channel)} was opened on an older version of Fidant. Nothing is wrong with what you're sending. Ask ${channel ? `whoever opened the link${posted ? ` in ${channel}` : ""}` : "them"} to reload that page.`,
    },
    /** In place of `status.delivered` when all of it is known to have gone directly. The card's title names the link, so only screen readers get `through`. */
    straight: {
      status: "Delivered straight to their device",
      through: (name: string, channel?: string) => `, through ${linkOf(name, channel)}`,
    },
    noConnect: (name: string, channel?: string) =>
      `${LinkOf(name, channel)} was opened but couldn't connect to your device. The link still works if they try again.`,
    /** The link they opened had another key than ours, or our server changed what their page sent. */
    badLink: (name: string, channel?: string) =>
      `${LinkOf(name, channel)} was opened, but part of it seems to be wrong. The link still works, so send them the whole link again.`,
    noRelay: (name: string, channel?: string) =>
      `${LinkOf(name, channel)} was opened but couldn't connect directly, and our relay isn't available right now. The link still works if they try again.`,
    /** `to` is the masked address, like a***@example.se. The card holds the space of `sent` and `verified`, so `sending` and `verifying` are no wider than `sent`. */
    mail: {
      sending: (to: string) => `Emailing ${to}`,
      sent: (to: string) => `Email sent to ${to}`,
      failed: (to: string) =>
        `Email not sent to ${to}. To try again, remove this recipient and add them again, or add them without an email address and share the link yourself.`,
      limit: (to: string) =>
        `Email not sent to ${to}: too many emails right now. Copy the link below and share it yourself. It's a new link, because our server had seen the first link's secret.`,
      verifying: (to: string) => `Code sent to ${to}`,
      verified: (to: string) => `Code entered: ${to}`,
      lost: (to: string) =>
        `The link emailed to ${to} stopped working when the connection to our server dropped. To send it again, remove this recipient and add them again.`,
    },
    progressFor: (name: string) => `Progress for ${name}`,
    copy: "Copy link",
    copyFor: (name: string) => `Copy link for ${name}`,
    /** Over the cards, while a link can still be sent to someone. */
    shareTip:
      "Send each link in a private message, not in a group. Anyone who has a link can open it until it has been used.",
    /** Over the cards on a phone, while any link is unfinished. */
    comeBack: "Come back here after sharing a link. It can pause while you're in another app.",
    copyNote: {
      copied: "Copied",
      failed: "Couldn't copy. Select the link below and copy it yourself.",
    },
    removeFor: (name: string, channel?: string) =>
      channel ? `Remove the link for ${name}` : `Remove ${name}`,
    linkFor: (name: string) => `Link for ${name}`,
    chatLine: "Open this link now. It works once, and only while the sender's Fidant page is open.",
    /** "Post in #channel" on a page opened from a Slack command. `where` is `#general (acme.slack.com)`: the channel and the workspace. */
    post: {
      to: (where: string) => `Post in ${where}`,
      toFor: (where: string, name: string) => `Post in ${where}, link for ${name}`,
      failed: (where: string) => `Couldn't post in ${where}. Copy the link instead.`,
      over: "Slack takes no more posts from this command. Copy the link instead.",
    },
    /** A page opened from a chat with a target it can post to. `channel` is the channel alone, as `#general`. */
    chat: {
      title: (channel: string) => `Send something securely in ${channel}`,
      heading: (channel: string) => `Post it in ${channel}`,
      lede: (channel: string) =>
        `Each link goes to ${channel}, and only the first person who opens it gets what you send. Create one link for each person who should get it.`,
      create: (channel: string) => `Create a link for ${channel}`,
      closed:
        "Slack takes no more posts from this command, so name each recipient and send them their link.",
      unposted: "Not posted yet",
      waiting: (channel: string, again = false) =>
        `Waiting for someone in ${channel} to open it${again ? " again" : ""}`,
      opened: (channel: string) => `Opened in ${channel}`,
      /** `time` is the local time, as 14:32. */
      posted: (channel: string, time: string) => `Posted in ${channel} at ${time}`,
      /** After a mention of the sender, on the post's first line. The same for every send, so the chat isn't told what goes. */
      lead: "shared something through Fidant:",
    },
  },
  receive: {
    connecting: "Connecting to the sender…",
    /** While the browser says that the recipient's own device is offline. */
    ownNetwork: {
      title: "You're not connected to the internet",
      connecting: "You're not connected to the internet. Connect to go on.",
      /** In their place once the device is online again. */
      back: { title: "You're online again", body: "Press Try again to go on." },
    },
    askingRelay:
      "Couldn't connect directly. Waiting for the sender to allow our relay. They must have Fidant open and answer there.",
    /** After a minute of `askingRelay`. */
    askingLong: "This is taking a while. Contact the sender and ask them to check Fidant.",
    /** A request page's join, which waits for its sender. */
    waiting: {
      title: "Waiting for the sender",
      body: "There's no time limit. Keep this tab open: closing or reloading it makes the request link stop working.",
    },
    /** After another sender connected to a request, waits for a new one. */
    waitAgain: "Wait for a new sender",
    /** The code step of a link that was emailed. `to` is the masked address, like a***@example.se. */
    verify: {
      title: "Confirm your email to open this link",
      body: (to: string) => `We'll email a code to ${to}.`,
      send: "Send me a code",
      sending: "Sending a code…",
      codeLabel: "Code from the email",
      submit: "Continue",
      results: {
        sent: "Code sent. Check your email.",
        wait: "No new code yet. Try again in a minute, or in an hour if this keeps happening.",
        limit: "Too many codes for this link. Ask the sender to send you the link again.",
        failed: "We couldn't send the code. Try again in a moment.",
        wrong: "That code is wrong. Try again.",
        expired: "The code has expired. Ask for a new one.",
        tries: "Too many wrong tries. Ask for a new code.",
      },
    },
    /** Above each step's heading from the offer on, with the sender's typed name. */
    from: (name: string) => `From ${name}`,
    /** Beside the sender's typed name, which nobody checks. */
    notVerified: "not verified",
    memoryWarning:
      "This browser keeps everything you receive in memory until you save it, which can slow down or crash the tab. Chrome or Edge on a computer saves straight to disk.",
    download: "Download",
    /** Above the Download buttons, while this many files are only in the page's memory. */
    notSaved: (files: number): string =>
      files > 1
        ? `${files} files aren't saved yet. Download them before you close this tab.`
        : "One file isn't saved yet. Download it before you close this tab.",
    /** In its place once Download was pressed for each: the page can't tell whether the browser saved them. */
    noneLeft: "Nothing left to download.",
    downloaded: "Downloaded",
    /** In place of a received text while the request page holds it back (decisions 0084 and 0120). */
    held: "Shown once you have checked who sent it.",
    /** A request of several fields, answered by one bundle (decision 0109). */
    bundle: {
      title: "The sender answered your request",
      receive: "Receive",
      /** Under Receive, when the files go to a folder the requester picks (decision 0174). */
      folderNext:
        "This reply is large. When you press Receive, your browser asks for a folder to save the files in.",
      verified: "We checked it: this is exactly what was sent, and it answers your request.",
      /** When every answer is a text or a choice. */
      answersTitle: "Here are the answers",
      answersNotSaved:
        "Text answers aren't saved anywhere. Copy them before you close this tab or start over.",
    },
    /**
     * A file or a secret sent as a bundle (decision 0111): the offer says which only after
     * Receive, once the bundle's list of items has arrived.
     */
    sent: {
      title: "You've been sent something",
      what: "One or more files or secrets",
      /** When the save dialog couldn't open by itself after Receive, or was closed. */
      save: (name: string) => `Save ${name}`,
      saveBody: "Choose where to save the file. It arrives once you have.",
      /** Several files arrive into one folder the recipient picks, never over a file already in it. */
      chooseFolder: "Choose a folder",
      folderBody: "Choose a folder to save the files in. They arrive once you have.",
      savedInFolder: "Saved in the folder you chose",
      /** The name the file got there follows, in quotes, when it isn't the sender's. */
      savedInFolderAs: "Saved in the folder you chose, as",
      verified: "We checked it: this is exactly what was sent.",
      stop: "Stop",
      declinedTitle: "You declined",
      showAgain: "Show it again",
      /** Problems that end the attempt before the list says whether it is a file or a secret. */
      problems: {
        lost: {
          title: senderLost,
          body: `Nothing was received. ${goBackFirst}`,
          offline: `Nothing was received. ${connectFirst}`,
        },
        invalid: {
          title: "Something went wrong with the transfer",
          body: "The sender sent data we couldn't read, so nothing was received.",
          detail: "A frame from the sender failed to decrypt or broke the transfer format.",
        },
      },
    },
    decline: "Decline",
    offerCaption: (from: string) =>
      `Sent from ${from ? `${from}'s` : "the sender's"} device to yours. Encrypted, and never stored along the way.`,
    receivingTitle: "Downloading…",
    progressLabel: "Download progress",
    stillTrying: "Nothing new for a while. Still trying.",
    receivingCaption: (keepOpen: string) =>
      `Receiving from the sender. ${keepOpen} until it's done.`,
    doneTitle: "Download complete",
    /** In place of doneTitle, until each file held in the page's memory is downloaded. */
    unsavedTitle: "Received but not saved yet",
    verified: "We checked it: this is exactly the file that was sent.",
    autoDownload: "Your browser should be saving it now. Didn't see it?",
    onceNotice: "This link works once, and only while the sender stays connected.",
    offerTip:
      "Not expecting this? Ask the sender in another way, such as a call, before you press Receive.",
    openTip: "Open files only from people you trust. Fidant doesn't scan them for viruses.",
    savedWhereChosen: "It's saved where you chose.",
    /** As savedInFolderAs, for one file. */
    savedWhereChosenAs: "Saved where you chose, as",
    /** Under what arrived, when the connection was lost before the page could send its receipt. */
    untold:
      "This arrived, but the connection was lost before we could tell the sender. Their page may say that it was interrupted, so let them know that it arrived. You don't need to try again.",
    saveFile: "Save file",
    straight: "It came straight from the sender's device",
    doneCaption: "Sent from the sender's device to yours. Encrypted the whole way.",
    declinedBody:
      "You can close this tab. If you change your mind, the link still works while the sender stays connected.",
    tryAgain: "Try again",
    check: {
      heading: "Safety number",
      read: "Read this number to the sender.",
      matches: "They said it matches",
      differs: "They said it differs",
      waiting: "Waiting for the sender to say it matches too.",
      why: "The number comes from this connection. If someone sat between you and the sender, your screens would show different numbers.",
      expires: "The safety number expires after 5 minutes.",
    },
    // The bottom bar: short, at most two rows beside the bell and the Traces button.
    bar: {
      connecting: "Connecting to the sender",
      waiting: "Waiting for the sender",
      verify: "Confirm your email",
      check: "Compare the safety number",
      checkWaiting: "Waiting for the sender",
      offer: "Ready when you are",
      save: "Choose where to save",
      checked: "Checked, exactly as sent",
      unsaved: (files: number): string =>
        files > 1 ? "Press Download for each file" : "Press Download to save the file",
      stopped: "Not received",
      /** For a link that is used, busy or not active: whoever received what was sent can read it too. */
      link: "The link can't be used",
    },
    // Fixed text only: the system keeps a notification outside the page, so never a name, size or key.
    notify: {
      checkTitle: "Safety number ready",
      checkBody: "Read it to the sender.",
      offerTitle: "Ready when you are",
      sentBody: "Something is waiting for you.",
      saveTitle: "Choose where to save",
      saveBody: "The download starts once you have.",
      unsavedBody: (files: number): string =>
        `Open the tab to download the ${files > 1 ? "files" : "file"}.`,
      doneBody: (secrets: number): string =>
        secrets > 1
          ? "Open the tab to see them."
          : secrets === 1
            ? "Open the tab to see it."
            : "We checked it: this is exactly what was sent.",
      stoppedBody: "Open the tab to see why.",
    },
    whatHappened: "What happened",
    encryptionLabel: "Encryption",
    encryption: "AES-256-GCM, end to end. The key is in your link and never leaves this browser.",
    encryptionEmailed: "AES-256-GCM. Fidant emailed this link, so our server had its key once.",
    sha256Checked: "SHA-256, checked",
    /** In place of the same `problems` on a request, whose link is this page's own. */
    requestProblems: {
      lostReceiving: {
        title: senderLost,
        body: `Try again. The download can continue where it stopped. ${goBackFirst}`,
        offline: `${connectFirst} The download can continue where it stopped.`,
      },
    },
    // Keyed by what went wrong; the page stores the key, so a language switch re-renders it.
    problems: {
      badLink: {
        title: "This link doesn't work",
        body: "Part of it may be missing or wrong. Copy the whole link again, or ask the sender to send it again.",
      },
      unknown: {
        title: "This link isn't active",
        body: `Either it has ended, or the sender isn't connected right now. ${goBack}`,
      },
      unbound: {
        title: "This link no longer works",
        body: "Ask the sender to send it again.",
      },
      used: {
        title: "This link has already been used",
        body: "Each link works once. If you still need what was sent, ask the sender for a new link.",
      },
      busy: {
        title: "This link is busy",
        body: "Each link can be open in one place at a time, and allows only a few connection attempts in a short time. Close any other tab with this link, wait half a minute and reload this page.",
      },
      offline: {
        title: senderGone,
        body: goBack,
        offline: connectFirst,
      },
      offlineReceiving: {
        title: senderGone,
        body: `The download may be incomplete. ${goBack}`,
        offline: `${connectFirst} ${continues}`,
      },
      lost: {
        title: senderLost,
        body: `Nothing was saved. ${goBackFirst}`,
        offline: `Nothing was saved. ${connectFirst}`,
      },
      differed: {
        title: "The numbers didn't match",
        body: "So nothing was received. Someone may have been in between. Try again for a new number.",
      },
      unconfirmed: unconfirmed(),
      /** On a download that an earlier try started. */
      unconfirmedReceiving: unconfirmed(" The download continues where it stopped if it can."),
      noNumber: {
        title: "Safety number missing",
        body: "This link had one before, so nothing was received. Someone may be in between. Try again or ask for a new link.",
      },
      lostReceiving: {
        title: senderLost,
        body: `Try again. ${continues} ${goBackFirst}`,
        offline: `${connectFirst} ${continues}`,
      },
      senderBusy: {
        title: "This link is busy",
        body: "The sender may not have noticed that the connection dropped, or the link is open in another tab. Close any other tab with this link, wait a moment and try again. The download continues where it stopped if it can.",
      },
      checksum: {
        title: "What was sent didn't arrive intact",
        body: "It was changed or damaged on the way, so it was not saved. Try again, and tell the sender if it keeps happening.",
        detail: "The SHA-256 checksum of what arrived did not match the sender's.",
      },
      invalid: {
        title: "Something went wrong with the transfer",
        body: "The sender sent data we couldn't read, so nothing was saved.",
        detail: "A frame from the sender failed to decrypt or broke the transfer format.",
      },
      save: {
        title: "Couldn't save to your disk",
        body: "Check that there's enough space on your disk.",
      },
      stopped: {
        title: "You stopped the download",
        body: "Nothing was saved. The sender may not see that, so let them know.",
      },
      connect: {
        title: "Couldn't connect to the sender's device",
        body: `Your two devices couldn't reach each other. ${goBackFirst}`,
        offline: connectFirst,
      },
      browser: {
        title: "This browser can't connect to the sender",
        body: "It may have WebRTC turned off, or be too old. Try another browser.",
      },
      noRelay: {
        title: "Couldn't connect directly to the sender",
        body: "Your networks probably couldn't connect directly, and our relay wasn't used: the sender hasn't allowed it, or it isn't available right now. Try again, or try another network, for example your phone's mobile data.",
        offline: connectFirst,
      },
      server: {
        title: "Couldn't reach the server",
        body: "The problem may be our server or your internet connection. Wait a moment and try again.",
        offline: connectFirst,
      },
      outdated: {
        title: "This page is out of date",
        body: "Reload the page to receive what was sent.",
      },
      /** On a request, whose links and keys live only in this page, in place of outdated. */
      requestOutdated: {
        title: "This page is out of date",
        body: "Reloading ends this request and any others on this page, and what they received disappears from it. First save anything you want to keep. Then reload the page, make a new request link and send that one instead: the old link stops working.",
      },
      senderOutdated: {
        title: "The sender's Fidant is out of date",
        body: "Nothing is wrong with what they're sending. Ask the sender to reload their Fidant page, or upgrade the CLI (brew upgrade fidant-labs/tap/fidant, or git pull in a checkout), and send you a new link.",
      },
      taken: {
        title: "Another sender connected to this request",
        body: "It wasn't the sender you took a file or text from, or whose safety number you answered, so the page turned it away. If the sender is a job that ran again, wait for a new sender. Otherwise, reload this page to make a new request; the old request link then stops working.",
      },
      /** On a one-person request, whose own page made the link, in place of offlineReceiving; before the file arrives the page waits again by itself. */
      senderLeft: {
        title: senderGone,
        body: "What they sent may not have been saved. Press Wait for a new sender, then ask them to go back to Fidant, or to send it again with the same request link.",
      },
      /** On a one-person request, whose own page made the link, in place of senderOutdated. */
      requestSenderOutdated: {
        title: "The sender's Fidant is out of date",
        body: "Ask them to reload their Fidant page, or upgrade the CLI (brew upgrade fidant-labs/tap/fidant, or git pull in a checkout). Then press Wait for a new sender, and they can send it again with the same request link.",
      },
      oldServer: {
        title: "The server can't hold requests yet",
        body: "The server that connects you to the sender can't wait for one yet. Reload this page later to try again; that makes a new request link, and this one stops working.",
      },
      mismatch: {
        title: "The sender's reply doesn't match this request",
        body: "This request asks for something else, so the page turned the reply away and nothing was kept. Try again to wait for the sender.",
      },
      badSender: {
        title: "The sender's connection didn't work",
        body: "The sender didn't send a key this page could use, so the page turned it away and nothing was received. Try again to wait for the sender, and tell them if it keeps happening.",
      },
    },
  },
  /** The Request a file page, which makes a request link and waits on it for a sender (decision 0063). */
  request: {
    title: "Request a file",
    lede: "Make a link that asks someone for files or texts. What they send comes straight from their device to this tab, encrypted the whole way and never stored along the way. A script can submit with fidant submit.",
    /** Step 3's heading: the cards of the links made in step 2 (decision 0112). */
    linksHeading: "Your request links",
    /** A card's link, by the link's name. */
    linkFor: (name: string) => `Request link for ${name}`,
    copy: "Copy link",
    copyNote: {
      copied: "Copied",
      failed: "Couldn't copy. Select the link above and copy it yourself.",
    },
    making: "Making the link…",
    keepOpen: `Keep this tab open until it has arrived. ${requestEnds}`,
    fingerprint: {
      label: "Key fingerprint (optional)",
      help: "If the sender gives you its key fingerprint, paste it here to check that the sender this page connects to is that one. Paste it before the sender replies: without it, the page takes a reply with up to 32 MiB of files at once.",
      results: {
        "no-sender": "No sender yet. The fingerprint is checked once a sender connects.",
        incomplete:
          "That's only part of the fingerprint. The page takes nothing until all of it is here.",
        match: "It matches: this page is connected to the sender this fingerprint belongs to.",
        "no-match":
          "It doesn't match the sender this page is connected to. The page takes nothing until you correct or clear it.",
      },
    },
    /** A Safety-number link's check of its sender (decision 0120); the dialog's other texts are send.check's. */
    number: {
      ask: (name: string) =>
        `Ask ${name} to read the safety number their page or fidant submit shows. Does it match?`,
      unanswered: "Compare the safety number with the sender before you take what they send.",
      matched: "You said the safety number matches.",
      differed: "What they send stays held. Decline it, or wait for a new sender.",
    },
    used: "This request link has been used. To ask for something more, make a new link.",
    askAgain: "Request another file",
    /** The bottom bar with two or more links. No-break spaces keep the two numbers on one line. */
    bar: {
      count: (done: number, total: number) => `${done}\u00a0of\u00a0${total} links done`,
      done: "All links done",
      held: "The reply is held",
      show: "Show",
      showFor: (name: string) => `Show ${name}`,
    },
    /** A one-person card's hidden status line, for screen readers, by the sender's typed name. */
    reply: {
      offer: (name: string) => `A reply from ${name} is waiting.`,
      receiving: (name: string) => `Receiving the reply from ${name}…`,
      done: (name: string) => `The reply from ${name} has arrived.`,
    },
    /** A group request's collecting (decision 0108). */
    group: {
      keepOpen: `Keep this tab open while you collect. ${requestEnds} The submissions are kept only in this tab.`,
      heading: "Submissions",
      count: (n: number, max: number) =>
        `${n} of up to ${plural(max, "submission", "submissions")}`,
      latest: (name: string) => `New submission from ${name}.`,
      stop: "Stop collecting",
      confirm: "Stop collecting? The link stops working, and that can't be undone.",
      stopYes: "Stop collecting",
      keep: "Keep collecting",
      stopped:
        "You stopped collecting, so this link no longer works. The submissions stay on this page until you remove this link, close the tab or make a new request.",
      full: (max: number) =>
        `This request has ${plural(max, "submission", "submissions")}, the most it takes, so this link no longer works. The submissions stay on this page until you remove this link, close the tab or make a new request.`,
      /** The tab's group links hold as much as they may in this tab's memory, this much (decision 0122). */
      fullTab: (size: string) =>
        `The group links on this page hold as many files as fit in the ${size} they share in this tab's memory, so this link no longer works. The submissions stay on this page until you remove this link, close the tab or make a new request.`,
      /** After one of the three above, while the card answers late senders (decision 0227). */
      tells:
        "Until then, this page also tells late senders that the link has closed, when it can reach them.",
      /** Nothing parked: the tab's group links have no room for another sender yet (decision 0122 point 4). */
      noRoom:
        "The group links on this page have no room in this tab's memory for another sender right now. This link takes the next one by itself once room frees: when a submission in progress ends, a link stops or you remove a link.",
      again: "Make a new request",
    },
    /** Step 1: the form the request asks for (decision 0107). */
    form: {
      /** Under `send.fromLabel`, the requester's own name (decision 0145). */
      fromHint: "Shown to whoever opens your request link, marked as not verified.",
      fromTooLong:
        "Your name and the form are too long together. Shorten your name, a label or an option.",
      heading: "What to ask for",
      /** Under the heading when the page opened from a template link, /request#t=… (decision 0119). */
      fromTemplate:
        "This form comes from a template link. Check the fields here, and who submits in step 2, before you create a link.",
      badTemplate: "This template link can't be read, so the form starts empty.",
      /** Copies the fields, step 2's pick and a group's limit as a template link, to keep or share (0119, 0123, 0225). */
      copyTemplate: "Copy template link",
      /** Before the link to the format, /request-template.txt, which ends the sentence. */
      templateFormat: "Building this form for someone else? The template link format is at",
      templateNote: {
        copied: "Copied",
        failed: "Couldn't copy. Select the template link below and copy it yourself.",
      },
      /** Step 2's heading: who submits and the name of each link, which Add link makes (decision 0112). */
      createHeading: "Create the links",
      addLink: "Add link",
      /** The request's name, which stays on this page (FID-775). */
      name: "Name",
      nameHint: "Only you see it, on this page.",
      /** The name's placeholder, used when the field is left empty: the nth request of this kind in the tab. */
      defaultName: (group: boolean, n: number) => `${group ? "Group" : "Person"} ${n}`,
      /** The accessible names of the two add buttons, whose visible text is the kind. */
      add: { file: "Add a file field", text: "Add a text field", choice: "Add a choice field" },
      kinds: { file: "File", text: "Text", choice: "Choice" },
      label: "Label",
      /** The label input's placeholder: an example of a label. */
      placeholder: {
        file: "For example Signed contract",
        text: "For example API key",
        choice: "For example T-shirt size",
      },
      labelError: {
        missing: "Give the field a label.",
        unsafe:
          "The label contains characters that can't be sent, or three or more spaces in a row. Remove them.",
      },
      /** The accessible names of a field's icon buttons, with the field's place. */
      remove: (n: number) => `Remove, field ${n}`,
      moveUp: (n: number) => `Move up, field ${n}`,
      moveDown: (n: number) => `Move down, field ${n}`,
      /** A choice field (decision 0115): its checkbox, its options' inputs and their buttons, with the option's place. */
      several: "Let them pick several",
      options: "Options",
      option: (n: number) => `Option ${n}`,
      addOption: "Add option",
      removeOption: (n: number) => `Remove option ${n}`,
      moveOptionUp: (n: number) => `Move option ${n} up`,
      moveOptionDown: (n: number) => `Move option ${n} down`,
      optionError: {
        unsafe:
          "The option contains characters that can't be sent, or three or more spaces in a row. Remove them.",
        same: "Another option in this field says the same.",
      },
      optionsFull: "A choice field offers up to 50 options.",
      full: "A request asks for up to 10 fields.",
      needField: "Add a field to create the link.",
      needLabel: "Give the field a label to create the link.",
      noOptions: "Add an option to each choice field to create the link.",
      needOption: "Fill in or remove the empty options to create the link.",
      badOption: "An option contains characters that can't be sent. Change it to create the link.",
      sameOption: "Two options in a field are the same. Change one to create the link.",
      tooBig: "The form is too long to send. Shorten or remove some options to create the link.",
      /** Who submits (decision 0108). */
      who: "Who submits",
      whoOne: "One person",
      whoGroup: "A group",
      /** Under the Verification toggle while Safety number is chosen (decision 0120). */
      numberHint:
        "With a safety number, you compare 6 digits with the sender by phone or in person before you take what they send, so you know who it came from.",
      groupNote:
        "Anyone with the link can submit, as often as they like, and the names they give aren't checked. A group request has no key fingerprint to check. It takes up to 32 MiB of files from each submission and keeps them only in this tab: nothing reaches your disk until you press Download, and removing the link frees them.",
      /** A group link's limit, read with the unit after its box: "Stop after 8 submissions" (decision 0138). */
      max: "Stop after",
      maxUnit: "submissions",
      maxHint:
        "The link closes by itself at this number. It counts submissions, not people: someone who submits twice uses two, so leave room for a few extra.",
      maxError: (max: number) => `Enter a whole number from 1 to ${max}.`,
      /** Add link is off while this many links wait (decision 0112). */
      linksFull: (max: number) =>
        `You can have up to ${max} links waiting at a time. Our server holds at most ${max} waiting links from one network address, and everyone on that address shares them, such as your other tabs or other people on your network.`,
      /** Add link is off for a group while the tab's group links hold nearly this much (decision 0122 point 6). */
      tabFull: (size: string) =>
        `The group links on this page share ${size} of this tab's memory, and their files fill it. Remove a link whose files you have saved to add a group link. You can still add a link for one person.`,
    },
  },
  /** The page a request link opens, /s/<link ID> (decisions 0105 and 0137). */
  submit: {
    title: "Submit to a request",
    lede: "Someone asked you for this with a request link. What you submit goes encrypted from this browser straight to their open page, and is never stored along the way.",
    script: "From a script or a CI job, use",
    fromHint: "Shown to the person who asked.",
    /** Over the form, with `receive.notVerified` after it, when the requester gave a name. */
    from: (name: string) => `Request from ${name}`,
    /** The status line of step 1 when the requester's form arrives. Nothing moves, so it is only said. */
    formReady: "The form is ready.",
    outdated: "This request needs a newer version of this page. Reload the page to fill it in.",
    tooBig: "Together these are too big to send. Fidant sends up to 4 PiB.",
    /** Under a choice field's legend when it takes several picks (decision 0115). */
    pickSeveral: "Pick one or more.",
    formChanged:
      "The request changed while this page showed it, so nothing was sent. Reload the page to see the new request.",
    /** The same when an earlier try may have arrived. */
    formChangedUnconfirmed:
      "The request changed while this page showed it. Reload the page to see the new request.",
    /** A group request's page (decision 0108). */
    groupNote:
      "This request is open to anyone with the link. The person who asked sees your name marked as not verified. It takes up to 32 MiB of files, or less if the person who asked set a lower limit. Several people can submit at once. If many do, yours goes through when one of them is done.",
    submit: "Submit",
    statusHeading: "Your submission",
    /** The page's bar says what to keep open meanwhile (`send.keepOpen`). */
    statusLede: "It goes as soon as their page is connected.",
    locked: "Remove it below to change what you submit.",
    remove: "Remove submission",
    /** Under the waiting line: this page can't know why nobody answers (decision 0227). */
    waitingHint:
      "Their page has to be open. This page can't tell if it is closed, busy or gone for good. Keep this page open, or ask the person who sent the link.",
    lostServer:
      "Lost the connection to the server. Trying to reconnect… A submission already on its way can finish. Keep this page open.",
    fingerprint: "Your key fingerprint:",
    fingerprintHint: "If they want to check that it's you, give them this.",
    number: "Safety number:",
    numberHint: "They should see the same number on their screen.",
    progress: "Progress of your submission",
    steps: { opened: "Connected", receiving: "Sending" },
    status: {
      waiting: "Waiting for the requester's page…",
      connecting: "Connecting to the requester's page…",
      offered: "Connected. Waiting for the requester's page to take it…",
      receiving: "Sending to the requester's page",
      delivered: "Delivered to the requester's page",
      declined: "The person who asked declined it.",
      interrupted:
        "The transfer was interrupted. It is tried again when the requester's page reconnects.",
      /** Beside any of these, from when a try was lost after all of it went out until the next one starts (decision 0223). */
      unconfirmed:
        "It may have arrived, so ask the person who asked for it before you send it again.",
      /** The same from then on, until one is confirmed. */
      earlier:
        "An earlier try may have arrived, so ask the person who asked for it before you send it again.",
      failed: "It didn't arrive intact.",
      unsendable: "The secret wasn't sent, because its length would have shown on this connection.",
      requesterOutdated:
        "The requester's page runs an older version of Fidant, so nothing was sent. Ask them to reload it and send you a new request link.",
      /** The requester's side stopped the submission after accepting it, which doesn't say why (decisions 0125 and 0222). */
      tooSlow:
        "The requester's side stopped this before all of it had arrived, most likely because it took too long.",
      /** The same for a submission that holds a file, which can also be too large. */
      tooSlowOrBig:
        "The requester's side stopped this before all of it had arrived: it took too long, or the files are larger than they take.",
      /** After either, unless an earlier try may have arrived. */
      nothingDelivered: "Nothing was delivered.",
      /** The requester's page proved that its group link takes no more (decision 0227). */
      closed: "This link has closed. The person who asked takes no more submissions on it.",
      /** After `closed`, once something was submitted. */
      closedUnconfirmed: "Yours wasn't confirmed as received.",
      /** Last, after either. */
      closedNext: "Ask them for a new link if you still need to submit.",
      /** What happens after one of those five ends, unless the link is used up. */
      next: {
        declined: "If they wait for a submission on this link again, it is offered again.",
        failed: "It is tried again when the requester's page reconnects.",
        unsendable: "It is tried again when the requester's page reconnects.",
        tooSlow: "Remove it, then try again.",
        tooSlowOrBig:
          "If the files may be too large, ask how much they take. Otherwise, remove it and try again.",
      },
      /** The requester's side connected CHECK_ATTEMPTS times (decision 0127 point 7). */
      usedUp: (times: number) =>
        `The connection to the requester's page ended ${times} times, so this page won't connect again. Reload it, then submit again.`,
      /** The same when an earlier try may have arrived. */
      usedUpUnconfirmed: (times: number) =>
        `The connection to the requester's page ended ${times} times, so this page won't connect again. If your submission didn't arrive, reload the page, then submit again.`,
      ask: "Couldn't connect directly to the requester's page, so nothing has been delivered yet. Allow our relay?",
      /** The same when an earlier try may have arrived. */
      askAgain: "Couldn't connect directly to the requester's page. Allow our relay?",
      noRelay:
        "Couldn't connect directly to the requester's page, and our relay isn't available right now. It is tried again when their page reconnects.",
      noConnect:
        "Couldn't connect to the requester's page. It is tried again when their page reconnects.",
    },
    allowRelay: "Allow our relay",
    askTitle: "The request is waiting for you",
    bar: { sending: "Submitting", done: "Submitted" },
    broken: {
      title: "This link is broken",
      body: "Part of it may be missing or wrong. Copy the whole link again, or ask for a new request link.",
    },
  },
  secret: {
    label: "Your secret",
    /** Each of several secrets in a send, on both pages. */
    numbered: (n: number) => `Secret ${n}`,
    hint: (max: number) => `Up to ${max.toLocaleString("en-US")} characters.`,
    count: (length: number, max: number) =>
      `${length.toLocaleString("en-US")} of ${max.toLocaleString("en-US")} characters.`,
    tooLong: "Shorten the secret to share it.",
    // Only the problems after an offer whose file wording would be wrong; the rest come from receive.problems.
    problems: {
      offlineReceiving: {
        title: senderGone,
        body: `The secret wasn't shown. ${goBack}`,
        offline: `The secret wasn't shown. ${connectFirst}`,
      },
      lost: {
        title: senderLost,
        body: `The secret wasn't shown. ${goBackFirst}`,
        offline: `The secret wasn't shown. ${connectFirst}`,
      },
      lostReceiving: {
        title: senderLost,
        body: `The secret wasn't shown. Try again to make sure you get it. ${goBackFirst}`,
        offline: `The secret wasn't shown. ${connectFirst}`,
      },
      checksum: {
        title: "The secret didn't arrive intact",
        body: "It was changed or damaged on the way, so it was not shown. Try again, and tell the sender if it keeps happening.",
        detail: "The SHA-256 checksum of the received secret did not match the sender's.",
      },
      invalid: {
        title: "Something went wrong with the transfer",
        body: "The sender's browser sent data we couldn't read, so nothing was shown.",
        detail: "A frame from the sender failed to decrypt or broke the transfer format.",
      },
      save: {
        title: "The secret couldn't be shown",
        body: "This browser couldn't read the secret it received. Ask the sender to send it again.",
      },
    },
    first: "Write or paste the secret first.",
    unsendable: (name: string, channel?: string) =>
      `The secret wasn't sent through ${linkOf(name, channel)} this time, because its length would have shown on this connection. The link still works.`,
    receivingTitle: "Opening the secret…",
    doneTitle: (secrets: number): string =>
      secrets > 1 ? "Here are the secrets" : "Here's the secret",
    textLabel: "The secret",
    notSaved: (secrets: number): string =>
      secrets > 1
        ? "The secrets aren't saved anywhere. Copy them before you close this tab."
        : "The secret isn't saved anywhere. Copy it before you close this tab.",
    copy: "Copy secret",
    copyNote: {
      copied: "Copied",
      failed: "Couldn't copy. Select the secret in the box above and copy it yourself.",
    },
  },
  /** A link card's activity log (decision 0177). */
  activity: {
    button: (n: number) => `Activity (${n})`,
    buttonFor: (n: number, name: string) => `Activity (${n}) for ${name}`,
    title: (name: string) => `Activity for ${name}`,
    note: "Kept only in this tab.",
    sender: (n: number, event: string) => `Sender ${n}: ${event}`,
    events: {
      created: "Link created",
      opened: "Link opened",
      failed: "Couldn't connect",
      asked: "Couldn't connect directly",
      allowed: "Relay allowed",
      connected: "Connected",
      direct: "Connected directly",
      relay: "Connected through our relay",
      confirmed: "Safety number confirmed",
      differed: "Safety number didn't match",
      expired: "Safety number not confirmed in time",
      sending: "Sending started",
      interrupted: "Sending interrupted",
      damaged: "Didn't arrive intact",
      unsent: "Secret not sent",
      declined: "Declined",
      ended: "Connection ended",
      outdated: "Opened in another version",
      closed: "Link no longer works",
      delivered: "Delivered",
      receiving: "Receiving started",
      broken: "Receiving interrupted",
      received: "Received",
      refused: "You declined",
    },
  },
  traces,
};

export type TransferText = typeof transfer;
