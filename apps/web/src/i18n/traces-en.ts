// The /how/traces explorer and its table: the part of the technical text that only that page loads.
import type { Line } from "../how/traces.ts";

/** A place on the /how/traces explorer and the traces it keeps. */
export type Place = { name: string; kept: string; never: string; lines: readonly Line[] };

export const traces = {
  explorer: {
    heading: "See what your transfer leaves behind",
    body: [
      "Pick how you send to see every place that keeps a trace of it: what it keeps, and for how long. Places your path doesn't use say so.",
      "This covers the web app. The fidant command leaves other traces, on your computer and elsewhere, which its own page lists.",
    ],
    questions: {
      what: { legend: "What do you send?", options: { file: "A file", secret: "A secret" } },
      link: {
        legend: "How does the link reach the recipient?",
        options: {
          self: "I pass it on myself",
          slack: "I post it into Slack from the page our Slack command opened",
        },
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
    commandLink: ["The fidant command's traces", "/how/cli#part-9"] as readonly [string, string],
    places: {
      sender: {
        name: "Your browser",
        kept: "Mostly until you close the tab",
        never: "Fidant itself saves no secret, link or key on your device, and no file.",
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
            "If you answered a request link in the Answer a request link field: the request link, the public key the page made for it (the page keeps no reference to the private key once the secret is worked out), that secret and the keys from it, and the key fingerprint on its card, only in this tab's memory, until you close it. The request link holds no secret, and there is no link of yours to copy.",
          ],
          [
            "",
            "If you opened the page from a link in a chat command's reply: the #chat part after the path, which holds no key to your file or secret but can hold the channel, the workspace and your Slack user ID, in this tab's memory until you close it, and in the browser's history until you clear it.",
          ],
          [
            "slack",
            "Each post with “Post in #channel” sends the link, key included, with a line that mentions you, from this tab straight to Slack, never to our servers, which gives Slack your IP address, browser details and the time. The tab counts the posts in its memory until you close it.",
          ],
          [
            "",
            "If you added our Slack app to a workspace from fidant.se: the address Slack sent your browser back to, with a one-time code that our server spends at once unless it is busy, possibly in the browser's history until you clear it.",
          ],
          [
            "file",
            "A file you pick stays where it is. The page reads it to encrypt it and copies it nowhere.",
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
            "The full link, key included, in the chat, mail or messaging service you send it with. The service's link preview may request the address, and that request never carries the key, which is after the #. A preview that opens the whole link in a web view would have it. If you copy or share it with the card's button on a page opened from a chat command's reply, a fixed line comes before the link, saying it works once and only while your page is open.",
          ],
        ],
      },
      slack: {
        name: "Slack",
        kept: "As long as Slack keeps it",
        never:
          "Your file, its name or the secret, unless someone types them after one of our Slack commands.",
        lines: [
          [
            "",
            "If you started from one of our Slack commands: who ran it, in which channel and workspace and when, whatever was typed after it, and our reply, which only you see, with the link to the send page.",
          ],
          [
            "slack",
            "The link, key included, after a line that mentions you and a line saying it works once and only while your page is open, in the conversation for everyone in it, also after delivery, when the link no longer works. The post turns link previews off.",
          ],
          [
            "",
            "If someone added our Slack app to the workspace from fidant.se: who added it, to which workspace and when, and the token Slack made for it. Slack also sees our server's address and the time when it finishes the install.",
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
          [
            "",
            "Encrypted setup messages pass through it and aren't kept. It can't read them, except, on the Ask for a file page, the sender's public key, which passes through unencrypted and isn't secret.",
          ],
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
            "If you started from one of our Slack commands: Slack's whole request, whatever was typed after the command included, while it answers, at most 10 seconds. It reads only the command, the channel and workspace names, your Slack user ID and Slack's address for replying.",
          ],
          [
            "",
            "If someone added our Slack app from fidant.se: Slack's one-time code, which it sends back to Slack once with the app's own secret, and Slack's answer, which holds the token for the workspace, the workspace's name and ID (and its enterprise's, on Enterprise Grid), the Slack user ID of the person who added the app, the bot user's ID and the app's ID. It reads only whether the install worked, keeps and logs none of it, and drops both once it has answered, within about 5 seconds.",
          ],
          [
            "",
            "If the recipient asked for the file on the Ask for a file page: the page's request to wait until a sender connects, with the link ID and the page's attempt ID, while its connection is open, and how many pages wait from its address. The sender's public key, which passes through unencrypted before the setup messages.",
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
            "It decrypts HTTPS, so it sees each page either browser loads, with that browser's IP address and browser details, at an AWS location near it. The address of the recipient's page holds the link ID. The Ask for a file page's address, /a, doesn't.",
          ],
          [
            "",
            "Each page fetches its scripts from it the first time it needs them, so it also sees when you first open the send page, How it works, one of its pages about the fidant command, the traces, the word list or what protects you inside the app, when either of you switches language, and which language the recipient's page shows. Its script requests don't show whether you send a file or a secret: both modes use one script.",
          ],
          [
            "",
            "Every page fetches the same font file, whatever it shows, so font requests say nothing about a file's name or what you type.",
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
            "It decrypts the connection to our server, so it sees, in memory only, each browser's IP address and browser details and every message the pages exchange with our server. Setup messages stay encrypted, except, on the Ask for a file page, the sender's public key, which passes through unencrypted and is not secret.",
          ],
          [
            "",
            "Its access and connection logs are off. AWS keeps how many requests, connections and errors it has had, for up to 15 months.",
          ],
          [
            "",
            "If you started from one of our Slack commands: Slack's request, with whatever was typed after the command. If someone added our Slack app from fidant.se: the address Slack sends their browser back to, with its one-time code.",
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
          [
            "",
            "If someone added our Slack app from fidant.se: one line saying whether it was added, and when, with nothing else.",
          ],
          [
            "",
            "If the recipient asked for the file on the Ask for a file page: a line each time the page starts to wait for a sender, with the link's first 6 characters. If the page closes before a sender connects, no line says so.",
          ],
        ],
      },
      relay: {
        name: "Our relay",
        kept: "Nothing once the traffic has passed. A temporary log, only if we turn one on: at most 7 days. Addresses that reach it on port 80 while it renews its certificate: about five weeks",
        never: "The key, the file or the secret. It can't decrypt what it carries.",
        lines: [
          [
            "",
            "Each browser's public IP address, when the browser asks for it. The two browsers ask at about the same time, so the relay can usually tell which two addresses belong together.",
          ],
          [
            "direct",
            "If our relay is available and the browsers still haven't connected 3 seconds after the recipient answers: both IP addresses together, even if a direct route wins after all. Both browsers then reserve a relay address. Only yours does if the recipient's browser had already connected when your page's request to add the relay reached it. Either way the relay can learn both IP addresses. If you allowed the relay for one link when your page asked, the recipient's browser reserves a relay address as soon as it connects again, so the relay can learn both IP addresses then too.",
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
            "While it renews its certificate, a few seconds every two months or so, it logs the addresses that reach it on port 80. They come from Let's Encrypt's checks and internet scanners, never from the browsers in a transfer, and are deleted within about five weeks.",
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
            "relay",
            "If the sender allowed our relay for their link after the browsers couldn't connect directly: that it did, beside the link ID, in the tab's session storage until the tab closes, so the page uses the relay again after a reload.",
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
          [
            "",
            "If they asked for the file on the Ask for a file page: the request's keys, the request link, the sender's public key and its fingerprint, only in the tab's memory, until the tab closes or reloads or they make a new request. A request link they copied stays on their clipboard. The page's address, /a, holds no link ID or key.",
          ],
          [
            "",
            "If they asked for the file on the Ask for a file page: the first sender to connect to the request link learns their IP addresses and that the page is open, whoever it is.",
          ],
          ["", "Their theme and language choice, in the browser's local storage, until cleared."],
        ],
      },
      networks: {
        name: "The networks on the way",
        kept: "Not known",
        never: "The file, the secret or the setup messages, which are all encrypted.",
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
        "Each browser's IP address, when it asks for its public address (STUN). If you allowed the relay before this connection started and it is available, and the browsers still haven't connected 3 seconds after the recipient answers, they add the relay. Both then reserve a relay address. Only yours does if the recipient's browser had already connected when your page's request to add the relay reached it. Either way the relay can learn both IP addresses, even if a direct route wins after all. If you allowed the relay for one link when your page asked, the recipient's browser reserves a relay address as soon as it connects again, so the relay can learn both IP addresses then too.",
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
        "Someone waits on the Ask for a file page",
        "The link ID, a random attempt ID, and that page's IP address and browser details. When a sender connects to the link, the sender's public key, unencrypted.",
        "The waiting page's link ID, attempt ID and connection, and how many pages wait from its address, in memory, while its connection is open.",
        "That a page waits, with the first 6 characters of the link ID.",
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
        "No log of the traffic. We turn one on only to fix a fault or stop abuse, for at most 7 days, with connection times, IP addresses and data volumes. While it renews its certificate, it also logs the addresses that reach it on port 80, never those of the browsers in a transfer, for about five weeks.",
      ],
    ],
  },
};
export type TracesText = typeof traces;
