// The text of the info pages: about, terms, security, apps, the CLI's and the Slack app's short
// pages, and privacy. /how/slack shows the Slack app's text too. One file for all of them, so
// fetching it doesn't tell which one opened. site-info-sv.ts must have the same keys;
// messages.test.ts checks it.

import type { LogFields } from "@fidant/protocol";
import type { Sections } from "./site-en.ts";

// Every field a server log line can carry (plus `event`, which names the log line), with what it is
// and why we keep it. Keyed by LogFields, so a new field fails the typecheck until it is described
// here and in site-info-sv.ts. Event names are typed by LogEvent in @fidant/protocol.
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
    "whether each connection was direct, went through our relay or failed, if the sender's page can tell",
    "To know how often connections need our relay, which tells us how big it must be.",
  ],
  port: [
    "where on its machine the server can be reached (its port number)",
    "To confirm the server started where it should.",
  ],
  relay: [
    "which of our relays a line about a relay's certificate is for",
    "To know which relay to look at. It never says that a transfer used the relay.",
  ],
  keySha256: [
    "a hash of the public key in our relay's certificate, when our server starts and when that key changes",
    "To see if someone else answered in our relay's place, and when. It is not the key to a file.",
  ],
  returned: [
    "that our relay's certificate went back to a key it had before",
    "To warn us, because someone else may have stood in for our relay for a while.",
  ],
  daysLeft: [
    "how many days our relay's certificate has left, about once a day",
    "To warn us in time if it isn't renewed, because the relay stops working when it expires.",
  ],
};

