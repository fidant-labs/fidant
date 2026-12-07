// English text every page loads, apart from the technical text of /how in en.ts and the transfer
// pages' text in site-transfer-en.ts. site-sv.ts must have the same keys; messages.test.ts checks it.
// Plain strings, or functions for text with numbers or names in it.

import type { LogFields } from "@fidant/protocol";
import type { TransferText } from "./site-transfer-en.ts";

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
  openTransfer: {
    send: "A file transfer is still open in this tab.",
    secret: "A secret is still being shared from this tab.",
    receive: "A transfer to you is still open in this tab.",
    request: "A request for a file is still open in this tab.",
    submit: "A file you submit is still on its way from this tab.",
    back: "Go back to it",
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
    submitTitle: "Someone asked you for a file",
    submitDescription: "Submit it encrypted, straight to their open page.",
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
        heading: "The CLI",
        body: [
          "fidant sends a file or a secret from a terminal on your own computer, with the same encryption as the send page. The recipient opens the link in their browser as usual.",
        ],
        link: ["The CLI", "/apps/cli"],
      },
    ] as Sections,
  },
  cli: {
    title: "The CLI",
    lede: "Send a file or a secret straight from your terminal, encrypted on your own computer.",
    points: [
      [
        "Send from where you work",
        "fidant send <file> sends a file, and fidant send --secret a secret. A menu lets you add recipients and copy each one's link.",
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
    docsLink: ["Read how the CLI works", "/how/cli"] as readonly [string, string],
  },
  security: {
    title: "Security",
    lede: "How your file is protected, what Fidant doesn't protect against, and how to tell us about a problem.",
    sections: [
      {
        heading: "How the file is protected",
        body: [
          "Your browser encrypts the file with AES-256-GCM before it leaves your computer. The key is in the part of the link after #, which browsers never send to a server when they open the link. A request link from the Request a file page holds no key: the page and its sender each make a key pair and work out the key from them, and only the public keys pass through our server.",
          "The file goes directly between the two browsers. If a network blocks that, the sender can allow our relay. If the relay is available, the file then passes through it instead, still encrypted. Between the two browsers, our server passes on a few small messages. Those that set up the connection are encrypted, so the server can't read them, except the sender's public key on the Request a file page, which isn't secret.",
          "The recipient's browser checks the file's SHA-256 checksum, so a file that was changed or damaged on the way is not saved.",
          "The pages may connect only to our own site and our server's own address. The Send a file page may also connect to 127.0.0.1 on your own computer, for a file the CLI hands it and to tell the CLI when you chose something else instead. The send page may also connect to Slack's hooks.slack.com, which it does only when you click “Post in #channel” on a page opened from one of our Slack commands, to post the link, key included, into the conversation after a line that mentions you.",
        ],
        link: ["How it works, step by step", "/how/overview"],
      },
      {
        heading: "What it doesn't protect against",
        body: [
          "Anyone who gets hold of a link can open the file. Send each link only to the person it is for, over a channel you trust.",
          "The sender's name is typed by the sender and not verified.",
          "On the Request a file page, anyone who has your request link can send you a file of their own. The page accepts the first sender that connects, without asking you, so that sender learns your IP address and that the page is open, whoever it is. A hostile server can take the expected sender's place the same way. The optional key fingerprint is the only way to tell whether the sender is the one you expect. Neither can read the file the expected sender sends.",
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
        heading: "The CLI",
        body: [
          "This page covers the web app. The CLI sends from a terminal with the same encryption. Its own page says what it does differently and what it leaves behind.",
        ],
        link: ["The CLI", "/how/cli"],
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
        "Amazon CloudFront, the content delivery network (CDN) that delivers our pages, sees them, along with which page you open, as with any website. That page's address names the language you chose. Your browser fetches the scripts of the send page and How it works, the text of How it works, which its pages about the CLI, the traces, the word list and what protects you add to, and the text of the language you use, from the CDN the first time it needs them, so the CDN also sees when you first open one of those pages inside the app, when you switch language, and which language a recipient's page shows. Its script requests don't show whether you send a file or a secret. Our server sees your IP address and browser details when a page that sends, receives or requests a file connects to it, and so does AWS's load balancer in front of our server, which decrypts the connection and sees everything our server sees. We use them to show you this page, connect you and limit abuse. The CDN, its firewall and the load balancer have their request logs off, AWS's security analytics included, and our server never writes them to its logs. Our relay doesn't log them either, except while we fix a fault or stop abuse (see below).",
      ],
      [
        "A link ID",
        "Each link has a random ID, like a ticket number, so the right two browsers can find each other. It can't unlock anything. The address of the recipient's page holds it, and so does the address of the page where a sender opens a request link, so the CDN sees it too. Our server forgets it within a minute after the sender's page closes, or, for a request link from the Request a file page, when the page waiting on it closes, apart from its first few characters in our log lines. CloudFront's reports of each day's most requested page addresses can list it for 60 days.",
      ],
      [
        "Setup messages",
        "A few small, locked messages that help the two browsers connect. We pass them on and don't keep them. We can't read them, except the sender's public key on the Request a file page, which isn't locked and isn't secret.",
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
        "A request for a file",
        "If you request a file on the Request a file page, our server holds your page's request until a sender connects to its link, for as long as the page is open: the link ID, a random attempt ID and how many pages wait from your IP address. Our log notes each time the page starts to wait, with the first few characters of the link ID. The sender's public key passes through our server unencrypted. It is no secret and can't unlock anything.",
      ],
      slackFacts.command,
      slackFacts.install,
    ] as ReadonlyArray<readonly [string, string]>,
    keepHeading: "What we keep",
    keep: "We have no accounts, no database of people or transfers, no cookies and no tracking. Once the sender's page is closed, and any Request a file page still waiting for a sender, nothing about you is kept, within 2 minutes at most, apart from the log lines below, a relay log while we fix a fault or stop abuse, our monthly traffic totals, what AWS itself counts and reports, any security analytics logs from our move, and any mail you send to limit@relay.fidant.se, described below. The totals count all traffic in and out of our relay and, until we deleted the box, our old app box, and we keep them for up to 15 months. They name no transfer. But we save a new total every 5 minutes, so on a quiet relay the difference between two totals can show roughly how big one transfer was and when it happened. AWS counts the CDN's and the load balancer's traffic, such as requests and errors, and keeps the counts for up to 15 months. CloudFront's own reports, which no setting turns off, keep for 60 days the 150 most requested page addresses of each day, visitors' countries, browsers, operating systems and devices, and the sites that send the most visitors. None of them holds an IP address. The CDN's firewall has AWS's security analytics off, which AWS turns on by default and which keeps full request logs, with each visitor's IP address and the page's address. Requests to our pages in the minutes of our move to the CDN, on 1 December 2026, may still be in those logs until AWS deletes them after 30 days. CloudFront's plan has also counted each hour how many requests look automated and how many don't. AWS doesn't say how long it keeps those counts, and we don't know yet whether it still counts with security analytics off. What we can see of them holds no IP address, page address or browser details.",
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
      "If you request a file on the Request a file page, anyone who has your request link can send you a file of their own, and the first sender to connect learns your IP address and that your page is open, whoever it is.",
      "Your browser runs the code we serve it, from our storage at AWS through its CDN. We can change that code, and so can AWS, the automated jobs that release our code and set up our AWS services, and GitHub, which runs those jobs. Different code could read files, and could skip the safety number. The code is public, but browsers can't yet check that what they got matches it.",
      "The other browser sees your IP address, as on a video call. Our server sees both IP addresses, which recipient connects to which sender and when, and how many recipients a sender has. AWS's load balancer in front of our server sees all of this as well, because it decrypts the connection. The CDN sees which pages each IP address loads, including the link ID in the address of a recipient's page or of a request link's page. So our server learns who sends to whom, though not what.",
      "Each browser asks our relay for its public address, so the relay sees each IP address and can usually tell which two belong together. The networks on the way, and our relay when the file goes through it, see both IP addresses, when the transfer happens and roughly how big the file is.",
    ],
    limitsLink: ["Every risk, and what Fidant does about it", "/how/risks"] as readonly [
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

/** The text every page loads. */
export type BaseMessages = typeof en;
/** Every page's text, once the transfer pages' has joined it (texts.ts). */
export type Messages = BaseMessages & TransferText;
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
