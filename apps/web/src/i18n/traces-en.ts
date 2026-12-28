// The /how/traces explorer: the part of the technical text that only that page loads.
import type { Line } from "../pages/how/traces.ts";

/** A place on the /how/traces explorer and the traces it keeps. */
export type Place = { name: string; kept: string; never: string; lines: readonly Line[] };

export const traces = {
  explorer: {
    heading: "See what your transfer leaves behind",
    body: [
      "Pick how you send to see every place that keeps a trace of it: what it keeps, and for how long. Places your path doesn't use say so.",
      "This covers the web app. The CLI leaves other traces, on your computer and elsewhere, which its own page lists.",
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
    commandLink: ["The CLI's traces", "/how/cli#part-11"] as readonly [string, string],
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
            "With the safety number on, the number of each connection that has shown one, only in this tab's memory, until that connection closes.",
          ],
          [
            "",
            "If you submitted to a request link on its own page: the request link, the public key the page made for it (the page keeps no reference to the private key once the secret is worked out), that secret and the keys from it, the key fingerprint, under Submit and on the submission's card after, and, when the request asks for it, the safety number of each connection, what the request asks for, with its labels and options and any name the requester gave, and the size of each answer you submitted, only in this tab's memory, until you close it. The request link holds no secret, and there is no link of yours to copy.",
          ],
          [
            "",
            "If you opened a request link in your browser, on its own page (/s/ and the link ID): the request link, probably in the browser's history, like any address. It holds the link ID and the requester's public key, and no secret, and never what the request asks for. Nothing here tests whether the history keeps it. What the request asks for, with its labels and options and any name the requester gave, arrives encrypted from the requester's page once it connects, and stays only in this tab's memory, until you close it.",
          ],
          [
            "",
            "If you opened the page from a link in a chat command's reply: the part after the path, #file or #secret and then the #chat part, which holds no key to your file or secret but can hold the channel, the workspace and your Slack user ID, in this tab's memory until you close it, and in the browser's history until you clear it.",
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
            "A file you pick stays where it is. The page reads it to encrypt it and work out its checksum, and copies it nowhere.",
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
            "If you allow notifications: a notification for each delivery, shown and kept by your device's notification list. It says only how many links have delivered (on a request link's page, only that the submission was delivered to the requester's page), never a file name, a person's name, a link or a key. While a link waits for you to allow our relay, up to three more, with a fixed text that names no link, person or file.",
          ],
          [
            "direct,relay",
            "While the sender allows our relay and it is available: credentials for it, made for this pair of browsers, in memory while the page is open. A relay connection can start with them for 5 minutes.",
          ],
          [
            "",
            "A random value your page made, in this tab's memory only, which it sends our server with its links, so it can take them back at once when its connection to our server has dropped. It stays until you close the tab, or move to another page of the site and choose Clear it.",
          ],
          [
            "",
            "Once a recipient's connection has opened and your page can tell its route: a random token from our server for that link, in this tab's memory only, so the page can take its place back if its connection to our server drops. A new one replaces it each time the page takes its place back. It stays until the page's next connection to our server uses it, the link connects again or you close the tab.",
          ],
          [
            "",
            "A log of this transfer's traces, under Traces: when this page saw each event, which part holds what, the first 6 characters of each link ID and the route. Never a file name, key or IP address. Only in this tab's memory and never sent, until you leave the site, close the tab or reload it.",
          ],
          [
            "",
            "On the send page, a log for each link, under Activity on its card: when it was opened, connected, failed or was delivered. Never a name, link, file name, key or IP address. Only in this tab's memory and never sent, until you remove the link, start a new send, close the tab or reload it.",
          ],
          [
            "",
            "Once a transfer is finished and you move to another page of the site, a bar there offers Clear it. It ends sooner everything above that stays in this tab's memory: the links, their keys, the names, the secret, the logs and, from a chat command, the channel. It doesn't touch what your browser keeps: its history, page icons, saved session, your clipboard, notifications and, until you reload or close the tab, a list of addresses the tab has used, with the part after # and, after a chat command, Slack's reply address. A link ID, without its key, can also stay in the tab's memory until then, such as that of a request link the tab was opened at.",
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
          "Your file, its name, size or type, or the secret or its length, unless someone types them, or pastes the link, after one of our Slack commands, or pastes the link into a mail to limit@relay.fidant.se.",
        lines: [
          [
            "",
            "Both IP addresses and browser details, the link ID and which page is paired with which link. Each recipient's page also sends a random attempt ID.",
          ],
          [
            "",
            "Whether the sender allows our relay, and the links the sender allowed it for one at a time. It never writes them to its log.",
          ],
          [
            "",
            "A random value the sender's page made. It shows our server that a new connection comes from the same page, so that page gets its links back at once. Our server never writes it to its log and gives it to no one.",
          ],
          [
            "",
            "Encrypted setup messages pass through it and aren't kept. It can't read them, unless someone pastes the link after one of our Slack commands or into a mail to limit@relay.fidant.se. On the Request a file page, the sender's public key passes through unencrypted, but it isn't secret. The recipient's confirmation of delivery goes between the browsers, and our server sees nothing of it.",
          ],
          [
            "direct,relay",
            "While the sender allows our relay and it is available, it makes relay credentials for this pair of browsers, with which a relay connection can start for 5 minutes, and sends them to both pages without keeping them. It makes new ones each time the recipient's page asks again after a dropped route.",
          ],
          [
            "",
            "Once the browsers' connection has opened and the sender's page can tell its route: a random token for each page, so a page whose connection to our server drops can take its place in the transfer back. If a page's connection drops without closing, its place, for up to 30 seconds. When a page takes its place back, our server sees the IP address it comes back from. The tokens are never logged.",
          ],
          [
            "",
            "If you started from one of our Slack commands: Slack's whole request, whatever was typed after the command included, while it answers, at most 10 seconds. It reads only the command, the channel and workspace names, your Slack user ID and Slack's address for replying. Until it has answered, it also holds the IP address the request came from, which is Slack's, not yours, to count requests. The address is never logged.",
          ],
          [
            "",
            "If someone added our Slack app from fidant.se: Slack's one-time code, which it sends back to Slack once with the app's own secret, and Slack's answer, which holds the token for the workspace, the workspace's name and ID (and its enterprise's, on Enterprise Grid), the Slack user ID of the person who added the app, the bot user's ID and the app's ID. It reads only whether the install worked, keeps and logs none of it, and drops both once it has answered, within about 5 seconds.",
          ],
          [
            "",
            "If the recipient requested the file on the Request a file page: the page's request to wait until a sender connects, with the link ID and the page's attempt ID, while its connection is open, and how many links wait from its address. On a group request, that the link is a group's, each sender connected to it at once, each sender waiting in line for it and in which order, and, while the page answers late senders on a link that stopped collecting (at most 2 links per page), that the link has closed and which late senders the page has told. The sender's public key, which passes through unencrypted before the setup messages.",
          ],
          [
            "",
            "If the sender's connection to our server ends before the recipient has pressed Receive: the recipient's request to wait for the sender, with the link ID and a new attempt ID, for up to 15 seconds, and how many links wait from the recipient's address.",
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
            "It decrypts HTTPS, so it sees each page either browser loads, with that browser's IP address and browser details, at an AWS location near it. The address of the recipient's page holds the link ID, and so does the address of a request link opened in a browser, /s/ and the link ID. The Request a file page's address, /request, doesn't.",
          ],
          [
            "",
            "Each page fetches its scripts from it the first time it needs them, so it also sees when you first open the send page, the Request a file page, How it works, one of its pages about the CLI, the traces, the word list or what protects you, or one of the privacy, about, terms, security and apps pages or the page about Slack inside the app, when either of you switches language, and which language the recipient's page or a request link's page shows. Those privacy, about, terms, security, apps and Slack pages share one text, so it sees that you opened one of them, not which. The pages that send, request and receive a file share one text too, so that text doesn't show which of them you opened, though each page's own script does. Neither its script requests nor the address /send show whether you send a file or a secret: one page sends both, and it fetches the same scripts as it opens. There is one exception. The page uses a small script to check large files, and your browser normally keeps it from when the page opened. If it doesn't have it, it fetches the script again when you add more than 4 MiB. Secrets are never that large, so the CDN sees that you add a file.",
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
            "Not read yet: whether the addresses in those reports are the ones browsers asked for, which for a recipient's page or a request link's page hold the link ID, or the names of the stored pages sent in their place, which hold no link ID.",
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
            "It decrypts the connection to our server, so it sees, in memory only, each browser's IP address and browser details and every message the pages exchange with our server. Setup messages stay encrypted, unless someone pastes the link after one of our Slack commands. On the Request a file page, the sender's public key passes through unencrypted, but it isn't secret.",
          ],
          [
            "",
            "Its access and connection logs are off. AWS keeps how many requests, connections and errors it has had, for up to 15 months.",
          ],
          [
            "",
            "If you started from one of our Slack commands: Slack's request, with whatever was typed after the command. If someone added our Slack app from fidant.se: the address Slack sends their browser back to, with its one-time code.",
          ],
          [
            "",
            "Every minute, our relay's request for its secret, with the relay's address and public key, and our server's answer, which only the relay can open. Neither holds a trace of your transfer.",
          ],
        ],
      },
      log: {
        name: "Our server log",
        kept: "14 days, then AWS deletes them, usually within 72 hours. Count of connections refused because our server was full: up to 15 months",
        never: "Names, keys, IP addresses or file data.",
        lines: [
          [
            "",
            "Short lines with a fixed list of fields: that a sender registered and how many links, that a recipient joined or was refused and why, the size of each setup message, and the route taken. A refusal's reason is one of: the link was already used, it was busy (it still has another page's connection or one that just dropped, another page is waiting on it, it had too many tries in a short time, or too many links already wait from the same address), your page doesn't have that link, your page ended the attempt, or our server had just started. A link opened again after delivery is refused as used. Your page reports the route once per connection, when it opens or as soon as the page can tell: direct, STUN, relay or failed. A link shows only by its first 6 characters.",
          ],
          [
            "",
            "That a recipient left, and that your page closed, or that you cleared a finished transfer from it, with how many links it had. A link opened after that is refused as unknown.",
          ],
          [
            "",
            "If you choose Send a new file or secret: a line that your page now offers no links. If an old link is opened after that, our server refuses it as unknown, and logs that.",
          ],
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
            "If the route between the browsers drops during the transfer and the recipient's page asks our server again: one more line each time it asks, once or twice per drop, that a recipient joined, or that it was refused as busy if the link had 10 connection attempts in that half minute or our server still held the sender's dropped connection, or, if the sender had just given up, one that it joined and one that the sender refused it, and lines for the new setup messages. Together they show that this link's connection dropped, and when. They don't show why, on whose side or whether it came back.",
          ],
          [
            "",
            "If a page's connection to our server drops during the transfer and the page connects again: a line that it took its place back, or that it was refused. It shows that a page's connection dropped, and when, not whose. If the recipient quit or declined before the sender's page was back, one more line can follow, that the recipient left or that the sender refused it, which hints that it was the sender's.",
          ],
          [
            "",
            "If someone added our Slack app from fidant.se: one line saying whether it was added, and when, with nothing else.",
          ],
          [
            "",
            "If our server is full and refuses a connection: a line that says so, and when, with nothing about whose it was. We keep the number of refused connections for up to 15 months.",
          ],
          [
            "",
            "When our server starts or our relay's certificate gets another key: a line with the relay's ID, a hash of that public key and, if our server had seen that key there earlier since it started, a mark that it came back. About once a day: a line with the relay's ID and how many days its certificate has left. They hold no trace of your transfer.",
          ],
          [
            "",
            "If the recipient requested the file on the Request a file page: a line each time the page starts to wait for a sender, with the link's first 6 characters. If the page closes before a sender connects, no line says so. On a group request, which collects from anyone with the link, the same lines come again for each submission, under the same 6 characters: when a sender's page opens and connects, when the requester's page waits for the next sender, when the sender's page lets go of the link while its person fills in the form or after the requester's page stopped its submission, and when the sender presses Submit. Up to 4 senders connect at once, so their lines mix. So our server can count the submit pages opened and the submissions, and see when each came and how many overlap. If the page stays open after it stopped collecting, the same lines come for each late sender it tells that the link has closed. Link IDs and times aren't secret.",
          ],
          [
            "",
            "If the sender's connection to our server ends before the recipient has pressed Receive: a line that the recipient waits for the sender, with the link's first 6 characters, or that it was refused as busy if someone else already waits on the link. If the recipient has to connect again meanwhile, the lines come again. If the sender comes back in time, the lines of a new connection follow.",
          ],
        ],
      },
      relay: {
        name: "Our relay",
        kept: "Nothing once the traffic has passed, except both IP addresses in memory if a relay address that a browser reserved isn't released, for example because the browser crashed or lost its network, or because the relay refused the request to release it: up to 10 minutes after that. A temporary log, only if we turn one on: at most 7 days. Addresses that reach it on port 80 while it renews its certificate: about five weeks",
        never: "The key, the file or the secret. It can't decrypt what it carries.",
        lines: [
          [
            "",
            "Each browser's public IP address, when the browser asks for it. The two browsers ask at about the same time, so the relay can usually tell which two addresses belong together.",
          ],
          [
            "direct",
            "If our relay is available and the browsers still haven't connected 3 seconds after the recipient answers: both IP addresses together, even if a direct route wins after all. Both browsers then reserve a relay address. Only yours does if the recipient's browser had already connected when your page's request to add the relay reached it. Either way the relay can learn both IP addresses. If you allowed the relay for one link when your page asked, the recipient's browser reserves a relay address as soon as it connects again, so the relay can learn both IP addresses then too. If you allowed the relay and your browser finishes looking for its own addresses within half a second and finds none, for example because it is set to connect only through a relay, it reserves a relay address at once, so the relay can learn both IP addresses then too, even if a direct route wins.",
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
          [
            "relay secret",
            "Not the length of a secret sent alone: those are all the same size on the wire. The length of one sent with anything else, or in a form with more fields, only adds to the rounded total size.",
          ],
          [
            "",
            "No log of the traffic. We turn one on only to fix a fault or stop abuse, with connection times, IP addresses and data volumes, also of browsers that only ask for their address. It turns itself off and is deleted within 7 days.",
          ],
          [
            "",
            "While it renews its certificate, a few seconds every two months or so, it logs the addresses that reach it on port 80. They come from Let's Encrypt's checks and internet scanners, never from the browsers in a transfer, and are deleted within about five weeks.",
          ],
          ["", "Its own current and previous secret, which hold no trace of your transfer."],
          [
            "",
            "The private key of its certificate, which it serves its secure connections with and which gets it its secret from our server. It holds no trace of your transfer.",
          ],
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
            "AWS's logs of the calls we make to its services record each time the totals are saved, and keep that for 90 days. AWS doesn't say whether those logs also hold the totals themselves, so we assume they do.",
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
            "If the connection drops while the file arrives: the part that arrived, in the page's memory or in the file or folder they chose to save to, so that Try again, or a new connection the page makes by itself after the drop, can continue it. If all of it had arrived and the checksum matched, the page keeps it as received. The page also keeps a part while the sender is away or the link isn't active, and discards it on endings such as a failed check or a used link. When the tab closes or reloads, what was in memory is gone; what the browser does with an unfinished file from the save dialog hasn't been tested yet.",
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
            "Once the connection has opened and the sender's page can tell its route: a random token from our server, in the page's memory only, so the page can take its place back if its connection to our server drops. A new one replaces it each time the page takes its place back; it is gone when the transfer ends or the tab closes.",
          ],
          [
            "",
            "A log of this transfer's traces, under Traces: when their page saw each event, which part holds what, the first 6 characters of the link ID and the route. Never a file name, key or IP address. Only in the page's memory and never sent, until they leave the site, close the tab or reload it.",
          ],
          [
            "",
            "Once a transfer is finished and they move to another page of the site, a bar there offers Clear it. It ends sooner everything here that stays in the page's memory or the tab's session storage, a file or secret they haven't saved included. It doesn't touch what the browser keeps: its history, with the link, page icons, saved session, downloads, their clipboard, notifications and, until they reload or close the tab, the address the tab was opened at, for a link with its key. That link's ID also stays in the tab's memory until then.",
          ],
          [
            "",
            "The tab's icon as it last was, a green dot while the transfer was open or a file waited to be downloaded, a check after that, the logo while the page held back a reply to a request, or a red stop sign where the page needed a secure connection, in the browser's store of page icons, beside the history entry of each page that tab showed, the link included, until history is cleared. In our test on a computer, Chrome kept the last icon, Firefox and Safari seemed to keep only the one a page opened with, and a private window in each kept none. Other browsers were not tested. If they chose Light or Dark under Theme, a logo kept there shows that choice, which the browser keeps anyway.",
          ],
          [
            "",
            "If they allow notifications: a notification when something is ready to receive, when they have to choose where to save it, when the safety number is ready, when it arrived and when it wasn't received, shown and kept by their device's notification list. It says only which of these moments it is and, once it arrived, whether there was a file in it and, if not, whether it was one secret, several, or the answers to a request, never a file name, a person's name, a link or a key.",
          ],
          [
            "",
            "If they requested the file on the Request a file page: the request's keys, the request link, what it asks for with its labels and options, any name they gave, the sender's public key and its fingerprint, on a link with a safety number the current connection's number and their answer for that sender and, when the page took the reply without their click, everything the sender sent, or of a larger reply its texts and, in a browser that can't save straight to disk, its files, or, on a group request, every submission's texts and files with the sender's name, only in the tab's memory, until the tab closes or reloads, they remove the link or they make a new request. Their name stays until the tab closes or reloads. A file the page took without their click, or a group's file, reaches their disk only when they press Download, and then lands where the browser saves downloads. The files of a larger reply are saved where they chose, or in the folder they picked, or, in a browser that can't save straight to disk, where the browser saves downloads. A request link or template link they copied stays on their clipboard. The page's address, /request, holds no link ID or key. If they opened it from a template link, the address bar and the browser's history also hold the template's labels and options and, if it is for a group, that choice and any number of submissions it stops after, after #t=. Wherever they keep or share a template link, such as a bookmark, a note or a chat, anyone who reads it can read all of that, but it holds neither their name nor a key and can't open a request. If they allow notifications, one also says when a reply is held until they have checked its sender, with nothing about the reply.",
          ],
          [
            "",
            "If they requested the file on the Request a file page: a log for each request link, under Activity on its card: when it was opened, connected, failed or received something and, on a group request, which sender it was, as a number, with the public key of each sender that opened the link while it collected, whether or not it then connected, so the number stays the same. The log never holds a name, link, file name or IP address. On a group request the page also remembers each sender's key with the checksum and the sender's name of the latest submission it listed from that key, so that one that comes again is listed once. All of this is only in the tab's memory and never sent, until they remove the link, make a new request, close the tab or reload it.",
          ],
          [
            "",
            "If they requested the file on the Request a file page: the first sender to connect to the request link learns their IP addresses, that the page is open, the request's labels and options and any name they gave, whoever it is. Until the page takes a reply, by itself for one with up to 32 MiB of files or when they press Receive, so does every sender that connects after it. On a group request, every sender that connects while the link collects learns this, each time. After that, a late sender learns only that the link has closed, that the page is open and whether it has that sender's own latest submission.",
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
          [
            "secret",
            "Not the length of a secret sent alone: those are all the same size on the wire. The length of one sent with anything else, or in a form with more fields, only adds to the rounded total size.",
          ],
          [
            "",
            "If the recipient requested the file on the Request a file page: one encrypted message of a fixed size from their page each time a sender connects, which shows that it is a request and nothing of its labels or options or whether they gave a name.",
          ],
        ],
      },
    } satisfies Record<string, Place>,
  },
};
export type TracesText = typeof traces;