export const info = {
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
          "Files go from the sender's device to the recipient's device, encrypted the whole way. We never have the key, unless you paste the link after one of our Slack commands or into a mail to us, and we never keep it (except in such a mail), so we can't recover, delete or check your files for you. Only send files you have the right to share, and only to people you mean to share them with.",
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
    lede: "Besides fidant.se in your browser, you can start a send from Slack, or send and receive in a terminal on your own computer.",
    sections: [
      {
        heading: "Slack",
        body: [
          "Share a secret or send a file from a Slack conversation, without pasting it into Slack. Three commands open the send page, ready for a secret or a file, and the reply only you see links to the page. Add the app to your workspace from its page.",
        ],
        link: ["Fidant in Slack", "/apps/slack"],
      },
      {
        heading: "The CLI",
        body: [
          "fidant sends and receives files and secrets in a terminal on your own computer, with the same encryption as the web app. Recipients can open a link in their browser or in the CLI.",
        ],
        link: ["The CLI", "/apps/cli"],
      },
    ] as Sections,
  },
  cli: {
    title: "The CLI",
    lede: "Send and receive files and secrets straight in your terminal, encrypted the whole way.",
    points: [
      [
        "Send from where you work",
        "fidant send <file>... sends files, fidant send --secret a secret, or several of each at once. A menu lets you add recipients and copy each one's link.",
      ],
      [
        "The same links as the web app",
        "It runs the same code as the send page, with the same links, keys and encryption. Recipients open their link in the browser as usual, or in the CLI.",
      ],
      [
        "Receive without a browser",
        "fidant receive asks for the link you got and saves the files in a folder you choose. It shows secrets only in a terminal when you name no folder. Otherwise it saves them: a single one as secret.txt, several as secret-1.txt, secret-2.txt and so on. The link holds the key, so paste it at the prompt or pipe it in: pbpaste | fidant receive.",
      ],
      [
        "Made for scripts too",
        "With --print-links it prints the links instead of opening the menu, so a script can pass them on.",
      ],
      [
        "Ask for a file",
        "fidant request prints a request link and saves the file someone sends to it in a folder you choose. With --group, many people can send files on the same link.",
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
          "The file goes directly between the two browsers. If a network blocks that, the sender can allow our relay. If the relay is available, the file then passes through it instead, still encrypted. Between the two browsers, our server passes on a few small messages. Those that set up the connection are encrypted, so the server can't read them, unless you paste the link after one of our Slack commands or into a mail to us. On the Request a file page, the sender's public key passes unencrypted, but it isn't secret.",
          "The recipient's browser checks the file's SHA-256 checksum, so a file that was changed or damaged on the way is not saved.",
          "The pages may connect only to our own site and our server's own address. The send page, opened at the address the CLI opens, may also connect to 127.0.0.1 on your own computer, for a file the CLI hands it and to tell the CLI when you chose something else instead. The send page may also connect to Slack's hooks.slack.com, which it does only when you click “Post in #channel” on a page opened from one of our Slack commands, to post the link, key included, into the conversation after a line that mentions you.",
        ],
        link: ["How it works, step by step", "/how/overview"],
      },
      {
        heading: "What it doesn't protect against",
        body: [
          "Anyone who gets hold of a link can open the file. Send each link only to the person it is for, over a channel you trust.",
          "The sender's name is typed by the sender and not verified, and neither is the name someone gives when they request something.",
          "On the Request a file page, anyone who has your request link can send you a file of their own. The page accepts every sender that connects, without asking you, until it takes a reply or, on a link for one person, until 5 connections have ended, so each of them learns your IP address, that the page is open, the labels and options of what you asked for and any name you gave, whoever it is. A hostile server can take the expected sender's place the same way. The optional key fingerprint, or the safety number on a link that asks for one, is the only way to tell whether the sender is the one you expect. Neither can read the file the expected sender sends. The page takes the first reply with up to 32 MiB of files without asking you, from whoever sends it, unless you pasted a key fingerprint before the sender replied and it doesn't match, or the link asks for a safety number you haven't confirmed and no pasted fingerprint matches, and keeps it in the tab until you press Download. A group request, which collects texts, choices and files from anyone with the link, has no fingerprint: anyone with the link can submit as often as they like, and every sender that connects while the link collects learns the same, each time.",
          "The two browsers see each other's IP address, the same as on a video call. Each browser asks our relay for its public address, so the relay sees both IP addresses and can usually tell that they belong together, even when the file goes directly. When the file goes through the relay, it also sees roughly how big the file is.",
          "Your browser runs the code we serve it, from our storage at AWS through its CDN. We can change that code, and so can AWS, the automated jobs that release our code and set up our AWS services, and GitHub, which runs those jobs. Different code could read files, and could skip the safety number. The code is public, but browsers can't yet check that what they got matches it.",
          "A computer that is already compromised can read the file before it is encrypted or after it is unlocked.",
          "Fidant has not been independently audited yet.",
          "You can run a command on your own computer that builds the code in the production branch on GitHub, which fidant.se is released from, and asks fidant.se for the same files. It shows that, at the addresses it asked for and at that moment, fidant.se answered with the same file contents and security headers. It doesn't show what other visitors or browsers get, other addresses, other headers, or our server, and it doesn't show that the code is safe. The command runs that code on your computer and relies on GitHub's answer for which version fidant.se runs.",
          "Our releases normally come with a signed list of their files, and a public log that we can't change holds each list's fingerprint. You can compare what fidant.se serves with the list without building our code. Some releases may lack a list.",
        ],
        link: [
          "How to check what fidant.se serves",
          "https://github.com/fidant-labs/fidant/blob/main/docs/how-fidant-works/the-web-app-and-the-server.md#checking-what-fidantse-serves",
        ],
      },
      {
        heading: "The CLI",
        body: [
          "This page covers the web app. The CLI sends and receives in a terminal with the same encryption. Its own page says what it does differently and what it leaves behind.",
          "fidant send, submit, receive and request run code installed on your computer, not code from our site. If both of you use them, the encryption doesn't depend on what fidant.se serves. If you need the most protection, we recommend that you both use them. You still have to trust our code and the packages it uses, which reach you through GitHub, Homebrew and npm.",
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
      "While it still works, anyone who can read the channel, an app included, could open it first.",
      "The safety number, on by default, holds the secret back until whoever opened the link reads you their number and you both confirm, so confirm only with the person you meant it for.",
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
      ["/fidant", "opens the send page for a secret: a password, a key or any other secret"],
      ["/fidant-secret", "does the same"],
      ["/fidant-file", "opens the send page for a file"],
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
    lede: "We never get your file or shared secret, its name or the key that unlocks it, unless you type them after one of our Slack commands or put them in a mail to us, or paste the link in either place. Below is what we see and keep, and for how long.",
    neverHeading: "What we never get",
    seesHeading: "What our server and the CDN see",
    countries:
      "Our server and our relay are in Stockholm. Our pages come from Amazon CloudFront, which has servers all over the world and usually answers from one near you. We haven't limited it to the EU. So your IP address, your browser details and the address of the page you open can be handled outside the EU, even if you are in the EU.",
    keepHeading: "What we keep",
    keep: "We have no accounts, no database of people or transfers, no cookies and no tracking. Once the sender's page is closed, and any Request a file page still waiting for a sender, nothing about you is kept, within 2 minutes at most, apart from your IP address in our relay's memory, for up to 10 minutes, if a reserved address there isn't released (see below), the log lines below, a relay log for at most 7 days if we turn one on to fix a fault or stop abuse, our monthly traffic totals, our count of refused connections, what AWS itself counts and reports, any security analytics logs from our move, and any mail you send to limit@relay.fidant.se or privacy@fidant.se, described below. The totals count all traffic in and out of our relay and, until we deleted the box, our old app box, and we keep them for up to 15 months. They name no transfer. But we save a new total every 5 minutes, so on a quiet relay the difference between two totals can show roughly how big one transfer was and when it happened. AWS counts the CDN's and the load balancer's traffic, such as requests and errors, and keeps the counts for up to 15 months. We also keep the number of connections our server refused because it was full, for up to 15 months. We get an email when that happens and when the server nears its limits, and we keep those emails until we delete them. The number and the emails name no one. CloudFront's own reports, which no setting turns off, keep for 60 days the 150 most requested page addresses of each day, visitors' countries, browsers, operating systems and devices, and the sites that send the most visitors. None of them holds an IP address. The CDN's firewall has AWS's security analytics off, which AWS turns on by default and which keeps full request logs, with each visitor's IP address and the page's address. Requests to our pages in the minutes of our move to the CDN, on 1 December 2026, may still be in those logs until AWS deletes them after 30 days. CloudFront's plan has also counted each hour how many requests look automated and how many don't. AWS doesn't say how long it keeps those counts, and we don't know yet whether it still counts with security analytics off. What we can see of them holds no IP address, page address or browser details.",
    logFields,
    logRetention:
      "Log lines are kept for 14 days, and then AWS deletes them, usually within 72 hours.",
    relayLog:
      "Our relay, which can carry the locked file when two browsers can't connect directly, keeps no log of the traffic. We turn one on only to fix a fault or stop abuse. The log then records, for each browser that contacts the relay, its IP address and port (the connection's number), when it came and left, and how much data passed through. Your browser contacts the relay in a direct transfer too, to ask which internet address it has. If your browser added the relay to the transfer, the log also records the other side's IP address and port, even if the file then went directly. Never names, keys or file data. The log turns itself off and is deleted within 7 days, even if we forget it. Separately, while the relay renews its certificate, a few seconds every two months or so, it logs the addresses that reach it on port 80. Those are Let's Encrypt's checks and internet scanners, never the browsers in a transfer, and they are deleted within about five weeks. When your browser adds our relay to a transfer, it reserves an address there. If the address isn't released, for example because the browser crashed or lost its network, or because the relay refused the request to release it, which can happen when the connection lasted more than 10 minutes, the relay keeps your IP address and the other side's in its memory for up to 10 minutes after that.",
    relayMail:
      "Mail you send to limit@relay.fidant.se goes to Amazon's mail service, Amazon SES, which checks it for spam and viruses and stores it for us in AWS's Stockholm region. SES stores the raw message: your mail address and name as your mail shows them, what you write, any attachment, and the details your mail provider adds, such as the servers it passed through and the network address it used. It isn't end-to-end encrypted, so AWS can read it, and so can the automated jobs that set up our AWS services, through what they set up. We read it to handle your request. Please don't put a Fidant link, a file name or a secret in your mail. We send no automatic reply. The stored mail is kept until 30 days after it arrives, and Amazon S3 removes it after that. Each mail also sends us an alert with its size, a checksum of it and the time it came, which we keep until we delete it. AWS also keeps counts and sizes of these mails, and when they came, in its own metrics, which it keeps for up to 15 months, and in our bill. They name no one, but on a quiet day they can show roughly how big one mail was and when it came. Your own mail provider keeps a copy too, in your Sent folder.",
    browserHeading: "What your browser keeps",
    browserChoices:
      "If you choose a language or a theme at the bottom of a page, your browser saves your choice, so the site looks the same next time. The choice stays in your browser until you clear it or your browser does. If you choose System as the theme, the saved theme is removed.",
    browserRelay:
      "If you receive something and a direct connection doesn't work, the sender can allow our relay. Your browser then saves that they did, with the link's ID, so the relay still works if you reload the page. It is saved for that tab, at most until you close it.",
    browserOwn:
      "Your browser also keeps things by itself, as with any website: the addresses you have opened, page icons, copies of our pages' code, and tabs it can open again. It can also keep a list of what you downloaded, with file names. If you open a link to receive something, the whole link is in your browser's history until you clear it or your browser does. The link stops working when the sender's page closes, if not before.",
    limitsHeading: "What we can't protect you from",
    limits: [
      "Anyone who has the link can open the file. Send each link only to the person it is for.",
      "If you request a file on the Request a file page, anyone who has your request link can send you a file of their own, and every sender that connects before the page takes a reply learns your IP address, that your page is open, the labels and options of what you asked for and any name you gave, whoever it is. The page takes the first reply with up to 32 MiB of files without asking you, unless a key fingerprint or safety number you check holds it, and keeps it in the tab until you press Download. On a group request, anyone with the link can submit as often as they like, and every sender that connects while the link collects learns the same, each time.",
      "Your browser runs the code we serve it, from our storage at AWS through its CDN. We can change that code, and so can AWS, the automated jobs that release our code and set up our AWS services, and GitHub, which runs those jobs. Different code could read files, and could skip the safety number. The code is public, but browsers can't yet check that what they got matches it.",
      "The other browser sees your IP address, as on a video call. Our server sees both IP addresses, which recipient connects to which sender and when, and how many recipients a sender has. AWS's load balancer in front of our server sees all of this as well, because it decrypts the connection. The CDN sees which pages each IP address loads, including the link ID in the address of a recipient's page or of a request link's page. So our server learns who sends to whom, though not what, unless you paste the link after one of our Slack commands or into a mail to us.",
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
    contactMail:
      "Mail to that address is kept by Proton, a Swiss mail company. Proton says that it stores mail in Switzerland, Germany or Norway. Mail from another mail service usually isn't end-to-end encrypted, so Proton can read it as it arrives. Proton says it then encrypts the mail and can't read its content after that, but it still sees the subject and the names of attachments. We have no rule yet for when we delete the mail. Please don't put a Fidant link, a file name or a secret in your mail.",
  },
};

export type InfoText = typeof info;
