// English text. sv.ts must have the same keys; messages.test.ts checks it.
// Plain strings, or functions for text with numbers or names in it.

import type { ConnectionPath, ErrorCode, LogFields, LoggedRefusal } from "@fidant/protocol";
import type { Line } from "../how/traces.ts";
import type { Role, Stated, What, Where, Who } from "../lib/trace-log.ts";

/** A place on the /how/traces explorer and the traces it keeps. */
export type Place = { name: string; kept: string; never: string; lines: readonly Line[] };

// Every field a server log line can carry (plus `event`, which names the log line), with what it is
// and why we keep it. Keyed by LogFields, so a new field fails the typecheck until it is described
// here and in sv.ts. Event names are typed by LogEvent in @fidant/protocol.
const logFields: Record<"event" | keyof LogFields, readonly [string, string]> = {
  event: [
    "what happened, like a link being opened or a connection being refused",
    "So we can see how the service behaves and find what went wrong.",
  ],
  link: [
    "the first 6 characters of a link ID",
    "So we can follow one link through the log when something goes wrong, without being able to find the link itself.",
  ],
  links: [
    "how many links a sender has",
    "To see how the service is used and to spot a sender with an unusual number of links.",
  ],
  bytes: ["message sizes", "To spot oversized or broken messages and to size the server."],
  reason: [
    "why a link or connection was refused",
    "To see why connections fail, so we can fix the cause.",
  ],
  code: [
    "what was wrong with a message the server rejected",
    "To find bugs in the browser app or the server.",
  ],
  path: [
    "whether each connection was direct, went through our relay or failed",
    "To know how often connections need our relay, which tells us how big it must be.",
  ],
  port: [
    "where on its machine the server can be reached (its port number)",
    "To confirm the server started where it should.",
  ],
};

/** What the page shares. */
export type Kind = "file" | "secret";

/** The words for what the page shares. Swedish needs `encrypted` to agree with it. */
export type Nouns = Record<Kind, { the: string; it: string; encrypted: string }>;

/** What the trace log's text needs besides a line: whose page it is, and how to write a size. */
export type TraceContext = { role: Role; size: (bytes: number) => string };

/**
 * The trace log's text (lib/trace-log.ts). Keyed by its kinds, so a new kind fails the typecheck
 * until it is worded here and in sv.ts. Lines get only the fields the model carries: 6-character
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

const items: Nouns = {
  file: {
    the: "the file",
    it: "it",
    encrypted: "encrypted",
  },
  secret: {
    the: "the secret",
    it: "it",
    encrypted: "encrypted",
  },
};

/** A link ID as the log shows it: its 6-character prefix and an ellipsis. */
const id = (link: string) => `${link}…`;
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
      `Passed on ${plural(count, "encrypted setup message", "encrypted setup messages")} (${size(bytes)}) for link ID ${id(link)}, which it can't read.`,
    serverToken: ({ link }) =>
      `A random token for this page's place in the transfer on link ID ${id(link)}, which it doesn't log.`,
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
        ? "A line that this page's connection closed, with how many links it held, if it held any, and without their IDs."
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
    addressBar: () =>
      "The link, with the part that unlocks it, in the address bar and the browser's history.",
    received: ({ secret }) =>
      secret ? "The secret, in this page's memory." : "The file, where you saved it.",
    newTransfer: () => "A new transfer starts here.",
    delivered: ({ secret }) =>
      secret
        ? "The secret, checked against what this page sent."
        : "The file, checked against what this page sent.",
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
    busy: "the sender was busy with another recipient",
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

