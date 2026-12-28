// The table /how/risks shows: the part of the technical text that only that page loads.

export const protect = {
  heading: "How Fidant protects you",
  body: ["The earlier steps explain each part."],
  columns: ["The risk", "What Fidant does"],
  rows: [
    [
      "Our server or our host reads the file",
      "The file is encrypted in your browser, with a key from the part of the link after #, which browsers never send to a server when they open the link. Only someone with the link can decrypt it. On the Request a file page, the key comes instead from a key exchange between the page and its sender, and the request link holds only a public key. All of this rests on the code we serve being the published code (see What it doesn't protect against; for the CLI, see /how/cli).",
    ],
    [
      "Our server puts itself between the two browsers",
      "The setup messages are encrypted and bound to their link, attempt and direction. They carry the fingerprints of the WebRTC encryption, which the server therefore can't swap for its own, unless you paste the link after one of our Slack commands or into a mail to us. If you ask for a file on the Request a file page, our server could instead take the sender's place and send you a file of its own, but it can't read what the real sender sends (see What it doesn't protect against).",
    ],
    [
      "The networks on the way or our relay read the traffic",
      "Two layers of encryption: WebRTC's DTLS, and AES-256-GCM under a file key that is new for every attempt. Only the two ends have that key, unless you paste the link after one of our Slack commands or into a mail to us.",
    ],
    [
      "The traffic gives away the file name, the exact size or a secret's length",
      "Name, type and size travel only encrypted, in a frame of fixed size. A file is padded so its size shows only roughly, and every shared secret sent alone is padded to the same single chunk.",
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
      "No accounts, no storage of the files people send and no database of people or transfers, apart from mail you send us. Amazon SES stores mail to limit@relay.fidant.se raw, with your address, name, text, attachments and headers, in AWS's Stockholm region. A maintainer reads it by hand. Amazon can read it too, and so can the automated jobs that set up our AWS services, through what they set up. It is kept until 30 days after it arrives, and Amazon S3 removes it after that. Each mail also sends us an alert with its size, a checksum of it and the time it came, which we keep until we delete it. AWS keeps counts and sizes of these mails, and when they came, in its own metrics, which it keeps for up to 15 months, and in our bill. They name no one, but on a quiet day they can show roughly how big one mail was and when it came. Mail to privacy@fidant.se is kept by Proton, and we have no rule yet for when we delete it. The server holds what it knows about pages only in memory, apart from the lines it logs, and forgets a page within a minute after the page disconnects. The server's logs have fixed fields and never hold names, keys, file data or IP addresses. Log lines are kept for 14 days, and then AWS deletes them, usually within 72 hours. For up to 15 months, we keep the number of connections the server refused because it was full. It names no one. The CDN, its firewall and the load balancer have their request logs off, AWS's security analytics included. What AWS still keeps about them is under What is left behind. The relay keeps no log of the traffic by default. If a relay address that a browser reserved isn't released, for example because the browser crashed or lost its network, or because the relay refused the request to release it, the relay keeps both sides' IP addresses in memory for up to 10 minutes after that. While the relay renews its certificate, it logs the addresses that reach it on port 80, never those of the browsers in a transfer, and keeps them for about five weeks.",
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
};

export type ProtectText = typeof protect;
