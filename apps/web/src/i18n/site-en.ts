// English text, apart from the technical text of /how in en.ts. site-sv.ts must have the same keys;
// messages.test.ts checks it.
// Plain strings, or functions for text with numbers or names in it.

import type { ConnectionPath, ErrorCode, LogFields, LoggedRefusal } from "@fidant/protocol";
import type { Role, Stated, What, Where, Who } from "../lib/trace-log.ts";

// Every field a server log line can carry (plus `event`, which names the log line), with what it is
// and why we keep it. Keyed by LogFields, so a new field fails the typecheck until it is described
// here and in site-sv.ts. Event names are typed by LogEvent in @fidant/protocol.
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
 * until it is worded here and in site-sv.ts. Lines get only the fields the model carries: 6-character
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
/** `channel` is set on a card made for a chat's channel, whose name is a label like `#general (2)`, not a person's. */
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

// The Slack app's rows under "What our server and the CDN see", which /apps/slack shows too.
const slackFacts = {
  command: [
    "A Slack command",
    "If you run one of our Slack commands, Slack tells us which Slack user ran it, and when. It also sends the user, channel and workspace names and IDs, and whatever you typed after the command. We never use or keep that text. Only the channel and workspace names, your user ID, Slack's address for replying there and the time go back to you, inside the reply's link, after the # sign and signed. We keep and log none of it. If you click “Post in #channel” on the page it opens, your browser sends the link you created for the channel, key included, straight to Slack, after a line that mentions you and a line saying it works once. Slack posts it in the conversation and keeps it. The link never passes through us. That request also tells Slack your IP address and browser details, that it came from fidant.se, and when.",
  ],
  install: [
    "Adding our Slack app",
    "When someone adds our Slack app to a workspace from fidant.se, Slack sends their browser back to our server with a one-time code, and the browser's history can keep that address. Our server sends the code to Slack once, with our app's own secret, to finish adding the app. Slack answers with a token for the workspace, the workspace's name and ID (and its enterprise's, on Enterprise Grid), the Slack user ID of the person who added the app, the bot user's ID and the app's ID. Our server reads none of it except whether the install worked, and drops all of it at once without using, keeping or logging it: we keep no Slack token. Our log notes only whether the app was added, and when. Slack keeps who added the app to which workspace, and when.",
  ],
} as const;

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
    apps: "Apps – Fidant",
    cli: "The fidant command – Fidant",
    slack: "Slack app – Fidant",
    slackInstalled: "Added to Slack – Fidant",
    slackNotInstalled: "Not added to Slack – Fidant",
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
    lede: "Fidant encrypts the file in your browser before it goes to the person you choose. It is never stored along the way, and only someone with the link can open it.",
    cta: "Send a file",
    how: "Read how it works",
    noAccount: "No account. No upload.",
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
    caveat:
      "The catch: since the file isn't stored along the way, keep your tab open until it has arrived.",
    tryHeading: "Try it on yourself",
    tryBody:
      "Send a file to yourself, open the link on your phone and watch it arrive. It takes about a minute.",
    tryCta: "Send a file to yourself",
    trySecret: "Or share a secret",
    appsHeading: "Also from Slack and your terminal",
    apps: [
      [
        "Slack",
        "Stop leaving passwords in Slack: share them from any conversation with a link that works once.",
        "/apps/slack",
      ],
      [
        "The fidant command",
        "Send a file or a secret from a terminal on your own computer.",
        "/apps/cli",
      ],
    ] as ReadonlyArray<readonly [string, string, string]>,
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
        ],
      },
      secret: {
        heading: "A secret is sent like a file",
        body: [
          "Share a secret sends up to 10,000 characters, such as a password, locked in your browser like a file.",
          "The recipient's page shows it as text. It never becomes a download.",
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
          "The file isn't stored along the way, so your page must stay open until they have it.",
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
          "Then the sender can allow our relay. If the relay is available, the file goes through it instead, still locked.",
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
    overview: "Overview",
    next: "Next",
    previous: "Previous",
    /** The link at the end of a step to the Details page that goes deeper. */
    readMoreIn: (title: string) => `Read more: ${title}`,
    pages: "Previous and next page",
    /** The side menu: its label, its four groups and the names of the pages in the first. */
    menu: {
      label: "Documentation",
      start: "Get started",
      apps: "Apps",
      depth: "How it works",
      details: "Details",
      intro: "Introduction",
      use: "How to use",
      slack: "Slack",
      cli: "CLI",
    },
    /** /how: what Fidant is, for someone who has just heard of it. */
    intro: {
      title: "What Fidant is",
      lede: "Fidant sends a file or a secret from your browser straight to the person you choose, encrypted the whole way. No account, and nothing is uploaded.",
      sections: [
        {
          id: "direct",
          heading: "Straight from you to them",
          body: [
            "The file goes from your browser to the recipient's browser. It isn't stored along the way, not by us and not by anyone else.",
          ],
        },
        {
          id: "link",
          heading: "Only the link opens it",
          body: [
            "Your browser encrypts the file before it leaves your computer. The key is in the link you share, after the # sign, and browsers never send that part to any server when they open the link.",
          ],
        },
        {
          id: "for",
          heading: "For what shouldn't linger in email or chat",
          body: [
            "Contracts, ID documents, passwords, API keys: anything that shouldn't sit in someone's email or a chat history for years.",
          ],
        },
        {
          id: "know",
          heading: "Good to know",
          body: [
            "Since nothing is stored, keep your tab open until the file has arrived. Each recipient gets their own link, which works once.",
            "Fidant is an open-source proof of concept, with no ads, no accounts and no tracking. Anyone can read the code.",
          ],
        },
      ],
      send: "Send a file",
      secret: "Share a secret",
    },
    /** The Details pages (DETAILS in how/step-list.ts): the full technical text behind the steps. */
    detailPages: {
      recipients: {
        title: "Links and recipients",
        lede: "What a link is made of, what sees which part of it, and when a link can be opened again or is used up.",
      },
      keys: {
        title: "Keys and encryption",
        lede: "The two keys made from the link, what each one locks, and how every piece of the file is encrypted and checked.",
      },
      architecture: {
        title: "Architecture",
        lede: "The parts Fidant is made of, where each runs, and what each one stores.",
      },
      "sharing-secrets": {
        title: "Shared secrets",
        lede: "How Share a secret sends a password or other text, how the recipient's page shows it, and what our servers and AWS can see.",
      },
    },
    /** /how/slack and /how/cli: how the apps work, with the apps' own pages at /apps. */
    docs: {
      slack: {
        title: "Fidant in Slack",
        lede: "How the Slack app's commands work, and what Slack and we see when you use them.",
      },
      cli: {
        title: "The fidant command",
        lede: "fidant sends a file or a secret from a terminal on your own computer, with the same code as the send page. This page covers what it does differently from the web app and what it leaves behind.",
      },
    },
    /** /how/use: the short version, for someone who just wants to send something. */
    use: {
      title: "How to use Fidant",
      lede: "Send a file or a secret in three steps. No account, and nothing is uploaded.",
      sections: [
        {
          id: "choose",
          heading: "Choose a file or write a secret",
          body: [
            "Open Send a file and choose a file, or Share a secret and type the text. It stays on your computer and is encrypted in your browser.",
          ],
        },
        {
          id: "recipients",
          heading: "Add who it's for",
          body: [
            "Add each person you are sending to. Each one gets their own link, which works once.",
          ],
        },
        {
          id: "share",
          heading: "Share the link, and keep the tab open",
          body: [
            "Send each link yourself, for example by email or chat, and only to the person it is for: anyone with the link can open it.",
            "When they open it, the file goes straight from your browser to theirs. It isn't stored along the way, so keep your tab open until it has arrived.",
          ],
        },
        {
          id: "receive",
          heading: "Receiving",
          body: [
            "Open the link you were sent. The sender's tab must still be open. Your browser unlocks the file with the key in the link and checks that it arrived intact.",
          ],
        },
      ],
    },
    copyLink: "Copy link to this part",
    copied: "Link copied",
    copyFailed: "Couldn't copy the link. Copy it from the address bar instead.",
    /** Short names for the steps in the side menu. */
    nav: {
      stays: "File",
      secret: "Secret",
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
    lede: "Choose a file, then add each person you want to send it to. Your file goes from this browser to them, encrypted, and is never uploaded or stored along the way.",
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
    ask: (name: string, channel?: string) =>
      `${LinkOf(name, channel)} was opened but couldn't connect directly. It is waiting for you to allow our relay.`,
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
      tooBig: "This file is too big to send. Fidant sends files up to 4 PiB.",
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
      ask: (name: string, channel?: string) =>
        `Ask ${channel ? `whoever opened it in ${channel}` : name} to read the number on their screen. Does it match?`,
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
      limit: (times: number, channel?: string) =>
        `The check failed ${times} times, so this link no longer works. Someone may be trying to get between you. ${channel ? `Create a new link for ${channel}.` : "Add the recipient again for a new link."}`,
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
      declined: (name: string, channel?: string) =>
        `${LinkOf(name, channel)} was opened and the file was declined. The link still works.`,
      receiving: (name: string, channel?: string) => `Sending through ${linkOf(name, channel)}`,
      delivered: (name: string, channel?: string) => `Delivered through ${linkOf(name, channel)}`,
      interrupted: (name: string, channel?: string) =>
        `The transfer through ${linkOf(name, channel)} was interrupted. The link can be opened again to retry.`,
      failed: (name: string, channel?: string) =>
        `The file didn't arrive intact through ${linkOf(name, channel)}. The link can be opened again to retry.`,
      senderOutdated: (name: string, channel?: string) =>
        `${LinkOf(name, channel)} was opened on a newer version of Fidant. To send through a new link, reload this page and ${channel ? "create the link again" : `add ${name} again`}. Reloading clears every link on this page.`,
      recipientOutdated: (name: string, channel?: string) =>
        `${LinkOf(name, channel)} was opened on an older version of Fidant. Nothing is wrong with the file. Ask ${channel ? `whoever opened it in ${channel}` : "them"} to reload that page.`,
    },
    noConnect: (name: string, channel?: string) =>
      `${LinkOf(name, channel)} was opened but couldn't connect to your computer. The link still works if they try again.`,
    noRelay: (name: string, channel?: string) =>
      `${LinkOf(name, channel)} was opened but couldn't connect directly, and our relay isn't available right now. The link still works if they try again.`,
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
      title: (kind: Kind, channel: string) =>
        kind === "file" ? `Send a file in ${channel}` : `Share a secret in ${channel}`,
      heading: (channel: string) => `Post it in ${channel}`,
      lede: (kind: Kind, channel: string) =>
        `Each link goes to ${channel}, and only the first person who opens it gets ${items[kind].the}. Create one link for each person who should get it.`,
      create: (channel: string) => `Create a link for ${channel}`,
      closed:
        "Slack takes no more posts from this command, so name each recipient and send them their link.",
      linksLede: (channel: string) =>
        `Post each link in ${channel}, or copy it. Keep this page open until everyone has it.`,
      unposted: "Not posted yet",
      waiting: (channel: string) => `Waiting for someone in ${channel} to open it`,
      opened: (channel: string) => `Opened in ${channel}`,
      checking: (channel: string) => `Opened in ${channel}. Compare the safety number.`,
      /** `time` is the local time, as 14:32. */
      posted: (channel: string, time: string) => `Posted in ${channel} at ${time}`,
      /** After a mention of the sender, on the post's first line. */
      lead: (kind: Kind): string =>
        kind === "file" ? "shared a file with Fidant:" : "shared a secret with Fidant:",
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
      `Sent from ${from ? `${from}'s` : "the sender's"} computer to yours. Encrypted, and never stored along the way.`,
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
        body: "Nothing is wrong with the file. Ask the sender to reload their Fidant page, or upgrade the fidant command (brew upgrade fidant, or git pull in a checkout), and send you a new link.",
      },
    },
  },
  secret: {
    lede: "Paste a password, an API key or another short secret. It goes from this browser to the people you choose, encrypted, and is never uploaded or stored along the way.",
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
      declined: (name: string, channel?: string) =>
        `${LinkOf(name, channel)} was opened and the secret was declined. The link still works.`,
      failed: (name: string, channel?: string) =>
        `The secret didn't arrive intact through ${linkOf(name, channel)}. The link can be opened again to retry.`,
      recipientOutdated: (name: string, channel?: string) =>
        `${LinkOf(name, channel)} was opened on an older version of Fidant. Nothing is wrong with the secret. Ask ${channel ? `whoever opened it in ${channel}` : "them"} to reload that page.`,
    },
    unsendable: (name: string, channel?: string) =>
      `The secret wasn't sent through ${linkOf(name, channel)}, because its length would have shown on this connection. The link still works.`,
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
    tagline: "Files encrypted end to end. Only the link can unlock them.",
    about: "About",
    terms: "Terms",
    security: "Security",
    apps: "Apps",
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
    lede: "Fidant sends a file from your computer to someone else's, encrypted end to end.",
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
          "Files go from the sender's computer to the recipient's browser, encrypted the whole way. We never have the key, unless you paste the link after one of our Slack commands or into a mail to limit@relay.fidant.se, and we never keep it (except in such a mail, until 30 days after it arrives, after which Amazon S3 removes it), so we can't recover, delete or check your files for you. Only send files you have the right to share, and only to people you mean to share them with.",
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
  apps: {
    title: "Apps",
    lede: "Besides fidant.se in your browser, you can start a send from Slack or send from a terminal on your own computer.",
    sections: [
      {
        heading: "Slack",
        body: [
          "Share a secret or send a file from a Slack conversation, without pasting it into Slack. Three commands open Share a secret or Send a file, and the reply only you see links to the page. Add the app to your workspace from its page.",
        ],
        link: ["Fidant in Slack", "/apps/slack"],
      },
      {
        heading: "The fidant command",
        body: [
          "fidant sends a file or a secret from a terminal on your own computer, with the same encryption as the send page. The recipient opens the link in their browser as usual.",
        ],
        link: ["The fidant command", "/apps/cli"],
      },
    ] as Sections,
  },
  cli: {
    title: "The fidant command",
    lede: "Send a file or a secret straight from your terminal, encrypted on your own computer.",
    points: [
      [
        "Send from where you work",
        "fidant <file> sends a file, and fidant --secret a secret. A menu lets you add recipients and copy each one's link.",
      ],
      [
        "The same links as the web app",
        "It runs the same code as Send a file, with the same links, keys and encryption. Recipients open their link in the browser as usual.",
      ],
      [
        "Made for scripts too",
        "With --print-links it prints the links instead of opening the menu, so a script can pass them on.",
      ],
    ] as ReadonlyArray<readonly [string, string]>,
    installHeading: "Install it with Homebrew",
    install: "brew install fidant-labs/tap/fidant",
    docsLink: ["Read how the command works", "/how/cli"] as readonly [string, string],
  },
  security: {
    title: "Security",
    lede: "How your file is protected, what Fidant doesn't protect against, and how to tell us about a problem.",
    sections: [
      {
        heading: "How the file is protected",
        body: [
          "Your browser encrypts the file with AES-256-GCM before it leaves your computer. The key is in the part of the link after #, which browsers never send to a server when they open the link.",
          "The file goes directly between the two browsers. If a network blocks that, the sender can allow our relay. If the relay is available, the file then passes through it instead, still encrypted. Between the two browsers, our server passes on a few small messages. Those that set up the connection are encrypted, so the server can't read them.",
          "The recipient's browser checks the file's SHA-256 checksum, so a file that was changed or damaged on the way is not saved.",
          "The pages may connect only to our own site and our server's own address. The Send a file page may also connect to 127.0.0.1 on your own computer, for a file the fidant command hands it and to tell the command when you chose something else instead. The send page may also connect to Slack's hooks.slack.com, which it does only when you click “Post in #channel” on a page opened from one of our Slack commands, to post the link, key included, into the conversation after a line that mentions you.",
        ],
        link: ["How it works, step by step", "/how/overview"],
      },
      {
        heading: "What it doesn't protect against",
        body: [
          "Anyone who gets hold of a link can open the file. Send each link only to the person it is for, over a channel you trust.",
          "The sender's name is typed by the sender and not verified.",
          "The two browsers see each other's IP address, the same as on a video call. Each browser asks our relay for its public address, so the relay sees both IP addresses and can usually tell that they belong together, even when the file goes directly. When the file goes through the relay, it also sees roughly how big the file is.",
          "Your browser runs the code we serve it, from our storage at AWS through its CDN. We can change that code, and so can AWS, the automated jobs that release our code and set up our AWS services, and GitHub, which runs those jobs. Different code could read files, and could skip the safety number. The code is public, but browsers can't yet check that what they got matches it.",
          "A computer that is already compromised can read the file before it is encrypted or after it is unlocked.",
          "Fidant has not been independently audited yet.",
          "You can run a command on your own computer that builds the code in the production branch on GitHub, which fidant.se is released from, and asks fidant.se for the same files. It shows that, at the addresses it asked for and at that moment, fidant.se answered with the same file contents. It doesn't show what other visitors or browsers get, other addresses, the headers sent with the files, or our server, and it doesn't show that the code is safe. The command runs that code on your computer and relies on GitHub's answer for which version fidant.se runs.",
        ],
        link: [
          "How to check what fidant.se serves",
          "https://github.com/fidant-labs/fidant/blob/main/docs/how-fidant-works.md#checking-what-fidantse-serves",
        ],
      },
      {
        heading: "The fidant command",
        body: [
          "This page covers the web app. The fidant command sends from a terminal with the same encryption. Its own page says what it does differently and what it leaves behind.",
        ],
        link: ["The fidant command", "/how/cli"],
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
  slack: {
    eyebrow: "Fidant for Slack",
    title: "Stop leaving passwords in Slack.",
    lede: "A password pasted into Slack stays in its history, search and exports, on paid plans by default for the life of the workspace. Fidant posts a link that works once instead, and the password goes from your browser to theirs, encrypted the whole way.",
    approval:
      "Slack will show “App not approved by Slack” because Fidant isn't in Slack's directory.",
    leavesHeading: "What a password leaves behind",
    pastedHeading: "Pasted into Slack",
    pasted: [
      "Stays in history and search for as long as Slack keeps messages.",
      "Can end up in exports, and in any app that can read the channel.",
      "Turns up when someone who took over an account searches for passwords.",
      "Travels through Slack's servers to every device that shows it.",
    ],
    fidantHeading: "Sent with Fidant",
    fidant: [
      "Leaves a link that opens nothing once it has delivered, or once you close the page.",
      "Exports and apps get only that link.",
      "With the safety number, on by default, nothing goes until you both confirm that the number they read you matches yours.",
      "Goes from your browser to theirs, encrypted, without passing through Slack.",
    ],
    leavesNote:
      "On paid plans, Slack keeps messages for the life of the workspace unless an admin sets a shorter retention, and on the free plan for a year. Owners and admins can export public channels on every plan, and private channels and DMs too on Business+ and Enterprise. Searching chat for passwords is attack technique T1552.008 in MITRE ATT&CK.",
    incidentHeading: "One hacked account leaked Disney's Slack",
    incidentFigure: "1.1 TB",
    incident:
      "of Disney's Slack data, from thousands of channels, was downloaded in 2024 through one employee's account, after malware on their personal computer gave the attacker its login. He published it, and Disney then decided to move most of its business off Slack.",
    sourcesLabel: "Sources:",
    sources: [
      [
        "Slack on retention",
        "https://slack.com/help/articles/203457187-Customize-message-and-file-retention-policies",
      ],
      ["Slack on exports", "https://slack.com/help/articles/201658943-Export-your-workspace-data"],
      ["MITRE ATT&CK T1552.008", "https://attack.mitre.org/techniques/T1552/008/"],
      [
        "US Department of Justice",
        "https://www.justice.gov/usao-cdca/pr/santa-clarita-man-agrees-plead-guilty-hacking-disney-employees-computer-downloading",
      ],
      ["Fortune", "https://fortune.com/2024/09/20/disney-slack-data-breach-nullbulge/"],
    ] as ReadonlyArray<readonly [string, string]>,
    stepsHeading: "How it works",
    steps: [
      [
        "Type /fidant",
        "In any conversation. Slack shows the reply only to you, with a link to the page.",
      ],
      [
        "Write the secret on the page",
        "Or pick a file, with /fidant-file. Then post a link that works once with “Post in #channel”, or copy it. The post names you.",
      ],
      [
        "Compare the safety number",
        "The recipient opens the link and reads you their number on a call or in person. It is on by default, and nothing goes until you both confirm it matches.",
      ],
    ] as ReadonlyArray<readonly [string, string]>,
    commandsHeading: "Three commands",
    commands: [
      ["/fidant", "opens Share a secret, for a password, a key or any other secret"],
      ["/fidant-secret", "does the same"],
      ["/fidant-file", "opens Send a file"],
    ] as ReadonlyArray<readonly [string, string]>,
    warning: "Never type a secret, a file name or a link after the command: Slack sends it to us.",
    adminHeading: "For the admin who adds it",
    admin: [
      [
        "It can't read your messages",
        "It asks Slack only for its commands, and we keep no Slack token.",
      ],
      [
        "Nothing to roll out",
        "No accounts, for your team or for the people they send to. They need only the link.",
      ],
      [
        "Open source",
        "The code of the pages, the server and the Slack app is public under the MIT license, for your security team to review.",
      ],
    ] as ReadonlyArray<readonly [string, string]>,
    securityLink: ["How Fidant is secured, on the security page", "/security"] as readonly [
      string,
      string,
    ],
    seesHeading: "What Slack and we see",
    sees: [slackFacts.command, slackFacts.install] as ReadonlyArray<readonly [string, string]>,
    addHeading: "Add Fidant to your workspace",
    addBody:
      "Then your team can type /fidant in any conversation. Fidant is unlisted: it isn't in the Slack Marketplace.",
    privacyLink: ["What we see and keep, on the privacy page", "/privacy"] as readonly [
      string,
      string,
    ],
    add: "Add to Slack",
    docsLink: ["Read how Fidant works in Slack", "/how/slack"] as readonly [string, string],
  },
  slackInstalled: {
    title: "Fidant was added to Slack",
    lede: "Type /fidant in any conversation in that workspace to share a secret, or /fidant-file to send a file.",
    body: [
      "Slack shows the reply only to you, with a link to the page. Never type a secret, a file name or a link after the command: Slack sends it to us.",
    ],
  },
  slackNotInstalled: {
    title: "Fidant was not added to Slack",
    lede: "Adding the app was cancelled, or it didn't finish.",
    added: "If /fidant already answers in your workspace, Fidant was added after all.",
    again: "Try again",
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
        "Not the names you give the people you send to, unless you type them after one of our Slack commands or put them in a mail to limit@relay.fidant.se.",
      ],
    ] as ReadonlyArray<readonly [string, string]>,
    seesHeading: "What our server and the CDN see",
    sees: [
      [
        "Your IP address and browser details",
        "Amazon CloudFront, the content delivery network (CDN) that delivers our pages, sees them, along with which page you open, as with any website. That page's address names the language you chose. Your browser fetches the scripts of the send page and How it works, the text of How it works, of the page about the fidant command and of the traces page, and the text of the language you use, from the CDN the first time it needs them, so the CDN also sees when you first open one of those pages inside the app, when you switch language, and which language a recipient's page shows. Its script requests don't show whether you send a file or a secret. Our server sees your IP address and browser details when a send or receive page connects to it, and so does AWS's load balancer in front of our server, which decrypts the connection and sees everything our server sees. We use them to show you this page, connect you and limit abuse. The CDN, its firewall and the load balancer have their request logs off, AWS's security analytics included, and our server never writes them to its logs. Our relay doesn't log them either, except while we fix a fault or stop abuse (see below).",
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
      slackFacts.command,
      slackFacts.install,
    ] as ReadonlyArray<readonly [string, string]>,
    keepHeading: "What we keep",
    keep: "We have no accounts, no database of people or transfers, no cookies and no tracking. Once the sender's page is closed, nothing about you is kept, within 2 minutes at most, apart from the log lines below, a relay log while we fix a fault or stop abuse, our monthly traffic totals, what AWS itself counts and reports, any security analytics logs from our move, and any mail you send to limit@relay.fidant.se, described below. The totals count all traffic in and out of our relay and, until we deleted the box, our old app box, and we keep them for up to 15 months. They name no transfer. But we save a new total every 5 minutes, so on a quiet relay the difference between two totals can show roughly how big one transfer was and when it happened. AWS counts the CDN's and the load balancer's traffic, such as requests and errors, and keeps the counts for up to 15 months. CloudFront's own reports, which no setting turns off, keep for 60 days the 150 most requested page addresses of each day, visitors' countries, browsers, operating systems and devices, and the sites that send the most visitors. None of them holds an IP address. The CDN's firewall has AWS's security analytics off, which AWS turns on by default and which keeps full request logs, with each visitor's IP address and the page's address. Requests to our pages in the minutes of our move to the CDN, on 1 December 2026, may still be in those logs until AWS deletes them after 30 days. CloudFront's plan has also counted each hour how many requests look automated and how many don't. AWS doesn't say how long it keeps those counts, and we don't know yet whether it still counts with security analytics off. What we can see of them holds no IP address, page address or browser details.",
    logFields,
    logRetention:
      "Log lines are kept for 14 days, and then AWS deletes them, usually within 72 hours.",
    relayLog:
      "Our relay, which can carry the locked file when two browsers can't connect directly, keeps no log of the traffic. We turn one on only to fix a fault or stop abuse. The log then records, for each relayed connection, both IP addresses and ports, when the connection started and ended, and how much data passed through. Never names, keys or file data. We turn it off and delete it within 7 days. Separately, while the relay renews its certificate, a few seconds every two months or so, it logs the addresses that reach it on port 80. Those are Let's Encrypt's checks and internet scanners, never the browsers in a transfer, and they are deleted within about five weeks.",
    relayMail:
      "Mail you send to limit@relay.fidant.se goes to Amazon's mail service, Amazon SES, which checks it for spam and viruses and stores it for us in AWS's Stockholm region. SES stores the raw message: your mail address and name as your mail shows them, what you write, any attachment, and the details your mail provider adds, such as the servers it passed through and the network address it used. It isn't end-to-end encrypted, so AWS can read it, and so can the automated jobs that set up our AWS services, through what they set up. We read it to handle your request. Please don't put a Fidant link, a file name or a secret in your mail. We send no automatic reply. The stored mail is kept until 30 days after it arrives, and Amazon S3 removes it after that. Each mail also sends us an alert with its size, a checksum of it and the time it came, which we keep until we delete it. AWS also keeps counts and sizes of these mails, and when they came, in its own metrics, which it keeps for up to 15 months, and in our bill. They name no one, but on a quiet day they can show roughly how big one mail was and when it came. Your own mail provider keeps a copy too, in your Sent folder.",
    limitsHeading: "What we can't protect you from",
    limits: [
      "Anyone who has the link can open the file. Send each link only to the person it is for.",
      "Your browser runs the code we serve it, from our storage at AWS through its CDN. We can change that code, and so can AWS, the automated jobs that release our code and set up our AWS services, and GitHub, which runs those jobs. Different code could read files, and could skip the safety number. The code is public, but browsers can't yet check that what they got matches it.",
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
      ["How it works, step by step", "/how/overview"],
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
  /** A plain list, shown before `body`. */
  items?: readonly string[];
  /** A sub-heading for each paragraph of `body` that starts a new part, "" for one that goes on. Not in the menu. */
  subheads?: readonly string[];
  link?: readonly [string, string];
};
export type Sections = ReadonlyArray<Section>;