export const en = {
  product: "Fidant",
  // Browser tab titles, one per page (WCAG 2.4.2).
  tabTitles: {
    landing: "Fidant: private file transfer",
    send: "Send a file – Fidant",
    secret: "Share a secret – Fidant",
    receive: "Receive – Fidant",
    privacy: "Privacy – Fidant",
    how: "How it works – Fidant",
    about: "About – Fidant",
    terms: "Terms of use – Fidant",
    security: "Security – Fidant",
    notFound: "Page not found – Fidant",
    insecure: "Secure connection needed – Fidant",
  },
  notFound: {
    title: "Page not found",
    body: "There's no page at this address. It may have moved, or the link may be mistyped.",
    home: "Go to the front page",
  },
  noscript:
    "The encryption runs in your browser, so Fidant needs JavaScript. Turn it on to send or receive a file.",
  openTransfer: {
    send: "A file transfer is still open in this tab.",
    secret: "A secret is still being shared from this tab.",
    receive: "A transfer to you is still open in this tab.",
    back: "Go back to it",
  },
  menu: {
    language: "Language",
    theme: "Theme",
    themes: { system: "System", light: "Light", dark: "Dark" },
    label: "Main",
    send: "Send",
    secret: "Share a secret",
    how: "How it works",
    privacy: "Privacy",
  },
  landing: {
    title: "Send a file only the recipient can open.",
    lede: "Fidant encrypts the file in your browser before it goes to the person you choose. It is never stored, and only someone with the link can open it.",
    cta: "Send a file",
    how: "Read how it works",
    noAccount: "No account. Nothing stored.",
    linkHeading: "The whole trick is in the link",
    linkId:
      "Link ID. Our server uses it to connect the two browsers. The CDN that delivers our pages sees it too.",
    linkKey: "Key. Browsers never send what comes after # to any server when they open the link.",
    stepsHeading: "What happens",
    steps: [
      ["Choose a file", "It stays on your computer. Nothing is uploaded."],
      ["Add who it's for", "Each person gets their own link, which works once."],
      [
        "Share the link",
        "When they open it, the file goes from your browser to theirs, encrypted the whole way.",
      ],
    ] as ReadonlyArray<readonly [string, string]>,
    serverHeading: "What our server and the CDN know",
    neverHeading: "Our server never gets",
    seesHeading: "Our server and the CDN see",
    relayNote:
      "If the two browsers can't connect directly, the sender can allow our relay. If the relay is available, the file then passes through it instead, still encrypted. The relay then sees roughly how big the file is, and can't unlock it. Either way, each browser asks the relay for its public address, so the relay sees both IP addresses and can usually tell that they belong together.",
    caveat: "The catch: since nothing is stored, keep your tab open until the file has arrived.",
    tryHeading: "Try it on yourself",
    tryBody:
      "Send a file to yourself, open the link on your phone and watch it arrive. It takes about a minute.",
    tryCta: "Send a file to yourself",
    trySecret: "Or share a secret",
  },
  how: {
    title: "How it works",
    lede: "What happens to your file, step by step. In short: it is locked on your computer, and only someone with the link can unlock it.",
    sections: {
      stays: {
        heading: "Your file stays on your computer",
        body: [
          "You choose a file in your browser. It is not uploaded anywhere.",
          "Your browser locks it before it leaves your computer.",
          "If you work in a terminal, the fidant command can send a file straight from there, or hand it to your browser on the same computer. Neither uploads it.",
        ],
      },
      link: {
        heading: "You get a link with the key inside",
        body: [
          "You get one link for each person. Each link works once. You send it yourself, for example by email or chat.",
          "The key that unlocks the file is the part after the # sign. Browsers never send that part to us, so we never see the key, unless you paste the link after one of our Slack commands or into a mail to limit@relay.fidant.se.",
          "Anyone with the link can open the file. Send each link only to the person it is for.",
        ],
      },
      open: {
        heading: "They open the link while your page is open",
        body: [
          "Nothing is stored, so your page must stay open until they have the file.",
          "Our server helps the two browsers find each other, like an operator connecting a phone call. It passes on a few small messages. Those that set up the connection are locked, so it can't read them.",
          "They see the file's name and size and choose whether to download it.",
        ],
      },
      direct: {
        heading: "The file goes straight to them, locked",
        body: [
          "When the networks allow it, the file goes straight from your computer to theirs. It stays locked the whole way.",
          "Their browser unlocks it and checks that it is exactly the file you sent.",
          "Like on a video call, each device can see the other's internet address.",
        ],
      },
      relay: {
        heading: "Sometimes it goes through our relay",
        body: [
          "Some networks can't connect directly to each other. This is common on mobile data and office networks.",
          "Then the sender can allow our relay in Stockholm. If the relay is available, the file goes through it instead, still locked.",
          "The relay can't open the file and doesn't keep it.",
          "It sees the internet address of each device and roughly how big the file is.",
        ],
      },
      never: {
        heading: "What is left behind",
        body: [
          "We never see your file, its name or the key that unlocks it, unless you type them after one of our Slack commands or put them in a mail to limit@relay.fidant.se. Our relay never sees the key at all.",
          "What our server and relay do see, they keep in memory or in short logs, apart from monthly traffic totals. The CDN that delivers our pages and the load balancer in front of our server have their request logs off, and the CDN's firewall has AWS's security analytics off, which AWS turns on by default and which keeps full request logs. Requests to our pages in the minutes of our move to the CDN, on 1 December 2026, may still be in security analytics' logs until AWS deletes them after 30 days. AWS keeps counts of the CDN's and the load balancer's requests. The CDN's own reports keep summaries of page loads for 60 days, such as the most requested page addresses, with no IP addresses. The CDN's plan has also counted each hour how many requests look automated and how many don't. AWS doesn't say how long it keeps those counts, and we don't know yet whether it still counts with security analytics off. What we can see of them holds no IP address, page address or browser details. The two browsers keep a few traces too, and the recipient keeps the file.",
        ],
      },
      encryption: {
        heading: "It is locked twice",
        body: [
          "Your browser locks the file with a key that comes from the link. Without the link, nobody can unlock it.",
          "The connection between the two browsers is locked as well, so the file is locked twice on its way.",
        ],
      },
      transfer: {
        heading: "It goes in small numbered pieces",
        body: [
          "Your browser sends the file in pieces of the same size, each locked and numbered.",
          "No piece is sent until the recipient has said yes to the file.",
        ],
      },
      verification: {
        heading: "The recipient's browser checks it",
        body: [
          "When the last piece has arrived, the recipient's browser checks that the file is exactly the one you sent.",
          "If anything is missing or changed, the recipient's browser throws the file away. You see that it arrived only when the check has passed.",
        ],
      },
      masking: {
        heading: "Its size is blurred",
        body: [
          "Anyone watching the traffic can see roughly how much is sent, but not the exact size of your file.",
          "A shared secret always looks the same size, however long it is.",
        ],
      },
      protection: {
        heading: "What protects you, and what doesn't",
        body: [
          "Each risk, and what in Fidant stands against it.",
          "And the risks Fidant can't protect you from, such as someone else getting hold of the link.",
        ],
      },
      tech: {
        heading: "The words, explained",
        body: [
          "Fidant is built on WebRTC, the technology browsers use for video calls. This page explains it and the other technical words on these pages, such as STUN and TURN.",
        ],
      },
    },
    more: "Want the details? The privacy page says what our server and the CDN see, and what is logged and kept.",
    moreLink: "Read the privacy page",
    readMore: "Read more",
    steps: "Steps",
    overview: "Overview",
    next: "Next",
    copyLink: "Copy link to this part",
    copied: "Link copied",
    copyFailed: "Couldn't copy the link. Copy it from the address bar instead.",
    /** Short names for the steps in the side menu. */
    nav: {
      stays: "File",
      encryption: "Encryption",
      link: "Link",
      open: "Connecting",
      direct: "Direct",
      relay: "Relay",
      transfer: "Transfer",
      verification: "Verification",
      masking: "Masking",
      never: "Traces",
      protection: "Protection",
      tech: "Words",
    },
  },
  insecure: {
    title: "This page needs a secure connection",
    body: "Files are encrypted in your browser, which only works over a secure connection. Open this page with an address that starts with https://.",
  },
  common: {
    close: "Close",
    size: "Size",
    type: "Type",
    typeMissing: "Not given",
    you: "You",
    sender: "Sender",
    localhost:
      "This page is open on localhost, so the links won't work on other computers. Open the network address the server printed instead.",
  },
  connection: {
    more: "More about how it works",
    direct: {
      label: "Direct connection",
      explain:
        "The file goes straight between the two devices. Each side can see the other's internet address, like on a video call.",
    },
    relay: {
      label: "Through our relay",
      /** Under the relay in the receive page's drawing. Every relay is in Stockholm for now. */
      place: "Relay in Stockholm",
      explain:
        "The two networks couldn't connect directly, which is common on mobile data and office Wi-Fi. So the file goes through our relay in Stockholm. It stays locked the whole way: the relay can't open it and doesn't keep it. The relay sees both devices' internet addresses and roughly how big the file is.",
    },
  },
  format: {
    bytes: (n: number) => (n === 1 ? "1 byte" : `${n.toLocaleString("en-US")} bytes`),
    progress: (percent: string, done: string, total: string) => `${percent} · ${done} of ${total}`,
    timeLeft: (duration: string) => `About ${duration} left`,
  },
  send: {
    mode: {
      label: "What to send",
      file: "File",
      secret: "Secret",
      locked:
        "You can only send one thing at a time. To change what you send, remove everyone, or once every link has delivered, choose Send a new file or secret.",
    },
    continue: "Continue",
    title: "Send a file",
    lede: "Choose a file, then add each person you want to send it to. Your file is sent from this browser to them. It's encrypted the whole way and never uploaded or stored.",
    step: (n: number) => `Step ${n} of 3`,
    peopleHeading: "Add recipients",
    peopleLede:
      "Add each person you want to send to. Each one gets their own link, which works once.",
    linksHeading: "Share the links",
    linksLede:
      "Send each person their own link, for example in a chat or an email. Keep this page open until everyone has received it.",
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
    keepOpen: "Keep the tab open",
    // The bar shows these as two lines without full stops; a sentence built from them adds its own.
    allDone: "Every link has delivered the file",
    closeTab: "You can close this tab",
    notifyMe: "Notify me",
    notifyOn: "Notifications on",
    notifyBlocked: "Notifications blocked",
    summary: (done: number, total: number) => `${done} of ${total} links have delivered the file`,
    delivered: "Delivered",
    doneTitle: "All delivered",
    lostServer:
      "Lost the connection to the server. Trying to reconnect… Files already on their way can finish. Nobody new can connect until it's back, so keep this page open.",
    fromLabel: "Your name",
    optional: "(optional)",
    fromHint: "Shown to the people you send to.",
    fromHintEmail:
      "If we email a link, your name also goes in that email, marked as not verified. Our server puts it there and doesn't keep it.",
    allowRelay: "Use our relay if needed",
    allowRelayHint: (kind: Kind) =>
      `Some networks block direct connections. Tick this and ${items[kind].the} then goes through our relay in Stockholm, still encrypted. The relay sees both IP addresses${kind === "file" ? " and roughly the size" : ""}, but can't open ${items[kind].it}. Leave it unticked and this page asks you when a link can't connect directly and our relay is available. You can then allow the relay for that link. Either way the relay sees each IP address, because each browser learns its public address from the relay.`,
    ask: (name: string) =>
      `${name}'s link was opened but couldn't connect directly. It is waiting for you to allow our relay.`,
    allowRelayFor: (name: string) => `Allow our relay for ${name}`,
    askTitle: "A link is waiting for you",
    askBody: "It couldn't connect directly. Open Fidant to allow our relay.",
    fromError: {
      unsafe:
        "Your name contains characters that can't be sent, or three or more spaces in a row. Remove them and try again.",
      tooLong:
        "Your name and the file name are too long together. Shorten your name or rename the file.",
    },
    chooseFile: "Choose a file",
    orDrop: "or drop it here",
    fileError: {
      unsafe:
        "This file name contains characters that can't be sent, or three or more spaces in a row. Rename the file and try again.",
      tooLong: "This file name is too long to send. Rename the file and try again.",
      local:
        "The file from the fidant command didn't arrive. Run the command again, or choose the file here.",
      localSafari:
        "Safari can't take a file from the fidant command. Stop the command, then choose the file here, or run it again without --browser to send it from the terminal.",
    },
    fileChosen: (name: string, size: string) => `File chosen: ${name}, ${size}`,
    preparing: "Getting the file ready…",
    readFailed: "Couldn't read the file. Choose it again.",
    hashPending: "Not ready yet",
    locked: "Remove everyone to change your name or file.",
    newSend: "Send a new file or secret",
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
      "Our server will see this link's key once, to write the email. It doesn't store or log the key, but our mail service and anyone who reads the email on its way can see the key too. The link, key included, stays in the recipient's mailbox: anyone who can read that mailbox could receive the file. For this link, our server could also put itself between you and the recipient. To see if it does, choose Safety number and compare it with the recipient. Sending the link yourself avoids all of this.",
    check: {
      hint: (kind: Kind) =>
        `With a safety number, you compare 6 digits with them by phone or in person before ${items[kind].the} is sent, so you know nobody is in between.`,
      ask: (name: string) => `Ask ${name} to read the number on their screen. Does it match?`,
      matches: "It matches",
      differs: "It differs",
      matchesFor: (name: string) => `It matches for ${name}`,
      differsFor: (name: string) => `It differs for ${name}`,
      titleFor: (name: string) => `Safety number for ${name}`,
      later: "Not now",
      compare: "Compare number",
      compareFor: (name: string) => `Compare number for ${name}`,
      waiting: "You said it matches. It goes once they confirm too.",
      differed:
        "The numbers didn't match, so nothing was sent. Someone may have been in between. The link still works if you want to try again.",
      expired:
        "The safety number wasn't confirmed within 5 minutes, so nothing was sent. The link still works if you want to try again.",
      limit: (times: number) =>
        `The check failed ${times} times, so this link no longer works. Someone may be trying to get between you. Add the recipient again for a new link.`,
    },
    fileFirst: "Choose a file first.",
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
      waiting: (name: string) => `Waiting for ${name}'s link to be opened`,
      connecting: (name: string) => `Connecting through ${name}'s link…`,
      checking: (name: string) => `${name}'s link has been opened. Compare the safety number.`,
      offered: (name: string) => `${name}'s link has been opened`,
      declined: (name: string) =>
        `${name}'s link was opened and the file was declined. The link still works.`,
      receiving: (name: string) => `Sending through ${name}'s link`,
      delivered: (name: string) => `Delivered through ${name}'s link`,
      interrupted: (name: string) =>
        `The transfer through ${name}'s link was interrupted. The link can be opened again to retry.`,
      failed: (name: string) =>
        `The file didn't arrive intact through ${name}'s link. The link can be opened again to retry.`,
      senderOutdated: (name: string) =>
        `${name}'s link was opened on a newer version of Fidant. To send through a new link, reload this page and add ${name} again. Reloading clears every link on this page.`,
      recipientOutdated: (name: string) =>
        `${name}'s link was opened on an older version of Fidant. Nothing is wrong with the file. Ask them to reload that page.`,
    },
    noConnect: (name: string) =>
      `${name}'s link was opened but couldn't connect to your computer. The link still works if they try again.`,
    noRelay: (name: string) =>
      `${name}'s link was opened but couldn't connect directly, and our relay isn't available right now. The link still works if they try again.`,
    /** `to` is the masked address, like a***@example.se. */
    mail: {
      sending: (to: string) => `Sending email to ${to}…`,
      sent: (to: string) => `Email sent to ${to}`,
      failed: (to: string) =>
        `Email not sent to ${to}. To try again, remove this recipient and add them again, or add them without an email address and share the link yourself.`,
      limit: (to: string) =>
        `Email not sent to ${to}: too many emails right now. Copy the link below and share it yourself. It's a new link, because our server had seen the first link's secret.`,
      verifying: (to: string) => `Code sent to ${to}`,
      verified: (to: string) => `Verified with the code sent to ${to}`,
      lost: (to: string) =>
        `The link emailed to ${to} stopped working when the connection to our server dropped. To send it again, remove this recipient and add them again.`,
    },
    progressFor: (name: string) => `Progress for ${name}`,
    copy: "Copy link",
    copyFor: (name: string) => `Copy link for ${name}`,
    copyNote: {
      copied: "Copied",
      failed: "Couldn't copy. Select the link below and copy it yourself.",
    },
    remove: "Remove",
    removeFor: (name: string) => `Remove ${name}`,
    linkFor: (name: string) => `Link for ${name}`,
    chatLine: "Open this link now. It works once, and only while the sender's Fidant page is open.",
    /** "Post in #channel" on a page opened from a Slack command. `where` is `#general (acme)`: the channel and the workspace. */
    post: {
      to: (where: string) => `Post in ${where}`,
      toFor: (where: string, name: string) => `Post in ${where}, link for ${name}`,
      posted: (where: string) => `Posted in ${where}.`,
      failed: (where: string) => `Couldn't post in ${where}. Copy the link instead.`,
      over: "Slack takes no more posts from this command. Copy the link instead.",
    },
  },
  receive: {
    connecting: "Connecting to the sender…",
    askingRelay: "Couldn't connect directly. Waiting for the sender to allow our relay.",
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
    offerTitle: "You've been sent a file",
    /** Above each step's heading from the offer on, with the sender's typed name. */
    from: (name: string) => `From ${name}`,
    /** Beside the sender's typed name, which nobody checks. */
    notVerified: "not verified",
    memoryWarning:
      "This browser keeps the whole file in memory until you save it, which can slow down or crash the tab. Chrome or Edge on a computer saves straight to disk.",
    download: "Download",
    decline: "Decline",
    offerCaption: (from: string) =>
      `Sent from ${from ? `${from}'s` : "the sender's"} computer to yours. Encrypted, never stored on a server.`,
    receivingTitle: "Downloading…",
    progressLabel: "Download progress",
    receivingCaption: "Receiving from the sender. Keep this tab open until it's done.",
    doneTitle: "Download complete",
    verified: "We checked it: this is exactly the file that was sent.",
    autoDownload: "Your browser should be saving it now. Didn't see it?",
    onceNotice: "This link works once, and only while the sender stays connected.",
    savedWhereChosen: "It's saved where you chose.",
    saveFile: "Save file",
    doneCaption: "Sent from the sender's computer to yours. Encrypted the whole way.",
    declinedTitle: "You declined the file",
    declinedBody:
      "You can close this tab. If you change your mind, the link still works while the sender stays connected.",
    showAgain: "Show the file again",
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
      verify: "Confirm your email",
      check: "Compare the safety number",
      checkWaiting: "Waiting for the sender",
      offer: "Ready when you are",
      checked: "Checked, exactly as sent",
      stopped: "Not received",
    },
    // Fixed text only: the system keeps a notification outside the page, so never a name, size or key.
    notify: {
      checkTitle: "Safety number ready",
      checkBody: "Read it to the sender.",
      offerTitle: "Ready when you are",
      offerBody: (secret: boolean): string =>
        secret ? "A secret is waiting for you." : "A file is waiting for you.",
      doneBody: (secret: boolean): string =>
        secret
          ? "Open the tab to see it."
          : "We checked it: this is exactly the file that was sent.",
      stoppedTitle: "Not received",
      stoppedBody: "Open the tab to see why.",
    },
    whatHappened: "What happened",
    encryptionLabel: "Encryption",
    encryption: "AES-256-GCM, end to end. The key is in your link and never leaves this browser.",
    encryptionEmailed: "AES-256-GCM. Fidant emailed this link, so our server had its key once.",
    sha256Checked: "SHA-256, checked",
    // Keyed by what went wrong; the page stores the key, so a language switch re-renders it.
    problems: {
      badLink: {
        title: "This link doesn't work",
        body: "Part of it may be missing. Check that you copied all of it, or ask the sender to send it again.",
      },
      unknown: {
        title: "This link isn't active",
        body: "The file comes straight from the sender, so the link only works while they stay connected. Ask them for a new link.",
      },
      unbound: {
        title: "This link no longer works",
        body: "Ask the sender to send it again.",
      },
      used: {
        title: "This link has already been used",
        body: "Each link works once. If you still need the file, ask the sender for a new link.",
      },
      busy: {
        title: "This link is busy",
        body: "Each link can be open in one place at a time, and allows only a few connection attempts in a short time. Close any other tab with this link, wait half a minute and reload this page.",
      },
      offline: {
        title: "The sender is no longer connected",
        body: "The file comes straight from the sender, so they have to stay connected until you have it. Ask them for a new link.",
      },
      offlineReceiving: {
        title: "The sender is no longer connected",
        body: "The file comes straight from the sender, so they have to stay connected until you have it. The file may not have been saved. Ask them for a new link.",
      },
      lost: {
        title: "The connection to the sender was lost",
        body: "Nothing was saved.",
      },
      differed: {
        title: "The numbers didn't match",
        body: "So nothing was received. Someone may have been in between. Try again for a new number.",
      },
      lostReceiving: {
        title: "The connection to the sender was lost",
        body: "Try again. The download continues where it stopped if it can.",
      },
      senderBusy: {
        title: "This link is busy",
        body: "The sender may not have noticed that the connection dropped, or the link is open in another tab. Close any other tab with this link, wait a moment and try again. The download continues where it stopped if it can.",
      },
      checksum: {
        title: "The file didn't arrive intact",
        body: "It was changed or damaged on the way, so it was not saved. Try again, and tell the sender if it keeps happening.",
        detail: "The SHA-256 checksum of the received file did not match the sender's.",
      },
      invalid: {
        title: "Something went wrong with the transfer",
        body: "The sender sent data we couldn't read, so nothing was saved.",
        detail: "A frame from the sender failed to decrypt or broke the transfer format.",
      },
      save: {
        title: "The file couldn't be saved",
        body: "Check that there's enough space on your disk.",
      },
      create: {
        title: "The file couldn't be created",
        body: "Try again, or choose another place to save it.",
      },
      connect: {
        title: "Couldn't connect to the sender's computer",
        body: "Your two computers couldn't reach each other.",
      },
      browser: {
        title: "This browser can't connect to the sender",
        body: "It may have WebRTC turned off, or be too old. Try another browser.",
      },
      noRelay: {
        title: "Couldn't connect directly to the sender",
        body: "Your networks probably couldn't connect directly, and our relay wasn't used: the sender hasn't allowed it, or it isn't available right now. Try again, or try another network, for example your phone's mobile data.",
      },
      server: {
        title: "Couldn't reach the server",
        body: "The server connects you to the sender. Check your internet connection.",
      },
      outdated: {
        title: "This page is out of date",
        body: "Reload the page to receive the file.",
      },
      senderOutdated: {
        title: "The sender's Fidant is out of date",
        body: "Nothing is wrong with the file. Ask the sender to reload their Fidant page, or update the fidant command, and send you a new link.",
      },
    },
  },
  secret: {
    lede: "Paste a password, an API key or another short secret. It goes from this browser to the people you choose, encrypted the whole way, and is never uploaded or stored.",
    label: "Your secret",
    hint: (max: number) => `Up to ${max.toLocaleString("en-US")} characters.`,
    count: (length: number, max: number) =>
      `${length.toLocaleString("en-US")} of ${max.toLocaleString("en-US")} characters.`,
    tooLong: "Shorten the secret to share it.",
    lostServer:
      "Lost the connection to the server. Trying to reconnect… Secrets already on their way can finish. Nobody new can connect until it's back, so keep this page open.",
    // Only the problems after an offer whose file wording would be wrong; the rest come from receive.problems.
    problems: {
      offline: {
        title: "The sender's page is closed",
        body: "The secret comes straight from their browser, so it has to stay open. Ask them for a new link.",
      },
      offlineReceiving: {
        title: "The sender's page is closed",
        body: "The secret comes straight from their browser, so it has to stay open. The secret wasn't shown. Ask them for a new link.",
      },
      lost: {
        title: "The connection to the sender was lost",
        body: "The secret wasn't shown.",
      },
      lostReceiving: {
        title: "The connection to the sender was lost",
        body: "The secret wasn't shown. Try again to make sure you get it.",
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
    locked: "Remove everyone to change your name or secret.",
    allDone: "Every link has delivered the secret",
    summary: (done: number, total: number) => `${done} of ${total} links have delivered the secret`,
    emailNotice:
      "Our server will see this link's key once, to write the email. It doesn't store or log the key, but our mail service and anyone who reads the email on its way can see the key too. The link, key included, stays in the recipient's mailbox: anyone who can read that mailbox could receive the secret. For this link, our server could also put itself between you and the recipient. To see if it does, choose Safety number and compare it with the recipient. Sending the link yourself avoids all of this.",
    // Only the statuses whose file wording would be wrong; the rest come from send.status.
    status: {
      declined: (name: string) =>
        `${name}'s link was opened and the secret was declined. The link still works.`,
      failed: (name: string) =>
        `The secret didn't arrive intact through ${name}'s link. The link can be opened again to retry.`,
      recipientOutdated: (name: string) =>
        `${name}'s link was opened on an older version of Fidant. Nothing is wrong with the secret. Ask them to reload that page.`,
    },
    unsendable: (name: string) =>
      `The secret wasn't sent through ${name}'s link, because its length would have shown on this connection. The link still works.`,
    offerTitle: "You've been sent a secret",
    show: "Show",
    receivingTitle: "Opening the secret…",
    doneTitle: "Here's the secret",
    textLabel: "The secret",
    notSaved: "It isn't saved anywhere. Copy it before you close this tab.",
    copy: "Copy secret",
    copyNote: {
      copied: "Copied",
      failed: "Couldn't copy. Select the secret in the box above and copy it yourself.",
    },
    declinedTitle: "You declined the secret",
    showAgain: "Show the secret again",
  },
  traces,
  footer: {
    label: "Site",
    file: "Send a file",
    tagline: "Files encrypted in your browser. Only the link can unlock them.",
    about: "About",
    terms: "Terms",
    security: "Security",
    source: "Source code",
    license: "Open source, MIT license",
  },
  preview: {
    receiveTitle: "Sent to you with Fidant",
    receiveDescription:
      "Open the link to receive it. It's encrypted the whole way, and the link works only while the sender stays connected.",
  },
  about: {
    title: "About Fidant",
    lede: "Fidant is a way to send a file to someone without having to trust anyone in between, including us.",
    sections: [
      {
        heading: "Who runs it",
        body: [
          "Fidant is an open-source project with no company behind it yet. It is a proof of concept, not a commercial service.",
          "There are no ads, no accounts and no tracking.",
        ],
      },
      {
        heading: "Check it yourself",
        body: [
          "All the code that runs this site is public under the MIT license. Every claim on the privacy and security pages can be checked against it, and you can run your own copy.",
        ],
        link: ["The code on GitHub", "https://github.com/fidant-labs/fidant"],
      },
      {
        heading: "Contact",
        body: [
          "Questions, bugs and ideas go in the project's issue tracker. Issues are public, so never post files, links or personal details there. To report a security problem, follow the security page instead.",
        ],
        link: ["Open an issue", "https://github.com/fidant-labs/fidant/issues"],
      },
    ] as Sections,
  },
  terms: {
    title: "Terms of use",
    lede: "Short version: Fidant is free, comes as is, and you are responsible for what you send.",
    sections: [
      {
        heading: "As is",
        body: [
          "Fidant is a proof of concept offered free of charge, without any warranty. It can be unavailable, change or stop at any time. Don't rely on it as the only way to get an important file somewhere.",
        ],
      },
      {
        heading: "Your files are yours",
        body: [
          "Files go from the sender's browser, or the fidant command, to the recipient's browser, encrypted the whole way. We never have the key, unless you paste the link after one of our Slack commands or into a mail to limit@relay.fidant.se, and we never keep it (except in such a mail, until 30 days after it arrives, after which Amazon S3 removes it), so we can't recover, delete or check your files for you. Only send files you have the right to share, and only to people you mean to share them with.",
          "Don't use Fidant for anything illegal.",
        ],
      },
      {
        heading: "Links",
        body: [
          "Anyone who has a link can open the file it points to. Each link works once, and only while the sender's page is open.",
        ],
      },
      {
        heading: "Changes",
        body: ["These terms can change. Every change is visible in the project's public history."],
        link: ["History of this text", "https://github.com/fidant-labs/fidant/commits/main"],
      },
    ] as Sections,
  },
  security: {
    title: "Security",
    lede: "How your file is protected, what Fidant doesn't protect against, and how to tell us about a problem.",
    sections: [
      {
        heading: "How the file is protected",
        body: [
          "Your browser, or the fidant command when it sends the file itself, encrypts the file with AES-256-GCM before it leaves your computer. The key is in the part of the link after #, which browsers never send to a server when they open the link.",
          "The file goes directly between the two ends: the two browsers, or the fidant command and the recipient's browser. If a network blocks that, the sender can allow our relay. If the relay is available, the file then passes through it instead, still encrypted. Between the two ends, our server passes on a few small messages. Those that set up the connection are encrypted, so the server can't read them.",
          "The recipient's browser checks the file's SHA-256 checksum, so a file that was changed or damaged on the way is not saved.",
          "The pages may connect only to our own site and our server's own address. The Send a file page may also connect to 127.0.0.1 on your own computer, for a file the fidant command hands it and to tell the command when you chose something else instead. The send page may also connect to Slack's hooks.slack.com, which it does only when you click “Post in #channel” on a page opened from one of our Slack commands, to post that recipient's link, key included, into the conversation.",
        ],
        link: ["How it works, step by step", "/how"],
      },
      {
        heading: "What it doesn't protect against",
        body: [
          "Anyone who gets hold of a link can open the file. Send each link only to the person it is for, over a channel you trust.",
          "The sender's name is typed by the sender and not verified.",
          "The two browsers see each other's IP address, the same as on a video call. Each browser asks our relay for its public address, so the relay sees both IP addresses and can usually tell that they belong together, even when the file goes directly. When the file goes through the relay, it also sees roughly how big the file is.",
          "Your browser runs the code we serve it, from our storage at AWS through its CDN. Different code could read files, and could skip the safety number. The code is public, but browsers can't yet check that what they got matches it.",
          "A computer that is already compromised can read the file before it is encrypted or after it is unlocked.",
          "Fidant has not been independently audited yet.",
        ],
      },
      {
        heading: "Report a vulnerability",
        body: [
          "Please report security problems privately through GitHub, not in a public issue. We'll reply there.",
        ],
        link: [
          "Report privately on GitHub",
          "https://github.com/fidant-labs/fidant/security/advisories/new",
        ],
      },
    ] as Sections,
  },
  // A reader's version of docs/how-fidant-works.md, the source of truth. Change both together.
  technical: {
    sections: {
      parts: {
        heading: "The parts",
        body: [
          "The web app runs in the sender's and the recipient's browsers and does all the encryption, except when the fidant command sends the file itself, which then does the sender's side on their own computer. Amazon CloudFront, the content delivery network (CDN) of Amazon Web Services (AWS), delivers the web app's files from a location near each visitor. Our server, in Stockholm, passes setup messages between sender and recipient over a WebSocket and serves no pages. It runs at AWS, behind an AWS load balancer that decrypts the connection to our server and passes it on. Our relay, on a machine of its own in Stockholm, tells both ends their public address (STUN). If the sender allows it and the relay is available, the relay also carries encrypted traffic (TURN). It does this when the two ends haven't reached each other directly 3 seconds after the recipient answers.",
          "There are no accounts, no storage of the files people send and no database of people or transfers, apart from mail you send to limit@relay.fidant.se, which is kept until 30 days after it arrives, and Amazon S3 removes it after that. The web app's files are kept in storage at AWS that holds nothing else. The server holds what it knows about pages and transfers only in memory. The secret that the relay's secret comes from is kept in AWS's service for secrets, which hands it to the server each time it starts, and the server keeps it only in memory. The relay keeps its current and previous secret in a small database file.",
          "All of it is open source, so every statement on this page can be checked against the code.",
        ],
        link: ["The code on GitHub", "https://github.com/fidant-labs/fidant"],
      },
      link: {
        heading: "The link",
        body: [
          "For each recipient, the sender's browser creates a link of the form https://fidant.se/r/<link ID>#<secret>. The link ID is 16 random bytes and the secret 32 random bytes, both from the browser's cryptographic random number generator.",
          "The link ID only names the link: our server uses it to pair the sender with the recipient, and the CDN sees it in the address of the recipient's page. The secret is in the fragment, the part after #, which browsers don't send to servers when they open the address. The site also tells browsers not to send the page address on to other sites. The app never sends the secret anywhere, unless you click “Post in #channel” on a page opened from one of our Slack commands, which sends the link to Slack. Otherwise it only derives keys from the secret and keeps the receive page's first address, secret included, in memory. That lets the \"Go back to it\" bar return you to an unfinished transfer. The link in that bar carries only the path; following it puts the secret back in the address bar.",
          "Every recipient gets their own link ID and secret, so one recipient's link says nothing about another's.",
        ],
      },
      keys: {
        heading: "Keys",
        body: [
          "Two keys are derived from the secret with HKDF-SHA-256. Both are AES-256-GCM keys that the browser marks as non-extractable: the page can use them, but can't read them out.",
          "The signal key encrypts the setup messages. Its salt is the link ID.",
          "The file key encrypts every frame between the two ends except the first, INIT, which carries only the random transfer ID. The file key's salt is made of two random values: that transfer ID, which the sender picks for every attempt, and an attempt ID that the recipient's page picks for every new connection. So neither a retried transfer nor a replayed first frame ever reuses a key and nonce pair.",
        ],
      },
      signal: {
        heading: "Connecting the two browsers",
        body: [
          "The sender's page opens a WebSocket to our server and registers its link IDs. When the recipient opens their link, their page joins with the link ID and a random attempt ID, new for each page load and each retry. The server pairs at most one recipient page with a link at a time and tells both sides.",
          "The browsers then set up a WebRTC connection. The offer, the answer and the network candidates are encrypted with the signal key before they reach our server. Each message is bound to its link, attempt and direction, so the server can't read or change the messages. The server also can't send a message back to the side that sent it, move it to another link or replay it into another attempt. Replaying old messages can at most make one attempt fail, which dropping them would do anyway.",
          "This matters beyond privacy: the setup messages carry the fingerprints of WebRTC's own DTLS encryption. Because the server can't change them, it can't put itself between the two browsers. All of this rests on our server not having the key.",
          "That is what the safety number is for. Each browser makes a new certificate for every connection. The recipient's browser sends a commitment to its fingerprint, a hash, before the sender's browser makes its offer. Both browsers then compute six digits from the two fingerprints of their own connection. With someone in between there are two connections, so the two screens show different numbers. Because of the commitment, a party in the middle can only guess: one chance in a million per connection. The number is shown on screen only, never sent or stored.",
          "With a safety number, the recipient reads their number aloud and the sender compares it. Nothing about the file is sent until both have said it matches, and “It differs” on either side stops the attempt. Once the recipient's browser has answered an offer, it makes a new connection only when the recipient clicks Try again, except that after the sender allows our relay it joins again by itself, at most 4 times per click. Someone in the middle can fake that message, so up to 4 more guesses per click come with no failure shown and no click. Recovering a dropped route, described below, keeps the same connection and the same number. The sender's page stops offering a link after 5 attempts that ended before both confirmed, each limited to 5 minutes. An attempt the sender's page stopped because the two pages run different versions doesn't count: no safety number was shown. The check shows that nobody sat between the two browsers. It can't show that the page code itself is honest.",
          "If the connection to our server drops, both pages try to reconnect by themselves. The sender's page registers its links again. A recipient who was still connecting tries again a few times before giving up. For a minute after our server starts, it tells a recipient whose link it doesn't know yet to wait. So the recipient keeps trying while the sender's page registers the link again. A transfer that has already started doesn't need our server and carries on, as long as the route between the browsers holds.",
          "If the route between the two browsers drops while their connection is open, the pages try to get one back without starting over. The recipient's page sends its join to our server again, and the server gives both pages the connection details again. The sender's browser then looks for a route again on the same connection, with a new offer and answer, encrypted like the first and checked against the same two certificates. The keys and the safety number stay the same, and the transfer goes on where it stopped, with no click. This never adds the relay to a connection that didn't already use it. If no route comes back within 30 seconds, the attempt ends as a lost connection, and Try again continues a file's download. It needs both pages' connections to our server. A change of network can break a page's connection to our server too. Once the browsers' connection has opened, our server gives each page a random token, and a page whose connection to our server drops connects again and uses its token to take its place in the transfer back. Our server keeps that place for up to 30 seconds after a connection drops without closing, and a page that closes frees it at once. If the page doesn't come back in time, the transfer ends as a lost connection. The repeated join shows our server that this transfer's connection dropped, and when. A page that takes its place back shows it that its new IP address belongs to the same transfer. We have tested the recovery only in Chromium, with a route cut for about 6 to 8 seconds; Firefox and Safari are untested. We have tested taking a place back with a connection cut inside the browser, and in Chromium with a page whose public IP address changed behind a simulated home router in the middle of a transfer. A real change of network, such as from Wi-Fi to mobile data, is untested.",
          "The first setup message each browser sends says which version of the transfer format its page uses. If the versions differ, the browsers don't connect and nothing about the file is sent. Pages that have this check then say which of the two needs a reload. Every page of a release sends the same version, so the version reveals nothing about the transfer.",
        ],
      },
      layers: {
        heading: "Two layers of encryption",
        body: [
          "WebRTC encrypts the connection between the two ends with DTLS. Fidant doesn't rely on that alone: every frame after INIT is also encrypted with AES-256-GCM under the file key, which only the two ends have: the browsers, or the fidant command and the recipient's browser.",
          "Each frame starts with a 10-byte header with its version, kind and sequence number. The header is authenticated with the frame, and the nonce is built from the direction and the sequence number, so the two directions never share a nonce. A browser accepts only the next sequence number, so a dropped, reordered, repeated or altered frame stops the transfer.",
        ],
      },
      frames: {
        heading: "The transfer, frame by frame",
        body: [
          "When the sender chooses the file, their browser computes its SHA-256 checksum.",
          "INIT: the sender sends the transfer ID. It is the only frame not encrypted. Changing it changes the file key, so the next frame fails to decrypt. Replaying it in a later attempt doesn't work either, because the recipient's new attempt ID changes the key.",
          "CHECK: with the safety number on, each side's answer, encrypted, once the person on that side has compared the numbers: matches or differs. META waits for both answers.",
          "META: the file name, size and type and the sender's typed name, encrypted. The recipient sees them and chooses.",
          "ACCEPT or DECLINE: the recipient's answer, encrypted. ACCEPT also says where to start: at the beginning, or after the part of the file a dropped connection left with the recipient. It proves that the recipient has the key. No file data is sent before it.",
          "CREDIT: how many chunks the sender may send, encrypted. The recipient grants 128 at a time and more as it writes them, so a slow recipient never has more than about 6 MiB waiting. A sender that gets further ahead than that is stopped.",
          "CHUNK: the file in frames of equal size, up to 48 KiB each, from where ACCEPT says.",
          "END: the whole file's exact size and the checksum computed when it was chosen.",
          "RECEIPT: the checksum the recipient computed from what arrived. The sender counts the file as delivered only when it matches. It isn't proof that the file arrived: END already carries the checksum, so a modified recipient's page, which has the key anyway, can skip every chunk and send the checksum back.",
        ],
      },
      check: {
        heading: "Checking the file",
        body: [
          "The recipient's browser hashes the file as it arrives, and checks the size, the number of chunks, the padding and the checksum against END. Only when everything matches is the file finished. A frame that fails to decrypt, a checksum that doesn't match or any other failed check throws away what was written.",
          "A lost connection that doesn't come back (see Connecting the two browsers) is different. If every frame so far checked out, the recipient's page keeps what arrived, in memory or in the file they chose to save to, and Try again continues from there. Try again makes a new connection with a new key. If the sender offers the same file again, with the same name, size, type, chunk size and sender's name, the page doesn't show the offer or a save dialog again. It tells the sender how much it already has, so only the rest is sent. With the safety number on, the number is still compared first. The checksum covers the whole file, so if the rest doesn't belong with what already arrived, the check fails. A different offer starts from the beginning, and so does a shared secret. Only that tab can continue it, and the page discards it if the transfer ends some other way. When the tab closes or reloads, what was in memory is gone. What the browser then does with an unfinished file from the save dialog hasn't been tested yet.",
          "Desktop Chromium browsers such as Chrome and Edge can write the file straight to a place on the disk the recipient chooses. Other browsers collect it in memory and start the download at the end, and for a file over 256 MiB the recipient is warned first. The download is always marked as plain binary data, whatever type the sender claims, so a file can't run as a web page on Fidant's site.",
          "Names are refused if they contain control characters, line separators, Unicode direction controls, blank filler characters or long runs of spaces. So a name ending in .exe can't be made to look like one ending in .pdf.",
        ],
      },
      padding: {
        heading: "Hiding the exact size",
        body: [
          "Anyone who can see the encrypted traffic, such as the networks on the way or our relay, sees how big the frames are. So the size is rounded up with the Padmé scheme, which adds at most 12 %, and then to whole chunks. Every chunk frame has the same size, and the padding is zeros that the recipient checks. A download that continues after a dropped connection sends only the rest, in frames of the same sizes, so someone who sees both attempts can add them up to at least the rounded size of one whole transfer, more by any chunks sent twice.",
          "The exact size travels only inside the encrypted META and END. META always has the same size, so the length of the file name doesn't show either.",
          "A shared secret is at most 32 KiB, and every shared secret is padded to exactly one chunk. The app enforces this: if a connection only allows messages too small for a 32 KiB chunk, the secret isn't sent over it, and the sender sees that it wasn't sent. Without a safety number nothing at all is sent over such a connection. With one, the two people compare the number first, as for a file, so whoever holds the link can't tell a secret from a file before both have confirmed. With every browser we tested in November 2026 (Chromium, Firefox and WebKit), the chunk is 48 KiB. So every shared secret looks the same on the wire, whatever its length, and the same as any file of up to 48 KiB sent in one attempt. A file whose download continues after a drop can need no chunk at all on the new attempt, which a shared secret never does, because it always starts over.",
        ],
      },
      travel: {
        heading: "How the file travels",
        body: [
          "Both browsers start with only our STUN service, so WebRTC tries the direct routes first, without the relay. The direct routes go over the local network, or through each side's public address, which the browser learns from our STUN service. The file then goes straight between the browsers. The sender's page shows which route each connection took.",
          "On both direct routes, each browser's request shows our STUN service its public IP address. The two browsers ask at about the same time, so our STUN service can usually tell which two addresses belong together. The browsers add the relay if you allow it, the relay is available and nothing has connected 3 seconds after the recipient answers. The relay can then learn that the two addresses belong together.",
          "On every route, each browser sees the other's IP address, like on a video call.",
        ],
      },
      relaying: {
        heading: "When the relay is used",
        body: [
          "When no direct route works, which is common on mobile data and office networks, the traffic can go through our TURN relay in Stockholm. The relay is off unless the sender allows it. The browsers add the relay only if the sender allowed it before that connection started, the relay is available and nothing has connected 3 seconds after the recipient answers. A page opened before we began adding the relay this way still reserves relay addresses from the start, until it is reloaded.",
          "To add the relay, the browsers start the connection setup again, with a new offer and answer, encrypted just like the first. A direct route can still win after that. So a connection that needs the relay starts about 3 seconds later. A direct route that is still connecting 3 seconds after the recipient answers, for example on a network that loses many packets, may end up on the relay when the sender allowed it.",
          "The relay forwards encrypted packets. It can't decrypt them and doesn't store them.",
          "To use the relay a browser needs credentials, which our server creates only while the sender allows the relay: each time it pairs two pages, and again each time a recipient's page asks after a dropped route, and gives only to the two paired pages. A relay connection can start with them for 5 minutes, and can then run longer. Our server checks every minute that the relay can carry traffic, and offers it once a check passes. The server stops offering it after two failed checks in a row. The relay gets the secret behind the credentials from our server, through the CDN and the load balancer, sealed so that only the relay can open it.",
          "Browsers reach the relay over UDP, or over TLS on port 443 where a network allows only web traffic. The relay forwards only over UDP, and only from its own address. It refuses to forward to other machines on private or internal networks, with one accepted exception: the relay's own box (see decision 0007). It also limits how many relayed connections run at once.",
          "Once the estimated cost of the month's traffic through our relay and, until we deleted the box, our old app box reaches our budget, the relay and our STUN service switch off. They stay off until the month ends, unless we switch them on again sooner, for example by raising the budget. Until then, a new transfer connects only where it can without them, for example on the same local network, and often fails elsewhere.",
        ],
      },
      norelay: {
        heading: "Allowing the relay",
        body: [
          'The relay is off unless the sender allows it. Ticking "Use our relay if needed" before sending allows it for that whole send. Otherwise our server gives the send no relay credentials, only the STUN address, so an unmodified browser can\'t use the relay.',
          "When a link hasn't connected 3 seconds after the recipient answers and the relay is available, the sender's page asks the sender to allow the relay for that one link, with a sound and, if notifications are on, a notification. If the sender has ticked the box by then, the page allows the relay at once instead of asking. Our server told both pages that the relay is available, so the recipient's page waits instead of giving up. When the sender allows it, the page tells our server which link, the recipient's page connects again by itself, and that new connection gets relay credentials. Our server keeps the allowed links in memory while the sender's page is connected and never logs them.",
          "The sender's browser also enforces the choice itself: it starts the connection without relay credentials, whatever our server sends. As a backstop, if the sender's browser still sees a relayed connection, it ends it. The backstop is best effort: a modified recipient can hide that its side goes through a relay.",
          "The limit: a modified recipient can still send its side through our relay with credentials from another pairing, or through any public relay. That recipient has the key anyway. The choice decides which infrastructure carries the encrypted traffic, not who can read the file.",
        ],
      },
      recipients: {
        heading: "Several recipients and one-time links",
        body: [
          "One send can go to up to 256 people. Each has their own link, key, connection and transfer.",
          "A link counts as used only once the recipient's RECEIPT matches. After that it is refused. A link that is already connected in one tab is refused in another, and so is a link that has had 10 connection attempts in the current 30-second window. A recipient's page that asks again after a dropped route counts as an attempt, but keeps its connection if it is refused.",
          "Until then the link can be opened again: after a decline, a dropped connection or a failed check. After a dropped connection, Try again in the same tab continues a file's download where it stopped if it can. Every new attempt has a new transfer ID and attempt ID, and so a new file key. A link with the safety number on stops working after 5 attempts that ended before both people confirmed the number. An attempt the sender's page stopped because the two pages run different versions doesn't count.",
          "Nothing is stored, so a link works only while the sender's page is open. When it closes, our server forgets its links within a minute.",
        ],
      },
      secret: {
        heading: "Sharing a secret",
        body: [
          "The Share a secret page sends a secret that the sender types or pastes. The shared secret is sent the same way as a file: the same keys, frames, checks and one-time links. Nothing is stored, so the sender's page must stay open until each recipient has the shared secret.",
          "The sender's browser turns the shared secret into a file that exists only in memory, with a fixed name and a type that marks it as a shared secret. Like any file's, the name and type travel only inside the encrypted META. A shared secret can have up to 10,000 characters, which is at most 30,000 bytes.",
          "The text box tells the browser to turn off spell checking, autocorrect, automatic capitals, autocomplete, writing suggestions and translation for it.",
          "The recipient's browser treats an offer as a shared secret only if it has exactly that type and is at most 32 KiB. Anything else is offered as a file. For a shared secret, the recipient sees the sender's typed name but not the size, and chooses Show or Decline. After Decline the link still works.",
          "Show keeps the shared secret in the browser's memory, never in a save dialog or a download. Only once the checks against END pass is it decoded and shown, as plain text with translation off. The page inserts it as text and never reads it as HTML. It isn't in a form field, whose contents a browser can save with the session. The Copy secret button puts it on the clipboard.",
          "Our server and relay handle a shared secret like any file. When the Share a secret page is loaded, by typing its address, reloading or following a link, the CDN that delivers it sees that someone opened it, and from which IP address. Our server sees no page loads. The page then opens a signaling connection to our server like every sender page, and moving to it inside the app opens one too. The server never gets the shared secret or its length, unless someone types it after one of our Slack commands, which Slack sends to us. A connection doesn't say which page opened it. But AWS runs both the CDN and our load balancer, and sees both. After a full load, it could tie the connection that follows from the same address to the visit, and infer that this visitor shares a secret, and with how many links. Each sender page connects when it is first shown and stays connected while the tab is open. So when two sender connections are open at once from the same address, the visitor most likely opened both the Send a file page and the Share a secret page in one tab. The CDN, its firewall and our load balancer have their request logs off, AWS's security analytics included, but CloudFront's own reports keep each day's most requested page addresses, which can include this page's, with no IP addresses. CloudFront's plan has also counted each hour how many requests look automated and how many don't. AWS doesn't say how long it keeps those counts, and we don't know yet whether it still counts with security analytics off. What we can see of them holds no IP address, page address or browser details.",
        ],
      },
      slack: {
        heading: "Starting from Slack",
        body: [
          "Our Slack app has three commands: /fidant and /send-secret open the Share a secret page, and /send-file the Send a file page. The app asks Slack only for its commands: it can't read messages and has no buttons. Its bot user, which Slack requires for commands, only gives it a name in Slack, and nobody can send it messages there. Slack sends each command to our server at sto.signal.fidant.se, in Stockholm, which first checks Slack's signature and logs nothing about the request. It reads only which command it was, the channel and workspace names, and Slack's address for replying there. Its reply, which only you see, links to the page with those names, that address and the time after the # sign, signed by our server. Browsers never send that part to us, but the address bar and history keep it.",
          "Slack also sends the names and IDs of the user, channel and workspace, and whatever was typed after the command. A secret, a file name or a link typed there by mistake reaches our load balancer and server inside Slack's request. The server never uses it, logs it or sends it back, but Slack keeps it, so the reply says never to type one there.",
          "When the page opens from the reply, it checks the signature with our server's public key, that the link is less than 30 minutes old and that Slack's address is on hooks.slack.com. Each recipient's card then offers “Post in #channel”, naming the channel and the workspace, unless the channel's name is directmessage, the name Slack gives a direct message, or privategroup, the name Slack is reported to give some private channels, because those names don't tell you where the post would go. Then you copy the link instead. The button sends that recipient's link, after a line saying it works once and only while your page is open, from your browser straight to Slack, which posts it in the conversation for everyone there. The post never passes through our servers, but Slack keeps it, key included. Never the file, its name or the secret: they leave your browser only encrypted. Slack takes five posts per command within 30 minutes, so after that, or when a post fails, the card offers copying only.",
        ],
      },
      command: {
        heading: "Starting from the command",
        body: [
          "The command fidant <file> sends a file itself, from your own computer, with the same code as the Send a file page: the same links, keys and encryption, over a direct connection to the recipient's browser, or, if you allow it and no direct route connects, through our relay. The recipient opens the link in the usual page. Our server sees what it sees of a sending page, except that the command names no browser. With --signaling you can name another signaling server, ours or anyone's, which then sees that instead; a link connects only when the recipient's page uses the same server. In a terminal it opens a menu where you choose the relay, can give your name, which the recipient sees as on the page, not verified, add recipients and follow each transfer. It copies a recipient's link to your clipboard when you press c, and shows it when you press s, until you press s again, press Esc or move on. When you quit, the terminal keeps only the recipients' names and outcomes, but a recording of the terminal, such as with script or asciinema, keeps a link it showed. With --print-links it opens no menu and prints one link for a script to pass on, only into a pipe or a file, never onto the terminal, and in CI only into a file. Without a terminal, or with -y, it needs --print-links and otherwise stops.",
          "This leaves traces on your computer: the command with the file's path, the recipients' names, your own name if you gave it with --from and any signaling server you named with --signaling in your shell's history and, while it runs, in the list of running programs, which other users of the same computer can read; a copied link, key included, on your clipboard until you copy something else, or longer with a clipboard manager; a link the menu showed, in any recording of the terminal; with --print-links, the printed link in the pipe or file it went to, and wherever that passes it on. A few things the page does are still missing from the command. fidant --help lists them.",
          "With fidant --browser <file>, the command instead hands that file to the Send a file page in your default browser. It talks to no server of ours. It serves the file on 127.0.0.1, an address only your own computer can reach, and opens the page with a port number and a random token of 32 bytes after the # sign, which browsers never send to us. The page takes them out of the address at once and trades the token for a new one, which the command makes for this page only and which never goes in an address, so the token in the address works once. The page then fetches the file from that port with the new token, and sends it as if you had picked it. The command answers only Fidant's page, only with the new token and only once, then stops. If you choose a file, add a recipient or start a new send before the file has arrived, the page keeps your choice and tells the command with the new token, and the command stops and says the send page moved on without the file. If the command had already sent the whole file by then, it says instead that it handed the file over, but the page keeps the file you chose. If the token in the address is used a second time, the command stops and says so, because someone else may have used it. It also stops after 5 requests with a wrong or missing token, or after 10 minutes. Other stray requests, such as ones from another website, never count toward the 5. Safari doesn't let a page on fidant.se reach 127.0.0.1, so it can't take the file, and the page says so.",
          "This leaves traces on your computer. Your shell's history keeps the command with the file's path. While the program that opens the browser runs, other users of the same computer can read the address with the token in the list of running programs, and could use it before the page loads and take the file. Your page then gets no file, and if the command still runs, it stops and says the address was used twice. In Safari the page never trades the token, so it works until the command stops, and the page can't reveal that someone else used it first. Another user of the same computer could also run a program of their own on 127.0.0.1 and get you to open a Send a file address that points at it. The page would then show their file as the one you chose, and send it if you went on. In Safari it can't reach their program either, so no file arrives. We accept that for now, so check the file's name and size before you send. Your browser's history probably keeps the address too, with a token that stops working as soon as the page has loaded (in Safari, when the command stops). The page reads the whole file into the browser's memory before it sends it, and for a large file a browser can keep that copy on disk in its profile until the page drops it or the browser restarts. Chrome may also ask whether the site may reach services on this device, and remember your answer.",
          "The browser and the file must be on the same computer, so it doesn't work over SSH. Our tests run it against a local copy of Fidant in Chromium and Firefox, and in WebKit they check Safari's message. How Chrome and Firefox behave against fidant.se is not tested yet.",
        ],
      },
      site: {
        heading: "The site itself",
        body: [
          "The site is served only over HTTPS, and browsers are told never to use plain HTTP for it. Sending and receiving refuse to run without a secure connection.",
          "A Content Security Policy lets the pages load code, styles and fonts only from our own site, and connect only to our own site and our server's own address, and stops other sites from showing them in a frame. The send page, in English or Swedish, may also connect to hooks.slack.com, for “Post in #channel”. The Send a file page, in English or Swedish, when it is opened by loading the page (the address the fidant command opens, or the Swedish one a Swedish browser is sent on to), may also connect to 127.0.0.1 on your own computer, and a page you move to from it without reloading keeps that. It uses 127.0.0.1 only to fetch a file the command hands it and to tell the command when you chose something else instead, but the policy would let our code on that page reach any service on your own computer that answers such requests. There are no cookies, no third-party scripts and no trackers.",
          "The setup WebSocket refuses connections opened from other sites. Limits protect the server from overload: connections in total and per address, messages per connection, pairings per link, links per sender and the size of each setup message.",
        ],
      },
      limits: {
        heading: "What it doesn't protect against",
        body: [
          "The link is the key. Anyone who gets a link can open the file or shared secret behind it until the link has been used. Send each link only to the person it is for, over a channel you trust.",
          "Your browser runs the code we serve it, from our storage at AWS through its CDN. Different code could read files, and could skip the safety number. The code is public, but browsers can't yet check that what they got matches it.",
          "The sender's name is typed by the sender and not verified.",
          "The other browser sees your IP address. Each browser asks our relay for its public address, so the relay sees both IP addresses and can usually tell that they belong together. The networks on the way, and our relay when the file goes through it, also see when the transfer happens and roughly how big the file is. Our server sees both IP addresses, which recipient connects to which sender and when, and how many recipients a sender has. If a transfer's connection drops and the recipient's page asks our server again, it sees that too, and when. If a page's connection to our server drops and the page takes its place back, it sees that the new IP address belongs to the same transfer. AWS's load balancer in front of our server sees all of this as well, because it decrypts the connection. The CDN sees which pages each IP address loads, including the link ID in the address of a recipient's page. So our server learns who sends to whom, though not what.",
          "Malware on either computer can read the file before it is encrypted or after it is decrypted.",
          "When the recipient copies a shared secret, it goes to the device's clipboard, where clipboard history, clipboard sync to other devices and other apps can read it. Once a shared secret has been shown, Fidant can't reach it: it can't take it back or delete it.",
          "Fidant has not been independently audited yet.",
        ],
      },
      planned: {
        heading: "Planned: verified transfers",
        body: [
          "Not built yet. The plan: the recipient signs a receipt with BankID before they can open the file, and the receipt names the file. The key is split, and our server releases its half only after the receipt is signed. Events go into an audit log that makes tampering visible, anchored with trusted timestamps.",
          "When it ships, this page will describe it as a new mode.",
        ],
        link: [
          "The design records on GitHub",
          "https://github.com/fidant-labs/fidant/tree/main/docs/decisions",
        ],
      },
    } satisfies Record<string, Section>,
    modes: {
      send: {
        heading: "What is sent",
        items: {
          file: {
            heading: "A file",
            body: "Any file. Its name, size and type travel encrypted, and the recipient sees them and chooses to download it or decline.",
          },
          secret: {
            heading: "A shared secret",
            body: "Up to 10,000 characters the sender types or pastes, such as a password. It travels like a file, padded to a fixed size, and the recipient's page shows it as text and never downloads it.",
          },
        },
      },
      link: {
        heading: "How the link reaches the recipient",
        items: {
          link: {
            heading: "The sender passes it on",
            body: "The sender copies each link and sends it themselves, for example by chat or email. The key in the link never reaches our server, unless it is pasted after one of our Slack commands.",
          },
        },
      },
      route: {
        heading: "The route the traffic takes",
        items: {
          local: {
            heading: "Direct, on the same network",
            body: "When both browsers are on the same local network, they connect over their local addresses. The file goes straight between them, and our server and relay see none of it. Each browser still asks our STUN service for its public address. A test in our suite puts both browsers on one simulated network and checks that they connect over their local addresses and that nothing leaves that network but the browsers' connections to our server and their STUN requests.",
          },
          stun: {
            heading: "Direct, through public addresses",
            body: "Each browser asks our STUN service for its public address. The file then goes straight between the browsers over the internet.",
          },
          relay: {
            heading: "Through our relay",
            body: "When the sender allowed it, the relay is available and nothing has connected 3 seconds after the recipient answers, the browsers add our TURN relay in Stockholm. Unless a direct route still wins, the encrypted traffic then goes through the relay, over UDP or over TLS on port 443. The relay forwards packets it can't decrypt and doesn't store them.",
          },
          norelay: {
            heading: "Relay not allowed",
            body: "The relay is off unless the sender allows it, for the whole send or for one link when asked. Until then our server gives no relay credentials. A connection with no direct route then waits for the sender to allow the relay if it is available, and fails if not.",
          },
        },
      },
    },
    glossary: {
      webrtc: [
        "WebRTC",
        "The technology built into every modern browser for connecting two browsers directly, best known from video calls. Fidant uses it to carry the file between the browsers. The words below are its parts, and the ones Fidant adds.",
      ],
      signaling: [
        "Signaling",
        "Passing the setup messages between two browsers before they can reach each other. WebRTC leaves this to the app. Fidant passes them through our server, encrypted so the server can't read or change them.",
      ],
      websocket: [
        "WebSocket",
        "A lasting two-way connection between a page and a server. Fidant's pages keep one open to our server to pass the setup messages.",
      ],
      cdn: [
        "CDN",
        "A content delivery network: a service with machines around the world that delivers a site's files from one near each visitor. Fidant's pages come from Amazon CloudFront, AWS's CDN. It sees which pages each IP address loads, but never the part of a link after #.",
      ],
      balancer: [
        "Load balancer",
        "A service that receives the connections to a server and passes them on. Our server sits behind one from AWS. It decrypts the connection, so it sees what the pages and our server send each other. Setup messages stay encrypted.",
      ],
      sdp: [
        "Offer and answer",
        "The setup messages that describe each side of a WebRTC connection, including the fingerprint of its DTLS certificate. The sender's browser makes the offer and the recipient's browser the answer.",
      ],
      ice: [
        "Candidates",
        "The addresses at which a browser might be reached: on the local network, its public address, or an address on a relay. The two browsers swap candidates and try pairs of them until one works. WebRTC calls this process ICE.",
      ],
      stun: [
        "STUN",
        "A service that tells a browser its public address: the address the internet sees when the browser is behind a router. Our STUN service runs on the same machine as our relay.",
      ],
      turn: [
        "TURN",
        "A relay that forwards the traffic between two browsers that can't reach each other directly. Our relay is a TURN server. It forwards encrypted packets that it can't read.",
      ],
      dtls: [
        "DTLS",
        "The encryption WebRTC always puts on the connection between two browsers, much like the TLS that HTTPS uses. Each browser checks the other's certificate against the fingerprint in the offer or answer.",
      ],
      channel: [
        "Data channel",
        "A WebRTC connection that carries data instead of sound and video. Fidant sends its frames over one.",
      ],
      aes: [
        "AES-256-GCM",
        "The encryption Fidant adds on top of DTLS, with a 256-bit key. It also detects any change to what it encrypted.",
      ],
      hkdf: [
        "HKDF-SHA-256",
        "A standard way to derive several keys from one secret. Fidant derives the signal key and the file key from the secret in the link.",
      ],
      sha: [
        "SHA-256",
        "A checksum: any change to a file, however small, gives a completely different value. The recipient's browser compares the file's checksum with the sender's.",
      ],
      nonce: [
        "Nonce",
        "A number that must never be used twice with the same key. Fidant builds it from the direction and the frame's sequence number.",
      ],
      fragment: [
        "Fragment",
        "The part of an address after the # sign. Browsers don't send it to servers when they open the address, so that is where the link keeps its secret.",
      ],
      padme: [
        "Padmé",
        "A way to round a size up so that it shows only roughly. It adds at most 12 %.",
      ],
      hmac: [
        "HMAC",
        "A checksum made with a key. Only someone who has the key can make or check it.",
      ],
    },
    linkRisks: {
      heading: "Who can see the key",
      body: ["Who else can see the key depends on the channel the link travels over."],
      columns: ["How the link travels", "Who else can see the key", "What limits the risk"],
      rows: [
        [
          "The sender passes it on",
          "Anyone who can read the channel the sender uses, such as the chat or email service.",
          "The link works only until its file is delivered, and only while the sender's page is open. Send each link only to the person it is for, over a channel you trust.",
        ],
      ],
    },
    protect: {
      heading: "How Fidant protects you",
      body: ["The earlier steps explain each part."],
      columns: ["The risk", "What Fidant does"],
      rows: [
        [
          "Our server or our host reads the file",
          "The file is encrypted in your browser, or in the fidant command when it sends the file itself, with a key from the part of the link after #, which browsers never send to a server when they open the link. Only someone with the link can decrypt it. All of this rests on the code we serve being the published code (see What it doesn't protect against), or, when the fidant command sends, on the code in your own copy of it and its dependencies.",
        ],
        [
          "Our server puts itself between the two browsers",
          "The setup messages are encrypted and bound to their link, attempt and direction. They carry the fingerprints of the WebRTC encryption, which the server therefore can't swap for its own.",
        ],
        [
          "The networks on the way or our relay read the traffic",
          "Two layers of encryption: WebRTC's DTLS, and AES-256-GCM under a file key only the two ends have, new for every attempt.",
        ],
        [
          "The traffic gives away the file name, the exact size or a secret's length",
          "Name, type and size travel only encrypted, in a frame of fixed size. A file is padded so its size shows only roughly, and every shared secret is padded to the same single chunk.",
        ],
        [
          "A piece of the file is changed, dropped, repeated or reordered",
          "Every frame is authenticated and numbered, and the recipient checks the size and the SHA-256 checksum. A frame or a checksum that doesn't check out stops the transfer and throws away what was written.",
        ],
        [
          "A link is opened twice, or by someone else after delivery",
          "A link is refused once its file is delivered, and in a second tab while one is connected to it.",
        ],
        [
          "A file disguised by its name, or one that runs as a page",
          "Names that hide their real ending with text direction characters are refused, and downloads are always plain binary data.",
        ],
        [
          "A shared secret lingers in the browser",
          "On the recipient's side it is never downloaded or put in a form field, and translation is off. The sender's text box tells the browser to keep spelling, autocomplete, writing suggestions and translation off it. The shared secret can still linger in two ways: a browser can save the sender's text box with its session, and a copied secret stays on the clipboard (see What it doesn't protect against).",
        ],
        [
          "Data left behind on our machines",
          "No accounts, no storage of the files people send and no database of people or transfers, apart from mail you send to limit@relay.fidant.se. Amazon SES stores it raw, with your address, name, text, attachments and headers, in AWS's Stockholm region. A maintainer reads it by hand, and so can Amazon. It is kept until 30 days after it arrives, and Amazon S3 removes it after that. Each mail also sends us an alert with its size, a checksum of it and the time it came, which we keep until we delete it. AWS keeps counts and sizes of these mails, and when they came, in its own metrics, which it keeps for up to 15 months, and in our bill. They name no one, but on a quiet day they can show roughly how big one mail was and when it came. The server holds what it knows about pages only in memory, and forgets a page within a minute after the page disconnects. The server's logs have fixed fields and never hold names, keys, file data or IP addresses. Log lines are kept for 14 days, and then AWS deletes them, usually within 72 hours. The CDN, its firewall and the load balancer have their request logs off, AWS's security analytics included. What AWS still keeps about them is under What is left behind. The relay keeps no log of the traffic by default. While the relay renews its certificate, it logs the addresses that reach it on port 80, never browsers', and keeps them for about five weeks.",
        ],
        [
          "Tracking, or code from other sites",
          "HTTPS only, no cookies, no third-party scripts or trackers, and a Content Security Policy that allows code only from our own site.",
        ],
        [
          "You don't want your traffic through our relay",
          "The relay is off unless the sender allows it. Until then our server gives no relay credentials, and the sender's browser ends a relayed connection it sees.",
        ],
      ],
    },
    explorer: {
      heading: "See what your transfer leaves behind",
      body: [
        "Pick how you send to see every place that keeps a trace of it: what it keeps, and for how long. Places your path doesn't use say so.",
      ],
      questions: {
        what: { legend: "What do you send?", options: { file: "A file", secret: "A secret" } },
        link: {
          legend: "How does the link reach the recipient?",
          options: { self: "I pass it on myself" },
        },
        route: {
          legend: "Which way does the encrypted traffic go?",
          options: {
            direct: "Directly, with our relay allowed",
            relay: "Through our relay",
            norelay: "Directly, with our relay not allowed",
          },
        },
      },
      kept: "Kept",
      never: "Never",
      notUsed: "Not part of this path.",
      link: ["Every log field, on the privacy page", "/privacy"] as readonly [string, string],
      places: {
        sender: {
          name: "Your browser",
          kept: "Mostly until you close the tab",
          never:
            "Fidant saves no secret, link or key on your device, and no file, except the copy a browser may keep of a large file the fidant command hands it.",
          lines: [
            [
              "",
              "The links, their keys and the transfers, only in this tab's memory, until you close it.",
            ],
            [
              "",
              "A link you copy, on your clipboard until you copy something else. Clipboard history, clipboard sync and other apps can keep it longer.",
            ],
            [
              "",
              "If you opened the page from a link in a chat command's reply: the #chat part after the path, which holds no key to your file or secret, in this tab's memory until you close it, and in the browser's history until you clear it.",
            ],
            [
              "file",
              "A file you pick stays where it is. The page reads it to encrypt it and copies it nowhere.",
            ],
            [
              "file",
              "If the fidant command handed the file to this page: the whole file in this tab's memory, which for a large file a browser can keep on disk in its profile until the page drops it or the browser restarts. The address the command opened, with a token that stops working as soon as the page has loaded, probably in the browser's history until you clear it. The command's second token, in this tab's memory while the page fetches the file or, if you chose something else first, until the page has told the command. In Chrome, maybe your answer to whether the site may reach services on this device, until you reset it. In Safari no file arrives, and the address's token works until the command stops.",
            ],
            [
              "file",
              "If you sent with the fidant command: the command with the file's path, the recipients' names, your own name if you gave it with --from and any signaling server you named with --signaling in your shell's history, until you clear it, and in the list of running programs while it runs, which other users of your computer can read. Every link and key in the command's memory until it exits. A link you copied, key included, on your clipboard until you copy something else, or longer with a clipboard manager. A link the menu showed, in any recording of the terminal, such as with script or asciinema, until you delete it. With --print-links, the printed link in the pipe or file it went to, for as long as whatever reads or keeps it does.",
            ],
            [
              "secret",
              "If you sent with fidant --secret: the command with the recipients' names, your own name if you gave it with --from and any signaling server you named with --signaling in your shell's history, until you clear it, and in the list of running programs while it runs, which other users of your computer can read. The secret isn't part of the command line, so it is in neither, except for a late part of a paste (below). If you piped it in, such as pass show db | fidant --secret --print-links, the history keeps that command, but not the secret, and the program that wrote it, or the file you read with <, keeps its own traces. The secret in the command's memory until it exits. The hidden prompt shows nothing it reads. If you paste a long secret into a terminal that doesn't mark pastes, a part that arrives after the prompt has ended, such as over a slow connection or after you stopped the command, is shown on screen and can reach the shell, and with it the shell's history. Every link and key in the command's memory until it exits. A link you copied, key included, on your clipboard until you copy something else, or longer with a clipboard manager. A link the menu showed, in any recording of the terminal, such as with script or asciinema, until you delete it. With --print-links, the printed link in the pipe or file it went to, for as long as whatever reads or keeps it does.",
            ],
            [
              "file",
              "If you ran fidant --browser: the command with the file's path in your shell's history, until you clear it. While the program that opens the browser runs, the address with the token in the list of running programs, which other users of your computer can read, and use until the page has loaded (in Safari, until the command stops). In the command's memory until it exits, the file's path, name, size and modification time, the two tokens and an open handle to the file, and while it sends the file, a piece of it. In Safari, probably the address in the browser's history, with a token that works until the command stops.",
            ],
            [
              "file",
              "If you installed the fidant command from its release tarball: the npm registry saw your computer's address when you installed it. npm's cache on your computer keeps the packages until you clear it, and npm's log keeps the install's command line and working directory until npm has written 10 newer logs and runs again. If you installed it with npm ci in the unpacked tarball, that folder keeps the command and the packages npm put in it until you delete it.",
            ],
            [
              "secret",
              "The secret, in its text box until you close the tab. The browser can also save it with the session, to restore it after a crash or a reopened tab.",
            ],
            [
              "",
              "The tab's icon as it last was, a green dot while a transfer was open, a check once it was done or a red stop sign where the page needed a secure connection, in the browser's store of page icons, beside the history entry of each page this tab showed, until you clear history. In our test on a computer, Chrome kept the last icon, Firefox and Safari seemed to keep only the one a page opened with, and a private window in each kept none. Other browsers were not tested. If you chose Light or Dark under Theme, a logo kept there shows that choice, which the browser keeps anyway.",
            ],
            [
              "",
              "Your theme and language choice, in the browser's local storage, until you clear it.",
            ],
            [
              "",
              "If you allow notifications: a notification for each delivery, shown and kept by your device's notification list. It says only whether a file or a secret was sent and how many links have delivered, never a file name, a person's name, a link or a key. While a link waits for you to allow our relay, up to three more, with a fixed text that names no link, person or file.",
            ],
            [
              "direct,relay",
              "While the sender allows our relay and it is available: credentials for it, made for this pair of browsers, in memory while the page is open. A relay connection can start with them for 5 minutes.",
            ],
            [
              "",
              "Once a recipient's connection opens: a random token from our server for that link, in this tab's memory only, so the page can take its place back if its connection to our server drops. A new one replaces it each time the page takes its place back. It stays until the page's next connection to our server uses it, the link connects again or you close the tab.",
            ],
            [
              "",
              "A log of this transfer's traces, under Traces: when this page saw each event, which part holds what, the first 6 characters of each link ID and the route. Never a file name, key or IP address. Only in this tab's memory and never sent, until you leave the site, close the tab or reload it.",
            ],
          ],
        },
        channel: {
          name: "Where you paste the link",
          kept: "As long as that service keeps messages",
          never:
            "Fidant never sees this message, unless you paste the link after one of our Slack commands or into a mail to limit@relay.fidant.se.",
          lines: [
            [
              "self",
              "The full link, key included, in the chat, mail or messaging service you send it with. The service's link preview may open the address, but never gets the key, which is after the #. If you copy or share it with the card's button on a page opened from a chat command's reply, a fixed line comes before the link, saying it works once and only while your page is open.",
            ],
          ],
        },
        server: {
          name: "Our server, in memory",
          kept: "While the pages are open, and up to a minute after",
          never:
            "Your file, its name, size or type, or the secret or its length, unless someone types them after one of our Slack commands.",
          lines: [
            ["", "Both IP addresses, the link ID and which page is paired with which link."],
            [
              "",
              "Whether the sender allows our relay, and the links the sender allowed it for one at a time. It never writes them to its log.",
            ],
            ["", "Encrypted setup messages pass through it and aren't kept. It can't read them."],
            [
              "direct,relay",
              "While the sender allows our relay and it is available, it makes relay credentials for this pair of browsers, with which a relay connection can start for 5 minutes, and sends them to both pages without keeping them. It makes new ones each time the recipient's page asks again after a dropped route.",
            ],
            [
              "",
              "Once the browsers' connection opens: a random token for each page, so a page whose connection to our server drops can take its place in the transfer back. If a page's connection drops without closing, its place, for up to 30 seconds. The tokens are never logged.",
            ],
            [
              "",
              "If you sent with the fidant command and named another signaling server with --signaling: that server, not ours, gets these traces instead, your IP address included. A link connects only when the recipient's page uses the same server.",
            ],
          ],
        },
        cdn: {
          name: "Amazon CloudFront, which serves our pages",
          kept: "Request logs off. Any security analytics logs from the minutes of our move on 1 December 2026: 30 days. Reports: 60 days. Counts: up to 15 months. Counts of automated and other requests: not stated by AWS",
          never: "The part of the link after #, which browsers never send when they open it.",
          lines: [
            [
              "",
              "It decrypts HTTPS, so it sees each page either browser loads, with that browser's IP address and browser details, at an AWS location near it. The address of the recipient's page holds the link ID.",
            ],
            [
              "",
              "Its access and firewall logs are off, its firewall is set to keep no sample of requests, and the firewall's security analytics, which AWS turns on by default and which keeps full request logs, is off. Even so, CloudFront's plan has counted each hour how many requests look automated and how many don't. AWS doesn't say how long it keeps those counts, and we don't know yet whether it still counts with security analytics off. What we can see of them holds no IP address, page address or browser details. Requests in the minutes of our move to the CDN, on 1 December 2026, may still be in security analytics' logs until AWS deletes them after 30 days.",
            ],
            [
              "",
              "CloudFront's own reports, which no setting turns off, keep for 60 days the 150 most requested page addresses of each day, visitors' countries, browsers, operating systems and devices, and the sites that send the most visitors. None of them holds an IP address.",
            ],
            [
              "",
              "AWS also keeps how many requests, bytes and errors it has had, for up to 15 months.",
            ],
            [
              "",
              "Not read yet: whether the addresses in those reports are the ones browsers asked for, which for a recipient's page hold the link ID, or the names of the stored pages sent in their place, which hold no link ID.",
            ],
          ],
        },
        balancer: {
          name: "AWS's load balancer in front of our server",
          kept: "No log of requests. Counts: up to 15 months",
          never:
            "Your file, its name, size or type, or the secret or its length, unless someone types them after one of our Slack commands.",
          lines: [
            [
              "",
              "It decrypts the connection to our server, so it sees, in memory only, each browser's IP address and browser details and every message the pages exchange with our server. Setup messages stay encrypted.",
            ],
            [
              "",
              "Its access and connection logs are off. AWS keeps how many requests, connections and errors it has had, for up to 15 months.",
            ],
          ],
        },
        log: {
          name: "Our server log",
          kept: "14 days, then AWS deletes them, usually within 72 hours",
          never: "Names, keys, IP addresses or file data.",
          lines: [
            [
              "",
              "Short lines with a fixed list of fields: that a sender registered and how many links, that a recipient joined or was refused and why, the size of each setup message, and the route taken. A link shows only by its first 6 characters.",
            ],
            ["", "That a recipient left, and that your page closed, with how many links it had."],
            [
              "direct,relay",
              "If our relay is available and the browsers still haven't connected 3 seconds after the recipient answers, they add the relay. That adds lines for about a dozen more setup messages, which hint that you allowed the relay.",
            ],
            ["norelay", "If your page sees a relayed connection anyway: that it ended it."],
            [
              "direct,relay",
              "If you allowed our relay only when your page asked you, or by ticking the box while that link was connecting: a line that the first connection failed, then a second line that the recipient joined, which hint that you allowed it. Your answer and the refusal that makes the recipient's page join again aren't logged.",
            ],
            [
              "",
              "If the route between the browsers drops during the transfer and the recipient's page asks our server again: one more line that a recipient joined, or that it was refused as busy if the link had 10 connection attempts in that half minute, or, if the sender had just given up, one that it joined and one that the sender refused it, and lines for the new setup messages. Together they show that this link's connection dropped, and when. They don't show why, on whose side or whether it came back.",
            ],
            [
              "",
              "If a page's connection to our server drops during the transfer and the page connects again: a line that it took its place back, or that it was refused. It shows that a page's connection dropped, and when, not whose.",
            ],
          ],
        },
        relay: {
          name: "Our relay",
          kept: "Nothing once the traffic has passed. A temporary log, only if we turn one on: at most 7 days",
          never: "The key, the file or the secret. It can't decrypt what it carries.",
          lines: [
            [
              "",
              "Each browser's public IP address, when the browser asks for it. The two browsers ask at about the same time, so the relay can usually tell which two addresses belong together.",
            ],
            [
              "direct",
              "If our relay is available and the browsers still haven't connected 3 seconds after the recipient answers: both IP addresses together, even if a direct route wins after all. Both browsers then reserve a relay address. Only yours does if the recipient's browser had already connected when your page's request to add the relay reached it. Either way the relay can learn both IP addresses. When the fidant command sends with the relay allowed, the recipient joins again after such a stall, and on that attempt, and later ones on that link until the file is delivered, only the command reserves a relay address, from its start. A recipient that can reach the relay only over TCP can't connect then.",
            ],
            [
              "relay",
              "Both IP addresses, and the encrypted traffic, which it forwards and doesn't store.",
            ],
            [
              "",
              "If the route between the browsers drops and they look for a new one, each can ask for its public IP address again.",
            ],
            [
              "direct,relay",
              "If the route drops after the browsers added the relay, and our relay is still available, they get new credentials and may reserve relay addresses again. Browsers that never added the relay don't add it then either.",
            ],
            ["relay file", "The file's size, only roughly."],
            ["relay secret", "Not the secret's length: every secret is the same size on the wire."],
            [
              "",
              "No log of the traffic. We turn one on only to fix a fault or stop abuse, for at most 7 days, with connection times, IP addresses and data volumes.",
            ],
            [
              "",
              "While it renews its certificate, a few seconds every two months or so, it logs the addresses that reach it on port 80. They come from Let's Encrypt's checks and internet scanners, never from browsers, and are deleted within about five weeks.",
            ],
            ["", "Its own current and previous secret, which hold no trace of your transfer."],
          ],
        },
        relayCap: {
          name: "Our monthly traffic count",
          kept: "Up to 15 months; at Amazon Lightsail, 455 days",
          never:
            "Which transfer the traffic belongs to, IP addresses, the key, the file or the secret.",
          lines: [
            [
              "",
              "Your browser's requests to our relay. They are counted together with all other traffic through our relay and, until we deleted the box, our old app box, so that we can switch the relay off when the estimated cost reaches our budget.",
            ],
            [
              "relay",
              "Your transfer's encrypted size, rounded up, is counted in the traffic of the relay that carried it. Every 5 minutes we save the month's totals for our relay and, until we deleted the box, our old app box, so on a quiet relay, the step between two saved values can match your transfer's size and time.",
            ],
            [
              "",
              "The month's totals until the next month starts, and their last 100 versions, which cover about 8 hours.",
            ],
            [
              "",
              "The month's total as it stood every 5 minutes, for 63 days, and every hour, for 15 months. The count's own log keeps it for 30 days.",
            ],
            [
              "",
              "Amazon Lightsail, which runs our relay, keeps how much traffic the relay carries, for 455 days.",
            ],
          ],
        },
        recipient: {
          name: "The recipient's browser",
          kept: "Mostly until the tab closes",
          never:
            "Fidant saves no key on their device, apart from what the browser keeps with its history: the link, and the tab's icon stored against it.",
          lines: [
            [
              "",
              "The link, key included, in the browser's history like any address. The link stops working once the delivery is done, and the link works only while your page is open.",
            ],
            [
              "file",
              "The file, where they save it: desktop Chromium browsers such as Chrome and Edge write it where the recipient chooses, other browsers to their downloads.",
            ],
            [
              "file",
              "If the connection drops while the file arrives: the part that arrived, in the page's memory or in the file they chose to save to, so that Try again, or a new connection the page makes by itself after the drop, can continue it. The page discards it if the transfer ends some other way. When the tab closes or reloads, what was in memory is gone; what the browser does with an unfinished file from the save dialog hasn't been tested yet.",
            ],
            [
              "secret",
              "The secret, only in the page's memory until they copy it. Then it's also on their clipboard, where clipboard history, clipboard sync and other apps can read it.",
            ],
            [
              "direct,relay",
              "While the sender allows our relay and it is available: credentials for it, made for this pair of browsers, in memory while the page is open. A relay connection can start with them for 5 minutes.",
            ],
            [
              "",
              "Once the connection opens: a random token from our server, in the page's memory only, so the page can take its place back if its connection to our server drops. A new one replaces it each time the page takes its place back; it is gone when the transfer ends or the tab closes.",
            ],
            [
              "",
              "A log of this transfer's traces, under Traces: when their page saw each event, which part holds what, the first 6 characters of the link ID and the route. Never a file name, key or IP address. Only in the page's memory and never sent, until they leave the site, close the tab or reload it.",
            ],
            [
              "",
              "The tab's icon as it last was, a green dot while the transfer was open, a check once it arrived or a red stop sign where the page needed a secure connection, in the browser's store of page icons, beside the history entry of each page that tab showed, the link included, until history is cleared. In our test on a computer, Chrome kept the last icon, Firefox and Safari seemed to keep only the one a page opened with, and a private window in each kept none. Other browsers were not tested. If they chose Light or Dark under Theme, a logo kept there shows that choice, which the browser keeps anyway.",
            ],
            [
              "",
              "If they allow notifications: a notification when the file or secret is ready, when the safety number is ready, when it arrived and when it wasn't received, shown and kept by their device's notification list. It says only which of these moments it is and whether it is a file or a secret, never a file name, a person's name, a link or a key.",
            ],
            ["", "Their theme and language choice, in the browser's local storage, until cleared."],
          ],
        },
        networks: {
          name: "The networks on the way",
          kept: "Not known",
          never: "Anything readable: all traffic is encrypted.",
          lines: [
            ["", "Both IP addresses and the timing."],
            ["file", "The file's size, only roughly."],
            ["secret", "Not the secret's length: every secret is the same size on the wire."],
          ],
        },
      } satisfies Record<string, Place>,
    },
    data: {
      heading: "Step by step",
      body: [
        "The same facts in the order a transfer happens: what our server sees, keeps and logs at each step, and what our relay sees. A shared secret goes through the same steps as a file. The CDN delivers every page and sees each page load, with the IP address, browser details and the page's address, which on a recipient's page holds the link ID. AWS's load balancer in front of our server sees, in memory only, what our server sees.",
      ],
      columns: ["Step", "Our server sees", "Our server keeps", "Our server logs", "Our relay"],
      rows: [
        [
          "You open the site",
          "Not the page load, which the CDN sees. A send page then connects to our server, which sees your IP address and browser details.",
          "A send page's connection, in memory, while the page is open.",
          "Nothing.",
          "Nothing.",
        ],
        [
          "You choose the file or type the secret, and add recipients",
          "Nothing. Your browser reads the file, computes its checksum and makes the links on its own.",
          "Nothing.",
          "Nothing.",
          "Nothing.",
        ],
        [
          "Your page registers its links",
          "The link IDs, your relay choice, the links you allowed the relay for and your IP address.",
          "The link IDs, your relay choice and the links you allowed the relay for, in memory, while your page is open.",
          "That a sender registered, and how many links.",
          "Nothing.",
        ],
        [
          "A recipient opens their link",
          "The link ID, a random attempt ID, and the recipient's IP address and browser details. If your page turns the recipient away, why: the link was already used, another page is connected to it, your page doesn't have that link, or your page ended the attempt. Or that you allowed the relay for that link, so the recipient's page connects again.",
          "Which recipient page is paired with which link, in memory.",
          "That a recipient joined or was refused and why, with the first 6 characters of the link ID.",
          "Nothing yet. If you allowed the relay before the recipient opened the link, and it is available, our server gives the two pages credentials for it, with which a relay connection can start for 5 minutes.",
        ],
        [
          "The browsers set up the connection",
          "Encrypted setup messages and their sizes. It can't read them.",
          "Nothing. It passes them on.",
          "Each message's size, with the first 6 characters of the link ID.",
          "Each browser's IP address, when it asks for its public address (STUN). If you allowed the relay before this connection started and it is available, and the browsers still haven't connected 3 seconds after the recipient answers, they add the relay. Both then reserve a relay address. Only yours does if the recipient's browser had already connected when your page's request to add the relay reached it. Either way the relay can learn both IP addresses, even if a direct route wins after all.",
        ],
        [
          "The file or secret travels",
          "Nothing of it. Your page reports the route once, as it first opened: direct, STUN, relay or failed. If the route drops and the recipient's page asks again, that it asked, which shows that the connection dropped. If a page's connection to our server drops and the page takes its place back, that it came back, and from which IP address.",
          "A random token for each page, so a page whose connection to our server drops can take its place back. If a page's connection drops without closing, its place, for up to 30 seconds.",
          "The route. If the recipient's page asked again after a dropped route: that a recipient joined or was refused as busy, or, if the sender had just given up, joined and was then refused by the sender, and the size of each new setup message. If a page tried to take its place back: that it did, or was refused.",
          "On the relay route, the encrypted packets, which it forwards and doesn't store. Both IP addresses whenever the browsers have added the relay. If the route drops, each browser can ask for its public address again, and browsers that had added the relay may reserve relay addresses again.",
        ],
        [
          "The recipient confirms delivery",
          "Nothing from the receipt, which goes between the browsers. If the link is opened again, your page refuses it as used. After you choose Send a new file or secret, which clears both the file page and the secret page and opens the file page, your page sends its list of links again, now empty, so our server refuses the link as unknown.",
          "Nothing.",
          'A later refusal, with the reason "used", or "unknown" after you choose Send a new file or secret. That choice itself: that your page now offers no links.',
          "Nothing.",
        ],
        [
          "A page closes",
          "That the page disconnected.",
          "Nothing about that page, within a minute.",
          "That a sender left and how many links it had, or that a recipient left, with the first 6 characters of the link ID.",
          "Nothing.",
        ],
        [
          "Afterwards",
          "Nothing.",
          "Nothing.",
          "Log lines are kept for 14 days, and then AWS deletes them, usually within 72 hours.",
          "No log of the traffic. We turn one on only to fix a fault or stop abuse, for at most 7 days, with connection times, IP addresses and data volumes. While it renews its certificate, it also logs the addresses that reach it on port 80, never browsers', for about five weeks.",
        ],
      ],
    },
  },
  privacy: {
    title: "Privacy",
    lede: "We never get your file or shared secret, its name or the key that unlocks it, unless you type them after one of our Slack commands or put them in a mail to limit@relay.fidant.se. Below is what we see and keep, and for how long.",
    neverHeading: "What we never get",
    never: [
      [
        "Your file",
        "Not the contents, size, type or file name, unless you type them after one of our Slack commands or put them in a mail to limit@relay.fidant.se.",
      ],
      [
        "Your secret",
        "Not a secret you share from the Share a secret page, unless you type it after one of our Slack commands or put it in a mail to limit@relay.fidant.se, and not its length: every shared secret is padded to the same size before it leaves your browser.",
      ],
      [
        "The key",
        "The part of the link that unlocks the file or the shared secret never reaches us, unless you paste the link after one of our Slack commands or into a mail to limit@relay.fidant.se.",
      ],
      [
        "Recipients' names",
        "Not the names you give the people you send to, unless you put them in a mail to limit@relay.fidant.se.",
      ],
    ] as ReadonlyArray<readonly [string, string]>,
    seesHeading: "What our server and the CDN see",
    sees: [
      [
        "Your IP address and browser details",
        "Amazon CloudFront, the content delivery network (CDN) that delivers our pages, sees them, along with which page you open, as with any website. That page's address names the language you chose. Our server sees them when a send or receive page connects to it, and so does AWS's load balancer in front of our server, which decrypts the connection and sees everything our server sees. We use them to show you this page, connect you and limit abuse. The CDN, its firewall and the load balancer have their request logs off, AWS's security analytics included, and our server never writes them to its logs. Our relay doesn't log them either, except while we fix a fault or stop abuse (see below).",
      ],
      [
        "A link ID",
        "Each link has a random ID, like a ticket number, so the right two browsers can find each other. It can't unlock anything. The address of the recipient's page holds it, so the CDN sees it too. Our server forgets it within a minute after the sender's page closes, apart from its first few characters in our log lines. CloudFront's reports of each day's most requested page addresses can list it for 60 days.",
      ],
      [
        "Setup messages",
        "A few small, locked messages that help the two browsers connect. We pass them on and don't keep them. We can't read them.",
      ],
      [
        "The sender's relay choice",
        "Whether the sender allows our relay, for the whole send or for single links, so we only give recipients access to it when the sender does. We forget it within a minute after the sender's page closes, and never write it to our logs.",
      ],
      [
        "How each connection went",
        "The sender's page tells us whether each connection was direct, went through our relay or failed. We write it to our logs, to know how often connections need our relay.",
      ],
      [
        "Why a recipient was turned away",
        "When the sender's page turns a recipient away, it tells us why: the link was already used, another page is connected to it, the sender's page doesn't have that link, or the sender's page ended the attempt. So we can tell that a link was delivered if it is opened again. We write the reason to our logs.",
      ],
      [
        "When each page connects and leaves",
        "We see when each page connects to our server and when it leaves, so we can tell when someone opens a link. Our log lines note when a sender's page registers or changes its links and when it closes, and when a recipient joins or leaves.",
      ],
      [
        "When a transfer's connection drops",
        "If the connection between the two browsers drops during a transfer, the recipient's page asks our server to help them find a route again. So we see that this transfer's connection dropped, and when. Our log notes it as one more line that a recipient joined or was refused, and the sizes of the new setup messages. We don't see why it dropped or how far the transfer had got. If a page's connection to our server drops too, as when a laptop changes network, the page connects again and takes its place in the transfer back. Then we also see that its new IP address belongs to the same transfer. Our log notes that a page took its place back, or was refused.",
      ],
      [
        "A Slack command",
        "If you run one of our Slack commands, Slack tells us that someone in your workspace ran it, and when. It also sends the user, channel and workspace names and IDs, and whatever you typed after the command, which we never use or keep. Only the channel and workspace names, Slack's address for replying there and the time go back to you, inside the reply's link, after the # sign and signed. We keep and log none of it. If you click “Post in #channel” on the page it opens, your browser sends that recipient's link, key included, with a short line before it, straight to Slack, which posts it in the conversation and keeps it. The link never passes through us. That request also tells Slack your IP address and browser details, that it came from fidant.se, and when.",
      ],
    ] as ReadonlyArray<readonly [string, string]>,
    keepHeading: "What we keep",
    keep: "We have no accounts, no database of people or transfers, no cookies and no tracking. Once the sender's page is closed, nothing about you is kept, within 2 minutes at most, apart from the log lines below, a relay log while we fix a fault or stop abuse, our monthly traffic totals, what AWS itself counts and reports, any security analytics logs from our move, and any mail you send to limit@relay.fidant.se, described below. The totals count all traffic in and out of our relay and, until we deleted the box, our old app box, and we keep them for up to 15 months. They name no transfer. But we save a new total every 5 minutes, so on a quiet relay the difference between two totals can show roughly how big one transfer was and when it happened. AWS counts the CDN's and the load balancer's traffic, such as requests and errors, and keeps the counts for up to 15 months. CloudFront's own reports, which no setting turns off, keep for 60 days the 150 most requested page addresses of each day, visitors' countries, browsers, operating systems and devices, and the sites that send the most visitors. None of them holds an IP address. The CDN's firewall has AWS's security analytics off, which AWS turns on by default and which keeps full request logs, with each visitor's IP address and the page's address. Requests to our pages in the minutes of our move to the CDN, on 1 December 2026, may still be in those logs until AWS deletes them after 30 days. CloudFront's plan has also counted each hour how many requests look automated and how many don't. AWS doesn't say how long it keeps those counts, and we don't know yet whether it still counts with security analytics off. What we can see of them holds no IP address, page address or browser details.",
    logFields,
    logRetention:
      "Log lines are kept for 14 days, and then AWS deletes them, usually within 72 hours.",
    relayLog:
      "Our relay, which can carry the locked file when two browsers can't connect directly, keeps no log of the traffic. We turn one on only to fix a fault or stop abuse. The log then records, for each relayed connection, both IP addresses and ports, when the connection started and ended, and how much data passed through. Never names, keys or file data. We turn it off and delete it within 7 days. Separately, while the relay renews its certificate, a few seconds every two months or so, it logs the addresses that reach it on port 80. Those are Let's Encrypt's checks and internet scanners, never browsers, and they are deleted within about five weeks.",
    relayMail:
      "Mail you send to limit@relay.fidant.se goes to Amazon's mail service, Amazon SES, which checks it for spam and viruses and stores it for us in AWS's Stockholm region. SES stores the raw message: your mail address and name as your mail shows them, what you write, any attachment, and the details your mail provider adds, such as the servers it passed through and the network address it used. It isn't end-to-end encrypted, so AWS can read it, and we read it to handle your request. Please don't put a Fidant link, a file name or a secret in your mail. We send no automatic reply. The stored mail is kept until 30 days after it arrives, and Amazon S3 removes it after that. Each mail also sends us an alert with its size, a checksum of it and the time it came, which we keep until we delete it. AWS also keeps counts and sizes of these mails, and when they came, in its own metrics, which it keeps for up to 15 months, and in our bill. They name no one, but on a quiet day they can show roughly how big one mail was and when it came. Your own mail provider keeps a copy too, in your Sent folder.",
    limitsHeading: "What we can't protect you from",
    limits: [
      "Anyone who has the link can open the file. Send each link only to the person it is for.",
      "Your browser runs the code we serve it, from our storage at AWS through its CDN. Different code could read files, and could skip the safety number. The code is public, but browsers can't yet check that what they got matches it.",
      "The other browser sees your IP address, as on a video call. Our server sees both IP addresses, which recipient connects to which sender and when, and how many recipients a sender has. AWS's load balancer in front of our server sees all of this as well, because it decrypts the connection. The CDN sees which pages each IP address loads, including the link ID in the address of a recipient's page. So our server learns who sends to whom, though not what.",
      "Each browser asks our relay for its public address, so the relay sees each IP address and can usually tell which two belong together. The networks on the way, and our relay when the file goes through it, see both IP addresses, when the transfer happens and roughly how big the file is.",
    ],
    limitsLink: ["Every risk, and what Fidant does about it", "/how/protection"] as readonly [
      string,
      string,
    ],
    checkHeading: "Check it yourself",
    check:
      "This page is the short version. How it works explains every step, and every claim here can be checked against the public code.",
    checkLinks: [
      ["How it works, step by step", "/how"],
      ["What is seen and kept at each step", "/how/traces"],
      ["The code on GitHub", "https://github.com/fidant-labs/fidant"],
    ] as ReadonlyArray<readonly [string, string]>,
    contactHeading: "Contact",
    contact:
      "Fidant is an open-source project, and no company or person is responsible for it yet. Questions about privacy and your data go to",
  },
};

export type Messages = typeof en;
/** A text page: each section a heading, paragraphs and an optional [text, href] link. */
export type Section = {
  heading: string;
  body: readonly string[];
  link?: readonly [string, string];
};
export type Sections = ReadonlyArray<Section>;
