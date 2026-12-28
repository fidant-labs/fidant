// English text every page loads, apart from the technical text of /how in en.ts and the text of
// the transfer pages in site-transfer-en.ts and of the info pages in site-info-en.ts. site-sv.ts
// must have the same keys; messages.test.ts checks it.
// Plain strings, or functions for text with numbers or names in it.

import type { InfoText } from "./site-info-en.ts";
import type { TransferText } from "./site-transfer-en.ts";

// The Slack app's rows under "What our server and the CDN see", which /apps/slack and /how/slack
// show too (serverFacts.slack).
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
    send: "Send something securely – Fidant",
    receive: "Receive – Fidant",
    request: "Request a file – Fidant",
    submit: "Submit a file – Fidant",
    privacy: "Privacy – Fidant",
    how: "How it works – Fidant",
    about: "About – Fidant",
    terms: "Terms of use – Fidant",
    security: "Security – Fidant",
    apps: "Apps – Fidant",
    cli: "The CLI – Fidant",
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
  loadFailed: {
    text: "This page couldn't load. The problem may be our site or your connection, so wait a moment and try again.",
    retry: "Try again",
  },
  openTransfer: {
    send: "A file or secret you send is still on its way from this tab.",
    receive: "A transfer to you is still open in this tab.",
    request: "Your request is still open in this tab.",
    submit: "What you submit is still on its way from this tab.",
    back: "Go back to it",
    /** Finished, and still in the tab. */
    done: {
      send: "What you sent is still in this tab.",
      receive: "What you received is still in this tab.",
      request: "What you requested is still in this tab.",
      submit: "What you submitted is still in this tab.",
    },
    clear: "Clear it",
    /** On a page that received something, "Clear it" asks with this first, and becomes "Clear anyway". */
    unsaved: {
      receive: "What you received is lost unless saved.",
      request: "What you requested is lost unless saved.",
    },
    clearAnyway: "Clear anyway",
    cleared: "Transfer cleared.",
  },
  menu: {
    language: "Language",
    theme: "Theme",
    themes: { system: "System", light: "Light", dark: "Dark" },
    label: "Main",
    send: "Send",
    request: "Request",
    secret: "Share a secret",
    how: "How it works",
    privacy: "Privacy",
  },
  landing: {
    title: "Send a file only the recipient can open.",
    lede: "Like handing someone a locked box in person. Your browser encrypts the file before it leaves your computer, and only someone with the link can open it.",
    cta: "Send a file",
    how: "Read how it works",
    noAccount: "No account. No upload.",
    /** What the Request a file page can ask for, before its link. */
    request:
      "A request collects files, texts or choices from one person or a group, such as a lunch order, a poll or a sign-up.",
    requestLink: "Make a request",
    postHeading: "No post office in between",
    post: [
      "Many file services keep your file on a server until someone collects it, like a parcel at the post office.",
      "With Fidant, the box stays with you until the recipient is there to take it, and it is never stored along the way. The key goes separately, in the link you send them.",
    ],
    linkHeading: "The whole trick is in the link",
    linkId:
      "Link ID, like a number on the box. Our server uses it to connect the two browsers. The CDN that delivers our pages sees it too.",
    linkKey:
      "The key to the box. Browsers never send what comes after # to any server when they open the link.",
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
      "If the two browsers can't connect directly, the sender can allow our relay, which works like a courier without the key. If the relay is available, the file then passes through it instead, still encrypted, and the relay sees roughly how big it is. Either way, each browser asks the relay for its public address, so the relay sees both IP addresses and can usually tell that they belong together.",
    caveat:
      "The catch: there is no post office to hold the box, so keep your tab open until it has arrived.",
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
      ["The CLI", "Send a file or a secret from a terminal on your own computer.", "/apps/cli"],
    ] as ReadonlyArray<readonly [string, string, string]>,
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
    /** Alone on a narrow phone, where `about` would wrap. */
    more: "More",
    about: "about how it works",
    direct: {
      label: "Direct connection",
      explain:
        "It goes straight between the two devices. Each side can see the other's internet address, like on a video call.",
      /** Once it has arrived, when all of it is known to have gone directly. */
      noRelay: "It didn't go through our relay.",
      saw: "Each side could see the other's internet address, like on a video call.",
    },
    relay: {
      label: "Through our relay",
      /** Under the relay in the receive page's drawing. Every relay is in Stockholm for now. */
      place: "Relay in Stockholm",
      explain:
        "The two networks couldn't connect directly, which is common on mobile data and office Wi-Fi. So some or all of it goes through our relay in Stockholm. It stays locked the whole way: the relay can't open it and doesn't keep it. The relay sees both devices' internet addresses and at most roughly how much is sent.",
    },
  },
  format: {
    bytes: (n: number) => (n === 1 ? "1 byte" : `${n.toLocaleString("en-US")} bytes`),
    progress: (percent: string, done: string, total: string) => `${percent} · ${done} of ${total}`,
    timeLeft: (duration: string) => `About ${duration} left`,
  },
  footer: {
    label: "Site",
    file: "Send a file",
    tagline: "Files encrypted end to end. Only the link can unlock them.",
    about: "About",
    terms: "Terms",
    security: "Security",
    apps: "Apps",
    source: "Source code",
    agents: "For AI agents",
    license: "Open source, MIT license",
  },
  preview: {
    receiveTitle: "Sent to you with Fidant",
    receiveDescription:
      "Open the link to receive it. It's encrypted the whole way, and the link works only while the sender stays connected.",
    submitTitle: "Someone asked you for a file",
    submitDescription: "Submit it encrypted, straight to their open page.",
  },
  // What our server never gets and what it and the CDN see: the privacy page's lists, which the
  // landing page shows too.
  serverFacts: {
    never: [
      [
        "Your file",
        "Not the contents, size, type or file name, unless you type them after one of our Slack commands or put them in a mail to limit@relay.fidant.se, or paste the link in either place.",
      ],
      [
        "Your secret",
        "Not a secret you share from the send page or its length, unless you type it after one of our Slack commands or put it in a mail to limit@relay.fidant.se, or paste the link in either place. Before it leaves your browser, a shared secret sent alone is padded to the same size as every other, and what is sent together is padded together.",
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
    sees: [
      [
        "Your IP address and browser details",
        "Amazon CloudFront, the content delivery network (CDN) that delivers our pages, sees them, along with which page you open, as with any website. That page's address names the language you chose. Your browser fetches the scripts of the send page, the Request a file page and How it works, the text of How it works, which its pages about the CLI, the traces, the word list and what protects you add to, one text for the pages that send, request or receive a file, one text for the privacy, about, terms, security and apps pages and How it works' page about Slack, and the text of the language you use, from the CDN the first time it needs them. So the CDN also sees when you first open one of those pages inside the app, when you switch language, and which language a recipient's page or a request link's page shows. A text that pages share shows only that you opened one of them, not which, unless the page has a script of its own. Neither the script requests nor the send page's address show whether you send a file or a secret, with two exceptions. The page uses a small script to check large files, and your browser normally keeps it from when the page opened. If it doesn't have it, it fetches the script again when you add more than 4 MiB. Secrets are never that large, so the CDN sees that you add a file. And if you start from our command-line tool, the CLI, with the command fidant browser, the send page opens at an address of its own, /send/file, in Swedish /sv/skicka/fil. No link on our site leads there, so the CDN sees that you send a file, but not which one. Our server sees your IP address and browser details when a page that sends, receives or requests a file connects to it, and so does AWS's load balancer in front of our server, which decrypts the connection and sees everything our server sees. We use them to show you this page, connect you and limit abuse. The CDN, its firewall and the load balancer have their request logs off, AWS's security analytics included, and our server never writes them to its logs. Our relay doesn't log them either, except in a log we turn on only to fix a fault or stop abuse, for at most 7 days (see below).",
      ],
      [
        "A link ID",
        "Each link has a random ID, like a ticket number, so the right two browsers can find each other. It can't unlock anything. The address of the recipient's page holds it, and so does the address of the page where a sender opens a request link, so the CDN sees it too. Our server forgets it within a minute after the sender's page closes, or, for a request link from the Request a file page, when the page waiting on it closes, apart from its first few characters in our log lines. CloudFront's reports of each day's most requested page addresses can list it for 60 days.",
      ],
      [
        "Setup messages",
        "A few small, locked messages that help the two browsers connect. We pass them on and don't keep them. We can't read them, unless you paste the link after one of our Slack commands or into a mail to limit@relay.fidant.se. The sender's public key on the Request a file page isn't locked, and it isn't secret.",
      ],
      [
        "The sender's relay choice",
        "Whether the sender allows our relay, for the whole send or for single links, so we only give recipients access to it when the sender does. We forget it within a minute after the sender's page closes, and never write it to our logs.",
      ],
      [
        "A random value from the sender's page",
        "The sender's page makes a random value and sends it with its links, so it gets them back at once if its connection to our server drops. It shows us that the new connection, and its IP address, belong to the same page. It can't open a file or a secret. We forget it within a minute after the sender's page closes, and never write it to our logs.",
      ],
      [
        "How each connection went",
        "The sender's page tells us whether each connection was direct, went through our relay or failed, if the page can tell. We write it to our logs, to know how often connections need our relay.",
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
        "A request for a file",
        "If you request a file on the Request a file page, our server holds each of your page's requests until a sender connects to its link, for as long as the page is open: for each link, the link ID, a random attempt ID and how many links wait from your IP address. A send link's page waits too, for up to 15 seconds, if its sender leaves before Receive. Our log notes each time a link starts to wait, with the first few characters of the link ID. On a group request, under those same characters, it also shows when each sender's page connects and when each submission comes, so we could count them. If your page stays open after a group link has closed, our server can learn that it has closed, because your page then waits to tell late senders so. The sender's public key passes through our server unencrypted. It is no secret and can't unlock anything. The labels of what you ask for, and your name if you give it, never reach our server: they go to the sender encrypted.",
      ],
      slackFacts.command,
      slackFacts.install,
    ] as ReadonlyArray<readonly [string, string]>,
    // The Slack app's rows of `sees`, which /apps/slack and /how/slack show.
    slack: [slackFacts.command, slackFacts.install] as ReadonlyArray<readonly [string, string]>,
  },
};

/** The text every page loads. */
export type BaseMessages = typeof en;
/** Every page's text, once the transfer and info pages' text has joined it (texts.ts). */
export type Messages = BaseMessages & TransferText & InfoText;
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
