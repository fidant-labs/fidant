// English text of /how's technical detail, which only those pages load, with the docs pages' own
// text (how). The CLI's /how/cli text is in cli-en.ts, the /how/traces explorer's in
// traces-en.ts, the /how/tech word list's in glossary-en.ts and the /how/risks table's in
// protect-en.ts, each loaded by its page alone. The rest is in site-en.ts, site-transfer-en.ts
// and site-info-en.ts.
// sv.ts must have the same keys; messages.test.ts checks it.

import type { Section } from "./site-en.ts";

export const en = {
  // A reader's version of docs/how-fidant-works/, the source of truth. Change both together.
  technical: {
    sections: {
      request: {
        heading: "Requesting a file",
        body: [
          "The Request a file page turns the link around. The recipient's page makes a request link of the form https://fidant.se/s/<link ID>#<public key> and waits on it, and whoever has the link, such as a CI job, sends it what the request asks for, up to 10 files, texts and choices, with fidant submit or on the request link's own page. Opening a request link in a browser, on /s/<link ID>, shows the link ID to the CDN, and the browser's history probably keeps the link, which holds no secret.",
          "The page makes a key pair of its own, whose private key the browser won't let it read out. The part after # is only the public key, so the request link holds no secret. The sender makes its own key pair and sends its public key to the page through our server, unencrypted, before any other setup message. Each side then works out the same secret from its own private key and the other's public key, with ECDH and HKDF-SHA-256, and from there the transfer runs as with any link. Our server passes the sender's public key on, but can't work out the secret from the two public keys.",
          "Our server holds each of the page's requests until a sender connects to its link, with no time limit, while the page's connection is open. Meanwhile it keeps the link ID, a random attempt ID and how many links wait from that IP address, and it logs one line that a link waits, with the first 6 characters of the link ID. One form can have several links, up to 8 waiting at a time, each its own request with its own key pair. Our server then sees several link IDs waiting from one IP address at the same time, and can tell they likely belong to one person. Removing a link ends its wait, and the link no longer works. The requests live only in the tab: closing or reloading it ends them, and so does the browser putting the tab to sleep in the background.",
          "Before the page makes the link, you say what you ask for: up to 10 files, texts and choices from a list of options you write, each under a label the sender will see. You can also give your name, which the sender sees marked as not verified. The name, labels and options aren't in the request link and never pass through our server. Each time a sender connects, the page sends it the name, labels and options inside the encrypted connection, in a message of a fixed size, so the networks and our relay can't tell how many labels and options there are, how long they are or whether you gave a name. A request link opened in a browser connects as soon as it opens, and shows the fields to fill once the labels have arrived. Every reply travels as one encrypted file with a short list in front of it, as when a file is sent. A reply with up to 32 MiB of files, and a group's submissions, stay in your page's memory. Once the list has shown that they are what you asked for, the files of a larger reply go to a place or a folder you choose, in a browser that can, as on a send. Your page checks every reply against what you asked for before it tells the sender it arrived. A choice's answer travels as a text of the options picked, and your page checks it against the options you wrote before it tells the sender it arrived. If the sender replies with something else, such as a file when you asked for a text, or an option you didn't offer, the page turns it away and keeps nothing. To ask for the same things again, the page copies the form as a template link, which you keep or share: /request#t= followed by the labels and options and, if you picked A group, that choice and the number of submissions, if you set it below 100. It holds no key and can't open a request, browsers never send the part after #, and anyone who reads the link reads your labels and options, whether it is for a group and that number, but not your name.",
          "The page accepts the first sender that connects, without asking you, so that sender learns your IP addresses from the connection setup, that the page is open, your labels and options and any name you gave, whoever it is. Anyone who can read the request link can connect first, read your labels, options and name, and send you a file of their own. The page also takes the first reply with up to 32 MiB of files into its memory without asking you, unless a fingerprint or safety number you check holds it, and lists each file with a Download button and shows each text. A file reaches your disk only when you press Download, and until you do, the page asks before you close the tab. A larger reply waits for you to press Receive or Decline.",
          "Once the page takes a reply, by itself or when you press Receive, or you answer the safety number on a link that asks for one, it pairs only with that sender's key. Before that, a sender that connects and leaves, such as a request link opened by mistake, holds nothing up, and the next sender to connect gets your labels and options and any name you gave too. Once the page has taken a reply or you have answered the number, it turns another key away and says another sender connected. If the job that sends you the file ran again, with a new key, Wait for a new sender lets it in. If the page turns a reply away, any sender can connect again. On a link for one person, once 5 connections have ended, it connects again only when you click Try again, unless the page has taken a reply or you have answered the number. Then it still connects to that sender, but shows no more safety numbers.",
          "A sender shows a fingerprint of its key, 22 characters long: fidant submit prints it, and the request link's page shows it under Submit, and on the submission's card after. Paste it into the page, and the page says whether the sender it is connected to is that job. While it doesn't match, or only part of it is there, the page holds the reply and Receive stays off. Once it matches, the page takes a reply with up to 32 MiB of files, and so it does once you clear the field, unless the link asks for a safety number you haven't confirmed. In the same cases, Receive turns on for a larger one. Paste it before the sender replies. Without the fingerprint, a hostile server, or someone who read the request link, could take the job's place unseen. Even then they couldn't read the job's file, because the job's secret depends on both public keys.",
          "For a link for one person, you can also pick Safety number when you add it, as on the send page. The sender then sees six digits made from that exact connection: the request link's page shows them under Submit, and on the submission's card after, and fidant submit prints them. Your page shows its own six digits in a dialog and asks whether the sender sees the same. If someone sat in between, the numbers would differ. Until you say they match, or the pasted fingerprint matches, the page takes nothing that sender sends, not even a reply with up to 32 MiB of files, and Receive and Download stay off. Your answer holds for that sender's key, so you aren't asked again when the same sender connects again. A new sender is turned away until you press Wait for a new sender, and is then asked. Your check doesn't protect the sender: if the request link was swapped before it reached them, what they send goes to whoever swapped it, unless they compare the number too.",
          "The sender can do that on every link for one person, whether or not you picked Safety number. The request link's page has the same choice above Submit, and starts on Link, or on Safety number when your link asks for one. With Safety number, nothing the sender fills in leaves their page, not even a file's name or size, until they say that the numbers match. fidant submit --check asks the same in a terminal. So your page shows the number of its current connection on each card for one person until it takes a reply: if the sender asks for it, read it to them by phone or in person, not in the messages the link came in. If it matches, what they send goes only to the page or CLI of the person they compared with. It doesn't show who that person is. If the link was swapped, your page shows another number, or none, and they must not send: they choose It differs and ask you for a new link another way. Whoever swapped it still learns the sender's IP addresses. With Link, in a CI job and on a group's link, nothing checks this.",
          "The name the sender gives itself isn't verified. Once what you asked for has arrived, the page stops waiting, and the request link no longer works.",
          "For each link, you also pick who submits: one person, as above, or a group. A group request is for things like a lunch order or signed forms from a class: anyone with the link can submit, as often as they like. The page takes each submission without asking you, with up to 32 MiB of files in it, and lists it with the name the sender typed, marked as not verified: each text as plain text, and each file by its name and size with a Download button. If the connection drops just as the page confirms a submission, the sender's page or CLI may send it again. The page then knows it by the sender's key, its checksum and the name, and lists it only once. A file stays in the page's memory and reaches your disk only when you press Download. The page takes up to 4 senders at once, and waits for more until you press Stop collecting, it has as many submissions as you picked for the link, at most 100, the tab's group links hold more than 480 MiB of files together, which stops all of them, or the tab closes. It has no key fingerprint and doesn't keep to one sender, so every sender that connects while the link collects learns your IP addresses, your labels and options and any name you gave, each time. A group's request link opened in a browser lets go of the link while the person who opened it fills in the form, and connects again when they press Submit. A fifth sender waits until one of the 4 is done. Our server keeps those who wait in line, and as a rule the one who has waited longest goes next. A sender that connects has 2 minutes to start sending, and after that each minute must bring 1 MiB or the end of the submission. Otherwise the page stops it, and its place is free again. After the link has closed, the page tells late senders so, encrypted for each of them and without connecting to them: neither our server nor anyone else with the link can say it in the page's place. It stops telling them when you remove the link, make a new request or close the tab, and only the 2 newest closed links on a page do it, when the open links leave room. Our server sees that the link takes no more submissions. The page tells our server that the link is a group's, so it can pair several senders with it at once. Its log shows, under the same first 6 characters of the link ID, when each submit page opened and when each submission came, so our server can count them and see how many overlap. Link IDs and times aren't secret.",
        ],
      },
      connFind: {
        heading: "Finding each other",
        items: [
          "Your page tells our server which links it is waiting on.",
          "When the recipient opens their link, their page asks our server for that link.",
          "Our server pairs one recipient page with a link at a time, and tells both pages.",
        ],
        body: [],
      },
      connMessages: {
        heading: "What our server passes on",
        items: [
          "The two browsers agree how to connect through a few small messages that our server passes on.",
          "Those messages are locked with a key from the link, so our server can't read or change them, unless you paste the link after one of our Slack commands or into a mail to limit@relay.fidant.se.",
          "That also keeps our server from putting itself between the two browsers, unless you paste the link after one of our Slack commands or into a mail to limit@relay.fidant.se.",
        ],
        body: [],
      },
      connNumber: {
        heading: "The safety number",
        items: [
          "If you turn it on, both screens show six digits.",
          "The recipient reads theirs aloud, and you check that it matches yours.",
          "If someone sat between the two browsers, the numbers would differ.",
          "Nothing about the file is sent until both of you have said the numbers match.",
        ],
        body: [],
      },
      connDrop: {
        heading: "If the connection drops",
        items: [
          "Both pages connect to our server again by themselves.",
          "If the route between the browsers drops, they look for a new one and carry on where they stopped.",
          "If no route comes back within 30 seconds, Try again continues a file's download, unless all of it had arrived.",
        ],
        body: [],
      },
      dirLocal: {
        heading: "On the same network",
        items: [
          "When both browsers are on the same local network, they connect over their local addresses.",
          "The file goes straight between them. Our server and relay see none of it.",
          "Each browser still asks our STUN service for its public address.",
        ],
        body: [],
      },
      dirPublic: {
        heading: "Through public addresses",
        items: [
          "Each browser asks our STUN service for its public address.",
          "The file then goes straight between the browsers over the internet.",
          "Your page shows which route a connection takes, if it can tell.",
        ],
        body: [],
      },
      dirSees: {
        heading: "What each side sees",
        items: [
          "Each browser sees the other's IP address, like on a video call.",
          "Our STUN service sees each browser's public IP address, and can usually tell which two belong together.",
          "If no direct route connects within 3 seconds of the recipient answering, the browsers add the relay, if you allowed it.",
        ],
        body: [],
      },
      routesDirect: {
        heading: "The direct routes",
        body: [
          "When both browsers are on the same local network, they connect over their local addresses. The file goes straight between them, and our server and relay see none of it. Each browser still asks our STUN service for its public address. A test in our suite puts both browsers on one simulated network and checks that they connect over their local addresses and that nothing leaves that network but the browsers' connections to our server and their STUN requests.",
          "Each browser asks our STUN service for its public address. The file then goes straight between the browsers over the internet.",
        ],
        subheads: ["On the same network", "Through public addresses"],
      },
      relWhen: {
        heading: "When it is used",
        items: [
          "Some networks can't connect straight to each other. This is common on mobile data and office networks.",
          "Then the traffic can go through our TURN relay instead.",
          "The browsers usually add the relay when nothing has connected 3 seconds after the recipient answers. A direct route can still win after that.",
        ],
        body: [],
      },
      relAllow: {
        heading: "You decide",
        items: [
          "The relay is off unless you allow it.",
          "Tick “Use our relay if needed” before sending to allow it for the whole send.",
          "Otherwise your page asks you, with a sound, when a link can't connect directly. You can allow it for that one link.",
          "Your browser also enforces the choice itself, as far as it can. A modified recipient can still send its own side through a relay.",
        ],
        body: [],
      },
      relSees: {
        heading: "What the relay sees",
        items: [
          "The relay forwards encrypted packets. It can't decrypt them and doesn't store them.",
          "It never gets the key.",
          "It sees the IP address of each browser and roughly how much is sent.",
        ],
        body: [],
      },
      relOff: {
        heading: "When the month's budget runs out",
        items: [
          "Once the estimated cost of the month's relay traffic reaches our budget, the relay and our STUN service switch off.",
          "They stay off until the month ends, unless we switch them on again sooner.",
          "Until then, a new transfer connects only where it can without them, for example on the same local network.",
        ],
        body: [],
      },
      trServer: {
        heading: "Our server and relay",
        items: [
          "They keep what they see in memory or in short logs.",
          "Some totals are kept longer: the monthly traffic, and how many connections our server refused because it was full.",
          "What they see depends on how you send. The explorer below shows each trace, and for how long it is kept.",
        ],
        body: [],
      },
      trAws: {
        heading: "AWS",
        items: [
          "The CDN that delivers our pages and the load balancer in front of our server have their request logs off.",
          "The CDN's firewall has AWS's security analytics off. AWS turns it on by default, and it keeps full request logs.",
          "Requests to our pages in the minutes of our move to the CDN, on 1 December 2026, may still be in security analytics' logs until AWS deletes them after 30 days.",
          "AWS keeps counts of the CDN's and the load balancer's requests.",
          "The CDN's own reports keep summaries of page loads for 60 days, such as the most requested page addresses, with no IP addresses.",
          "The CDN's plan has also counted each hour how many requests look automated and how many don't. AWS doesn't say how long it keeps those counts, and we don't know yet whether it still counts with security analytics off. What we can see of them holds no IP address, page address or browser details.",
        ],
        body: [],
      },
      trBrowsers: {
        heading: "The two browsers",
        items: [
          "Each browser keeps a few traces of the transfer, which the explorer below lists.",
          "The recipient keeps the file.",
        ],
        body: [],
      },
      protSafe: {
        heading: "What keeps your file safe",
        items: [
          "Your browser encrypts the file with a key from the link. Our server, our host and our relay can't read it, unless you paste the link after one of our Slack commands or into a mail to limit@relay.fidant.se.",
          "The setup messages are locked too, so our server can't put itself between the two browsers, unless you paste the link after one of our Slack commands or into a mail to limit@relay.fidant.se.",
          "The file's name and exact size travel only encrypted.",
          "Every piece is numbered and checked, and the whole file is checked at the end.",
        ],
        body: [],
      },
      protSite: {
        heading: "The site itself",
        items: [
          "HTTPS only, no cookies, no trackers and no code from other sites.",
          "No accounts, and no database of people or transfers, apart from mail you send to limit@relay.fidant.se.",
          "The relay is off unless you allow it.",
        ],
        body: [],
      },
      protLimits: {
        heading: "What it can't protect against",
        items: [
          "Anyone who gets a link can open what is behind it until it has been used.",
          "Your browser runs the code we serve. Different code could read files, and browsers can't yet check that it matches the public code.",
          "Malware on either computer can read the file before it is encrypted or after it is decrypted.",
          "The other browser, our server, our relay, and AWS's CDN and load balancer see IP addresses.",
          "Fidant has not been independently audited yet.",
        ],
        body: [],
      },
      protPlanned: {
        heading: "Coming: verified transfers",
        items: [
          "Not built yet.",
          "The recipient will sign a receipt with BankID before they can open the file.",
          "Events will go into an audit log that makes tampering visible.",
        ],
        body: [],
      },
      linkParts: {
        heading: "What's in the link",
        items: [
          "fidant.se/r/: the address of the receive page.",
          "The link ID, which our server uses to connect the two browsers.",
          "After the # sign, the secret the keys are made from. Browsers don't send that part to servers when they open the link.",
        ],
        body: [],
      },
      linkPerPerson: {
        heading: "One link per person",
        items: [
          "Each recipient gets their own link, with its own key.",
          "One send can go to up to 256 people.",
          "A link works until its file has arrived, and only while your page is open.",
          "Before that, it can be opened again, for example after a dropped connection.",
        ],
        body: [],
      },
      linkWho: {
        heading: "Who can see the key",
        items: [
          "Anyone who can read the channel you send the link over, such as a chat or email service.",
          "Slack, when you post the link with “Post in #channel” from a page opened in Slack.",
          "Us, only if you paste the link after one of our Slack commands or into a mail to limit@relay.fidant.se.",
        ],
        body: ["Send each link only to the person it is for, over a channel you trust."],
      },
      encLocks: {
        heading: "The two locks",
        items: [
          "Fidant's own lock: your browser encrypts the file with a key from the link, and only someone with the link can decrypt it.",
          "The connection's lock: WebRTC, the technology browsers use for video calls, encrypts the connection between the two browsers too.",
          "Fidant doesn't rely on the connection's lock alone, so the file stays locked even through our relay.",
        ],
        body: [],
      },
      encKey: {
        heading: "Where the key comes from",
        items: [
          "The link carries a secret after the # sign. Browsers don't send that part to any server when they open the link.",
          "Each browser makes two keys from it: one locks the setup messages, the other locks the file.",
          "The page can use the keys but can't read them out.",
          "Every new attempt uses a new file key.",
        ],
        body: [],
      },
      encChanged: {
        heading: "If something changes on the way",
        items: [
          "The file travels in numbered pieces, and each one is checked when it arrives.",
          "A missing, reordered, repeated or changed piece stops the transfer.",
          "No piece is sent until the recipient has said yes to the file.",
          "When the last piece has arrived, the recipient's browser checks that the file is exactly the one you sent.",
        ],
        body: [],
      },
      onComputerSecret: {
        heading: "In your browser",
        items: [
          "You type or paste the secret. It stays on your computer and isn't uploaded anywhere.",
          "The text box asks your browser to turn off spell checking, autocorrect and suggestions for it.",
          "Your browser makes a link for each recipient, with a random key in it.",
          "When the recipient chooses Receive, your browser encrypts the secret and sends it.",
          "The keys stay in your browser's memory and in the links you share.",
        ],
        body: [],
      },
      onComputer: {
        heading: "In your browser",
        items: [
          "You choose a file. It stays on your computer and isn't uploaded anywhere.",
          "Your browser makes a link for each recipient, with a random key in it.",
          "When the recipient accepts, your browser reads the file in small pieces, encrypts each piece and sends it.",
          "The keys stay in your browser's memory and in the links you share.",
        ],
        body: [],
      },
      sentFile: {
        heading: "What is sent",
        items: [
          "The file itself, in small encrypted pieces.",
          "Its name, size and type, encrypted.",
          "The name you gave as the sender, encrypted.",
        ],
        body: [
          "The recipient sees your name and the size, and chooses Receive or Decline. Only then do they see the file's name and type, and save it.",
        ],
      },
      sentSecret: {
        heading: "What is sent",
        items: [
          "The secret, encrypted and padded: alone to a fixed size, so its length doesn't show, or together with anything you send with it.",
          "A fixed name and a type that mark it as a secret, encrypted.",
          "The name you gave as the sender, encrypted.",
        ],
        body: [
          "The recipient sees your name, and chooses Receive or Decline. Receive displays the secret as text.",
        ],
      },
      parts: {
        heading: "The parts",
        body: [
          "The web app runs in the sender's and the recipient's browsers and does the encryption. Amazon CloudFront, the content delivery network (CDN) of Amazon Web Services (AWS), delivers the web app's files from a location near each visitor. Our server, in Stockholm, passes setup messages between sender and recipient over a WebSocket and serves no pages. It runs at AWS, behind an AWS load balancer that decrypts the connection to our server and passes it on. Our relay, on a machine of its own in Stockholm, tells both ends their public address (STUN). If the sender allows it and the relay is available, the relay also carries encrypted traffic (TURN). It usually does this when the two ends haven't reached each other directly 3 seconds after the recipient answers.",
          "There are no accounts, no storage of the files people send and no database of people or transfers, apart from mail you send to limit@relay.fidant.se, which is kept until 30 days after it arrives, and Amazon S3 removes it after that. The web app's files are kept in storage at AWS that holds nothing else. The server holds what it knows about pages and transfers only in memory, apart from the lines it logs. The secret that the relay's secret comes from is kept in AWS's service for secrets, which hands it to the server each time it starts, and the server keeps it only in memory. We can read it in that service too, and so can the automated jobs that set up our AWS services, through what they set up. It gives access to our relay, not to any file. The relay keeps its current and previous secret in a small database file.",
          "All of it is open source, so every statement on this page can be checked against the code.",
        ],
        subheads: ["What runs where", "What is stored", "Open source"],
        link: ["The code on GitHub", "https://github.com/fidant-labs/fidant"],
      },
      link: {
        heading: "The link",
        body: [
          "For each recipient, the sender's browser creates a link of the form https://fidant.se/r/<link ID>#<secret>. The link ID is 16 random bytes and the secret 32 random bytes, both from the browser's cryptographic random number generator.",
          "The link ID only names the link: our server uses it to pair the sender with the recipient, and the CDN sees it in the address of the recipient's page, and of a request link's page. The secret is in the fragment, the part after #, which browsers don't send to servers when they open the address. The site also tells browsers not to send the page address on to other sites. The app never sends the secret anywhere, unless you click “Post in #channel” on a page opened from one of our Slack commands, which sends the link to Slack. Otherwise it only derives keys from the secret and keeps the receive page's first address, secret included, in memory. That lets the \"Go back to it\" bar return you to an unfinished transfer. The link in that bar carries only the path; following it puts the secret back in the address bar.",
          "Every recipient gets their own link ID and secret, so one recipient's link says nothing about another's.",
        ],
        subheads: ["Its form", "What sees which part", "One per recipient"],
      },
      keys: {
        heading: "Keys",
        body: [
          "Two keys are derived from the secret with HKDF-SHA-256. Both are AES-256-GCM keys that the browser marks as non-extractable: the page can use them, but can't read them out.",
          "The signal key encrypts the setup messages. Its salt is the link ID.",
          "The file key encrypts every frame between the two ends except the first, INIT, which carries only the random transfer ID. The file key's salt is made of two random values: that transfer ID, which the sender picks for every attempt, and an attempt ID that the recipient's page picks for every new connection. So neither a retried transfer nor a replayed first frame ever reuses a key and nonce pair.",
        ],
        subheads: ["Two keys", "The signal key", "The file key"],
      },
      signal: {
        heading: "Connecting the two browsers",
        body: [
          "The sender's page opens a WebSocket to our server and registers its link IDs. When the recipient opens their link, their page joins with the link ID and a random attempt ID, new for each page load and each retry. The server pairs at most one recipient page with a link at a time and tells both sides.",
          "The browsers then set up a WebRTC connection. The offer, the answer and the network candidates are encrypted with the signal key before they reach our server. Each message is bound to its link, attempt and direction, so the server can't read or change the messages, unless you paste the link after one of our Slack commands or into a mail to limit@relay.fidant.se. The server also can't send a message back to the side that sent it, move it to another link or replay it into another attempt. Replaying old messages can at most make one attempt fail, which dropping them would do anyway.",
          "This matters beyond privacy: the setup messages carry the fingerprints of WebRTC's own DTLS encryption. Because the server can't change them, it can't put itself between the two browsers. All of this rests on our server not having the key.",
          "That is what the safety number is for. Each browser makes a new certificate for every connection. The recipient's browser sends a commitment to its fingerprint, a hash, before the sender's browser makes its offer. Both browsers then compute six digits from the two fingerprints of their own connection. With someone in between there are two connections, so the two screens show different numbers. Because of the commitment, a party in the middle can only guess: one chance in a million per connection. The number is shown on screen only, never sent or stored.",
          "With a safety number on a link the sender made, the recipient reads their number aloud and the sender compares it. Nothing about the file is sent until both have said it matches, and “It differs” on either side stops the attempt. On such a link, once the recipient's browser has answered an offer, it makes a new connection only when the recipient clicks a button that starts over, such as Try again, or reloads the page, with two exceptions: it joins again by itself after the sender allows our relay, and when the sender comes back after losing the connection to our server, together at most 4 times before the recipient has to do so again. Someone in the middle can fake those messages, so each time the recipient opens or reloads the page or clicks such a button allows up to 4 more guesses with no failure shown and no further click. Once an offer on a link had the safety number on, the recipient's page takes nothing from a later connection without it until the page is reloaded, since the sender can't turn it off for a link. Recovering a dropped route, described below, keeps the same connection and the same number. The sender's page stops offering a link after 5 attempts that ended before both confirmed, each limited to 5 minutes. An attempt the sender's page stopped because the two pages run different versions doesn't count: no safety number was shown. On a request link for one person, each side shows at most 5 numbers, since someone in the middle could learn each of them. After 5 connections, the page of the person who asked connects again only when they click, and the submit page has to be reloaded. The page of the person who asked still connects to a sender whose number they have answered or whose reply it took. The submit page still connects if the person submitting said that the number matches, or once the reply was taken. Neither shows more numbers then. The check shows that nobody sat between the two browsers. It can't show that the page code itself is honest.",
          "If the connection to our server drops, both pages try to reconnect by themselves. The sender's page registers its links again. A recipient who was still connecting tries again a few times before giving up. If the sender's connection to our server drops before the recipient has pressed Receive, the recipient's page waits up to 15 seconds for the sender and then starts over on a new connection, with a new safety number if the link has one. For a minute after our server starts, it tells a recipient whose link it doesn't know yet to wait. So the recipient keeps trying while the sender's page registers the link again. A transfer that has already started doesn't need our server and carries on, as long as the route between the browsers holds.",
          "If the route between the two browsers drops while their connection is open, the pages try to get one back without starting over. The recipient's page sends its join to our server again, and the server gives both pages the connection details again. The sender's browser then looks for a route again on the same connection, with a new offer and answer, encrypted like the first and checked against the same two certificates. The keys and the safety number stay the same, and the transfer goes on where it stopped, with no click. This never adds the relay to a connection that didn't already use it. If no route comes back within 30 seconds, the attempt ends as a lost connection, and Try again continues a file's download, unless all of it had arrived. It needs both pages' connections to our server. A change of network can break a page's connection to our server too. Once the browsers' connection has opened and the sender's page can tell its route, our server gives each page a random token, and a page whose connection to our server drops connects again and uses its token to take its place in the transfer back. Our server keeps that place for up to 30 seconds after a connection drops without closing, and a page that closes frees it at once. If the page doesn't come back in time, the transfer ends as a lost connection. The repeated join shows our server that this transfer's connection dropped, and when. A page that takes its place back shows it that its new IP address belongs to the same transfer. We have tested the recovery only in Chromium, with a route cut for about 6 to 8 seconds; Firefox and Safari are untested. We have tested taking a place back with a connection cut inside the browser, and in Chromium with a page whose public IP address changed behind a simulated home router in the middle of a transfer. A real change of network, such as from Wi-Fi to mobile data, is untested.",
          "The first setup message each browser sends says which version of the transfer format its page uses. If the versions differ, the browsers don't connect and nothing about the file is sent. Pages that have this check then say which of the two needs a reload. Every page of a release sends the same version, so the version reveals nothing about the transfer.",
        ],
        subheads: [
          "Pairing the two pages",
          "The setup messages",
          "",
          "The safety number",
          "",
          "If the connection to our server drops",
          "If the route drops",
          "Different versions",
        ],
      },
      layers: {
        heading: "Two layers of encryption",
        body: [
          "WebRTC encrypts the connection between the two ends with DTLS. Fidant doesn't rely on that alone: every frame after INIT is also encrypted with AES-256-GCM under the file key, which only the two ends have, unless you paste the link after one of our Slack commands or into a mail to limit@relay.fidant.se.",
          "Each frame starts with a 10-byte header with its version, kind and sequence number. The header is authenticated with the frame, and the nonce is built from the direction and the sequence number, so the two directions never share a nonce. A browser accepts only the next sequence number, so a dropped, reordered, repeated or altered frame stops the transfer.",
        ],
        subheads: ["Two layers", "Frames and nonces"],
      },
      frames: {
        heading: "The transfer, frame by frame",
        body: [
          "When the sender chooses what to send, up to 10 files and secrets together, their browser puts a short list in front of them, with each one's name, type and size, and computes the SHA-256 checksum of the list and the items together. Both pages show that checksum, so it differs from what a checksum tool gives for a saved file. A reply to a request gets the list too, with one entry for each file or text.",
          "INIT: the sender sends the transfer ID. It is the only frame not encrypted. Changing it changes the file key, so the next frame fails to decrypt. Replaying it in a later attempt doesn't work either, because the recipient's new attempt ID changes the key.",
          "CHECK: with the safety number on, each side's answer, encrypted, once the person on that side has compared the numbers: matches or differs. META waits for both answers.",
          "FORM: only on a request, what the requester's page asks for, up to 10 files, texts and choices, each with its label, each choice with its options, the requester's name if they gave one, and whether it is a group request, encrypted and padded to a fixed size, so the number and length of the labels and options, whether there is a name, and whether it is a group's, don't show. The page sends it on every attempt, and the sender sends META only after it.",
          "META: the name, size and type and the sender's typed name, encrypted. Since a list always comes first, the name and type say only that, so the recipient sees the sender's typed name and the size, and chooses Receive or Decline.",
          "ACCEPT or DECLINE: the recipient's answer, encrypted. ACCEPT also says where to start: at the beginning, or after the part of the file a dropped connection left with the recipient. It proves that the recipient has the key. No file data is sent before it. DECLINE can also come after ACCEPT: from the requester's side, to stop a submission that stalls on a group request, or from the CLI, when the files are larger than it takes.",
          "CREDIT: how many chunks the sender may send, encrypted. The recipient grants 128 at a time and more as it writes them, so a slow recipient never has more than about 6 MiB waiting. A sender that gets further ahead than that is stopped.",
          "CHUNK: the list and the files or secret in frames of equal size, up to 48 KiB each, from where ACCEPT says. So the recipient's browser learns how many items there are, their names and types, and whether a secret is among them, only after Receive.",
          "END: the exact size of all that was sent and the checksum computed when the file was chosen.",
          "RECEIPT: the checksum the recipient computed from what arrived. The sender counts the file as delivered only when it matches. It isn't proof that the file arrived: END already carries the checksum, so a modified recipient's page, which has the key anyway, can skip every chunk and send the checksum back.",
        ],
      },
      check: {
        heading: "Checking the file",
        body: [
          "The recipient's browser hashes the file as it arrives, and checks the size, the number of chunks, the padding and the checksum against END. Only when everything matches is the file finished. A frame that fails to decrypt, a checksum that doesn't match or any other failed check throws away what was written. Before it writes anything, it checks the list: 1 to 10 items, names and types that META would take, and sizes that add up exactly. A list that fails stops the transfer the same way.",
          "A lost connection that doesn't come back (see Connecting the two browsers) is different. If all of it had arrived and the checksum matched, the page finishes the file and shows it as received, and says that the sender wasn't told. There is nothing to try again. If only a part had arrived and every frame so far checked out, the recipient's page keeps what arrived, in memory or in the file they chose to save to, and Try again continues from there. Try again makes a new connection with a new key. If the sender offers the same file again, with the same name, size, type, chunk size and sender's name, the page doesn't show the offer or a save dialog again. It tells the sender how much it already has, so only the rest is sent. With the safety number on, the number is still compared first. The checksum covers the whole file, so if the rest doesn't belong with what already arrived, the check fails. A different offer starts from the beginning, and so does a shared secret sent alone. Only that tab can continue it, and the page also keeps it while the sender is away or the link isn't active. It discards it on endings such as a failed check or a used link. When the tab closes or reloads, what was in memory is gone. What the browser then does with an unfinished file from the save dialog hasn't been tested yet.",
          "Desktop Chromium browsers such as Chrome and Edge can write the file straight to a place on the disk the recipient chooses. The page opens the save dialog right after Receive, once the list has named the file. For two or more files it asks for a folder instead, and saves each file there under a new name, so nothing already in it is replaced. If the browser no longer allows that, or the recipient closes the dialog, the page shows a Save or Choose a folder button and Stop. Stop ends the transfer, and the sender sees that it didn't arrive. Other browsers collect it in memory and start the download at the end, with a Download button for each of several files, and for a file over 256 MiB the recipient is warned first. The download is always marked as plain binary data, whatever type the sender claims, so a file can't run as a web page on Fidant's site.",
          "Names are refused if they contain control characters, line separators, Unicode direction controls, blank filler characters or long runs of spaces. So a name ending in .exe can't be made to look like one ending in .pdf.",
        ],
      },
      padding: {
        heading: "Hiding the exact size",
        body: [
          "Anyone who can see the encrypted traffic, such as the networks on the way or our relay, sees how big the frames are. So the size is rounded up with the Padmé scheme, which adds at most 12 %, and then to whole chunks. Every chunk frame has the same size, and the padding is zeros that the recipient checks. A download that continues after a dropped connection sends only the rest, in frames of the same sizes, so someone who sees both attempts can add them up to at least the rounded size of one whole transfer, more by any chunks sent twice.",
          "The exact size travels only inside the encrypted META and END. META always has the same size. The name sits in the bundle's list, which counts toward the rounded size, so a very long name can, rarely, move it up to the next rounded size, as a file up to about 1 KiB larger would.",
          "A shared secret is at most 32 KiB, and a shared secret sent alone is padded to exactly one chunk. The longest one, with the list in front of it, still stays under 32 KiB. The app enforces this: if a connection only allows messages too small for a 32 KiB chunk, the secret isn't sent over it, and the sender sees that it wasn't sent. Without a safety number nothing at all is sent over such a connection. With one, the two people compare the number first, as for a file, so whoever holds the link can't tell a secret from a file before both have confirmed. With every browser we tested in November 2026 (Chromium, Firefox and WebKit), the chunk is 48 KiB. So every shared secret sent alone looks the same on the wire, whatever its length, and the same as any file of up to 48 KiB sent in one attempt. A transfer that continues after a drop can need no chunk at all on the new attempt. In a browser, a shared secret sent alone never continues: it always starts over. A secret sent with files or other secrets isn't padded on its own: it travels in the same chunks as them, and only the total is rounded, so its length is hidden only among their sizes.",
        ],
      },
      travel: {
        heading: "How the file travels",
        body: [
          "Both browsers usually start with only our STUN service, so WebRTC tries the direct routes first, without the relay. The direct routes go over the local network, or through each side's public address, which the browser learns from our STUN service. The file then goes straight between the browsers. Both pages show whether the connection is direct or goes through our relay, or nothing if the page can't tell. If a page saw our relay carry part of a transfer, it keeps saying so until the transfer is done and after. The page goes by what the browser reports, so if someone took over our server or our relay, they could make a relayed connection look direct. That alone wouldn't let them read the file.",
          "On both direct routes, each browser's request shows our STUN service its public IP address. The two browsers ask at about the same time, so our STUN service can usually tell which two addresses belong together. The browsers usually add the relay if you allow it, the relay is available and nothing has connected 3 seconds after the recipient answers. The relay can then learn that the two addresses belong together.",
          "On every route, each browser sees the other's IP address, like on a video call.",
        ],
      },
      relaying: {
        heading: "When the relay is used",
        body: [
          "When no direct route works, which is common on mobile data and office networks, the traffic can go through our TURN relay in Stockholm. The relay is off unless the sender allows it. The browsers add the relay only if the sender allowed it before that connection started, the relay is available and nothing has connected 3 seconds after the recipient answers. There are two exceptions. When the sender allows the relay for one link after it couldn't connect directly, or an earlier try with the relay allowed failed to connect, the recipient's browser adds the relay from the start of the new connection. And when the sender's browser finishes looking for its own addresses within half a second and finds none, for example because it is set to connect only through a relay, it adds the relay at once. A page opened before we began adding the relay this way still reserves relay addresses from the start, until it is reloaded.",
          "To add the relay after those 3 seconds, the browsers start the connection setup again, with a new offer and answer, encrypted just like the first. A direct route can still win after that. So a connection that needs the relay usually starts about 3 seconds later. A direct route that is still connecting 3 seconds after the recipient answers, for example on a network that loses many packets, may end up on the relay when the sender allowed it.",
          "The relay forwards encrypted packets. It can't decrypt them and doesn't store them.",
          "To use the relay a browser needs credentials, which our server creates only while the sender allows the relay: each time it pairs two pages, and again each time a recipient's page asks after a dropped route, and gives only to the two paired pages. A relay connection can start with them for 5 minutes, and can then run longer. Our server checks every minute that the relay can carry traffic, and offers it once a check passes. The server stops offering it after two failed checks in a row. The relay gets the secret behind the credentials from our server, through the load balancer, sealed to a key that the relay signs with its certificate's key, so that only the relay can open it. Our server hands it out to any key signed that way, so whoever controls the relay's name, its address or that certificate's key can get it too. The secret lets its holder use the relay, not read your files.",
          "Browsers reach the relay over UDP, or over TLS on port 443 where a network allows only web traffic. The relay forwards only over UDP, and only from its own address. It refuses to forward to other machines on private or internal networks, with one accepted exception: the relay's own box (see decision 0007). It also limits how many relayed connections run at once.",
          "Once the estimated cost of the month's traffic through our relay and, until we deleted the box, our old app box reaches our budget, the relay and our STUN service switch off. They stay off until the month ends, unless we switch them on again sooner, for example by raising the budget. Until then, a new transfer connects only where it can without them, for example on the same local network, and often fails elsewhere.",
        ],
      },
      norelay: {
        heading: "Allowing the relay",
        body: [
          'The relay is off unless the sender allows it. Ticking "Use our relay if needed" before sending allows it for that whole send. Otherwise our server gives the send no relay credentials, only the STUN address, so an unmodified browser can\'t use the relay.',
          "When a link hasn't connected 3 seconds after the recipient answers and the relay is available, the sender's page asks the sender to allow the relay for that one link, with a sound and, if notifications are on, a notification. On a slow network, the sender's browser may by then be receiving the recipient's connection checks on a direct route. The page then keeps trying, and asks only if that route fails or drops, if nothing has connected 10 seconds after the recipient answers, or if the connection isn't ready 20 seconds after our server paired the two pages. Firefox doesn't tell the page about those checks, so there it asks after 3 seconds. If the sender has ticked the box by the time it would ask, the page allows the relay at once instead. Our server told both pages that the relay is available, so the recipient's page waits instead of giving up. When the sender allows it, the page tells our server which link, the recipient's page connects again by itself, and that new connection gets relay credentials. Our server keeps the allowed links in memory while the sender's page is connected and never logs them.",
          "The sender's browser also enforces the choice itself: it starts the connection without relay credentials, whatever our server sends. As a backstop, if the sender's browser still sees a relayed connection, it ends it. The backstop is best effort: a modified recipient can hide that its side goes through a relay. The sender's browser also says in the encrypted offer whether the sender allows the relay. Unless the offer says yes, the recipient's browser goes on without a relay and reserves no address on one, whatever our server says. That doesn't hold if you paste the link after one of our Slack commands or into a mail to limit@relay.fidant.se, nor on a request link, where a hostile server could take the sender's place. A sender's page opened before we added this says nothing, and the recipient's browser takes that as a no. Both browsers use only the relays and the STUN service that the page itself names. The one exception: while we have taken our relay out of that list, a page uses the STUN service our server names. A page opened before we added one of these checks doesn't make it until it is reloaded.",
          "The limit: a modified recipient can still send its side through our relay with credentials from another pairing, or through any public relay. That recipient has the key anyway. The choice decides which infrastructure carries the encrypted traffic, not who can read the file.",
        ],
      },
      recipients: {
        heading: "Several recipients and one-time links",
        body: [
          "One send can go to up to 256 people. Each has their own link, key, connection and transfer.",
          "A link counts as used only once the recipient's RECEIPT matches. After that it is refused. A link that is already connected in one tab is refused in another, and so is a link that has had 10 connection attempts in the current 30-second window. A recipient's page that asks again after a dropped route counts as an attempt, but keeps its connection if it is refused.",
          "Until then the link can be opened again: after a decline, a dropped connection or a failed check. After a dropped connection, Try again in the same tab continues a file's download where it stopped if it can, unless all of it had arrived. Every new attempt has a new transfer ID and attempt ID, and so a new file key. A link with the safety number on stops working after 5 attempts that ended before both people confirmed the number. An attempt the sender's page stopped because the two pages run different versions doesn't count.",
          "The file or shared secret isn't stored along the way, so a link works only while the sender's page is open. When it closes, our server forgets its links within a minute. A phone can pause the page while the sender uses another app. Its links then stop working within about a minute, and the same links work again once the sender is back on the page. If a file the sender chose is changed, moved or deleted, their browser may not be able to read it any more. When a read fails, the send page says so and stops hosting the links that haven't got the file, so whoever opens one is told the link isn't active. A transfer already under way finishes if it needs no more of the lost file and the checksum was ready, and otherwise fails. The page a request link opens stops the submission instead, asks for that file again and keeps the other answers.",
        ],
        subheads: [
          "Up to 256 people",
          "When a link is used up",
          "Opening it again",
          "While the sender's page is open",
        ],
      },
      secret: {
        heading: "Sharing a secret",
        body: [
          "The send page sends each secret that the sender types or pastes after Add secret, up to 10 on one link. A shared secret is sent the same way as a file: the same keys, frames, checks and one-time links. The shared secret isn't stored along the way, so the sender's page must stay open until each recipient has it. The progress it shows counts only the files, so it doesn't show a secret's length. When several secrets arrive on one link, the recipient's page numbers them in the order the sender added them.",
          "The sender's browser turns the shared secret into a file that exists only in memory, with a fixed name and a type that marks it as a shared secret. META says only that it is a bundle, and the name and type travel in the list inside the first encrypted chunk. A shared secret can have up to 10,000 characters, which is at most 30,000 bytes.",
          "The text box tells the browser to turn off spell checking, autocorrect, automatic capitals, autocomplete, writing suggestions and translation for it.",
          "The send page sends a shared secret with the list in front of it, like a file, so the recipient first sees only the sender's typed name and a size, and chooses Receive or Decline. After Receive the list says it is a shared secret, which the recipient's browser accepts only with exactly that type and at most 32 KiB. A shared secret that answers a request comes with the list too. After Decline the link still works.",
          "Receive keeps the shared secret in the browser's memory, never in a save dialog or a download. Only once the checks against END pass is it decoded and shown, as plain text with translation off. The page inserts it as text and never reads it as HTML. It isn't in a form field, whose contents a browser can save with the session. The Copy secret button puts it on the clipboard.",
          "Our server and relay handle a shared secret like any file. Our site links to the send page at one address, /send, for a file and for a secret. A link that opens it for a secret adds #secret, which browsers never send. So when the page is loaded there, by typing its address, reloading or following a link, the CDN that delivers it sees that someone opened the send page, and from which IP address, but not whether they send a file or a secret. There are two exceptions. The CLI's fidant browser opens the page at /send/file, in Swedish /sv/skicka/fil, which no link on our site leads to, so the CDN sees that the CLI hands over a file. And a browser that doesn't have the script that computes checksums in its cache fetches it again when more than 4 MiB is added, which shows that a file was added. Our server sees no page loads. The page then opens one signaling connection to our server, whatever it sends, and moving to it inside the app opens it too. The server never gets the shared secret or its length, unless someone types it, or pastes its link, after one of our Slack commands, which Slack sends to us. A connection doesn't say whether it carries a file or a secret, and neither does the address /send, so AWS, which runs both the CDN and our load balancer and sees both, can't tell from those two which the visitor sends. The CDN, its firewall and our load balancer have their request logs off, AWS's security analytics included, but CloudFront's own reports keep each day's most requested page addresses, which can include this page's, with no IP addresses. CloudFront's plan has also counted each hour how many requests look automated and how many don't. AWS doesn't say how long it keeps those counts, and we don't know yet whether it still counts with security analytics off. What we can see of them holds no IP address, page address or browser details.",
        ],
        subheads: [
          "How it is sent",
          "Size and type",
          "The text box",
          "What the recipient sees",
          "Showing it",
          "What our servers and AWS see",
        ],
      },
      slack: {
        heading: "Starting from Slack",
        body: [
          "Our Slack app has three commands: /fidant and /fidant-secret open the send page with the secret box shown, and /fidant-file the send page ready for a file. The app asks Slack only for its commands: it can't read messages and has no buttons. Its bot user, which Slack requires for commands, only gives it a name in Slack, and nobody can send it messages there. Slack sends each command to our server at sto.signal.fidant.se, in Stockholm, which checks Slack's signature before it reads the command and logs nothing about the request. From the command it reads only which one it was, the channel and workspace names, your Slack user ID, and Slack's address for replying there. Until it has answered, it also holds the IP address the request came from, which is Slack's, not yours, to count requests. Its reply, which only you see, links to the page with those names, your user ID, that address and the time after the # sign, signed by our server. Browsers never send that part to us, but the address bar and history keep it.",
          "Slack also sends the names and IDs of the user, channel and workspace, and whatever was typed after the command. A secret, a file name or a link typed there by mistake reaches our load balancer and server inside Slack's request. The server never uses it, logs it or sends it back, but Slack keeps it, so the reply says never to type one there.",
          "When the page opens from the reply, it checks the signature with our server's public key, that the link is less than 30 minutes old and that Slack's address is on hooks.slack.com. You then create a link for the channel for each person who should get it, and each link's card offers “Post in #channel”, naming the channel and the workspace, unless the channel's name is directmessage, the name Slack gives a direct message, or privategroup, the name Slack is reported to give some private channels, because those names don't tell you where the post would go. Then you copy the link instead. The button sends that link, after a line that mentions you and a line saying it works once and only while your page is open, from your browser straight to Slack, which posts it in the conversation for everyone there. The post never passes through our servers, but Slack keeps it, key included. Never the file, its name or the secret: they leave your browser only encrypted. Slack takes five posts per command within 30 minutes, so after that, or when a post fails, the card offers copying only. After a security incident it can offer only copying for a while, until the page trusts a new key.",
          "Anyone can add the app to a workspace from fidant.se/apps/slack. The app isn't listed in Slack's Marketplace, so Slack shows “App not approved by Slack”. After you allow it, Slack sends your browser to our server with a one-time code, and your browser's history can keep that address. Our server sends the code back to Slack once, with the app's own secret, to finish the install. This is the only call our servers make to Slack. Slack answers with a token for the workspace, the workspace's name and ID (and its enterprise's, on Enterprise Grid), the Slack user ID of the person who added the app, the bot user's ID and the app's ID. Our server reads none of it except whether the install worked, and drops all of it without using, keeping or logging it, so we keep no Slack token. Our server logs only whether the app was added, and then sends your browser to a page that says so. Slack keeps who added the app to which workspace, and when.",
        ],
      },
      site: {
        heading: "The site itself",
        body: [
          "The site is served only over HTTPS, and browsers are told never to use plain HTTP for it. Sending and receiving refuse to run without a secure connection.",
          "A Content Security Policy lets the pages load code, styles and fonts only from our own site, and connect only to our own site and our server's own address, and stops other sites from showing them in a frame. The send page, in English or Swedish, may also connect to hooks.slack.com, for “Post in #channel”. The send page, in English or Swedish, when it is opened by loading the address the CLI opens (or the Swedish one a Swedish browser is sent on to), may also connect to 127.0.0.1 on your own computer, and a page you move to from it without reloading keeps that. It uses 127.0.0.1 only to read a file the CLI hands it and to tell the CLI when you chose something else instead, but the policy would let our code on that page reach any service on your own computer that answers such requests. There are no cookies, no third-party scripts and no trackers.",
          "The setup WebSocket refuses connections opened from other sites. Limits protect the server from overload: connections in total and per address, messages per connection, pairings per link, links per sender and the size of each setup message.",
        ],
      },
      limits: {
        heading: "What it doesn't protect against",
        body: [
          "The link is the key. Anyone who gets a link can open the file or shared secret behind it until the link has been used. Send each link only to the person it is for, over a channel you trust.",
          "Your browser runs the code we serve it, from our storage at AWS through its CDN. We can change that code, and so can AWS, the automated jobs that release our code and set up our AWS services, and GitHub, which runs those jobs. Different code could read files, and could skip the safety number. The code is public, but browsers can't yet check that what they got matches it.",
          "The sender's name is typed by the sender and not verified, and neither is the name someone gives when they request something.",
          "A request link from the Request a file page holds no key, but anyone who reads it can send you a file of their own, and every sender that connects before the page takes a reply learns your IP addresses, that the page is open, the labels and options of what you asked for and any name you gave. The page takes the first reply with up to 32 MiB of files without asking you, from whoever sends it, unless you pasted a key fingerprint before the sender replied and it doesn't match, or the link asks for a safety number you haven't confirmed and no pasted fingerprint matches. A hostile server can do the same by swapping the sender's key. Only comparing the key fingerprint or the safety number shows whether the sender is the one you expect. On a group request, which has no fingerprint, anyone with the link can submit as often as they like, and every sender that connects while the link collects learns the same, each time.",
          "If you submit to a request link, what you submit goes to whoever made that link, and they learn your IP addresses. Someone who swaps the link on its way to you gets it instead. Choose Safety number on the submit page, or use fidant submit --check, and compare the number by phone or in person to find that out before anything you submit is sent. If they see no number, don't send. On Link, in a CI job and on a group's link, nothing checks it.",
          "The other browser sees your IP address. Each browser asks our relay for its public address, so the relay sees both IP addresses and can usually tell that they belong together. The networks on the way, and our relay when the file goes through it, also see when the transfer happens and roughly how big the file is. Our server sees both IP addresses, which recipient connects to which sender and when, and how many recipients a sender has. If a transfer's connection drops and the recipient's page asks our server again, it sees that too, and when. If a page's connection to our server drops and the page takes its place back, it sees that the new IP address belongs to the same transfer. AWS's load balancer in front of our server sees all of this as well, because it decrypts the connection. The CDN sees which pages each IP address loads, including the link ID in the address of a recipient's page or of a request link's page. So our server learns who sends to whom, though not what, unless you paste the link after one of our Slack commands or into a mail to limit@relay.fidant.se.",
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
    how: {
      title: "How it works",
      lede: "What happens to your file, step by step. In short: your browser locks it in a box, and the key to the box is in the link you share.",
      sections: {
        stays: {
          heading: "Your file stays on your computer",
          body: [
            "When you post a parcel, you hand it in at the post office. Here you hand nothing in: the file you choose isn't uploaded anywhere.",
            "Your browser locks it in a box before it leaves your computer.",
          ],
        },
        secret: {
          heading: "A secret is sent like a file",
          body: [
            "Add secret on the send page takes up to 10,000 characters, such as a password, and sends them locked in your browser like a file.",
            "The recipient's page shows it as text. It never becomes a download.",
          ],
        },
        link: {
          heading: "You get a link with the key inside",
          body: [
            "The file travels in a locked box, and the link is how you give someone the key. Each person gets their own link, and each link works once. You send it yourself, for example by email or chat.",
            "The key that unlocks the file is the part after the # sign. Browsers never send that part to us, so we never see the key, unless you paste the link after one of our Slack commands or into a mail to limit@relay.fidant.se.",
            "Anyone with the link can open the file. Send each link only to the person it is for.",
          ],
        },
        open: {
          heading: "They open the link while your page is open",
          body: [
            "Sending a file is like handing over a locked box in person. There is no post office to hold it: the file isn't stored along the way, so your page must stay open until they have it.",
            "Our server helps the two browsers find each other, like an operator connecting a phone call. It passes on a few small messages. Those that set up the connection are locked, so it can't read them, unless you paste the link after one of our Slack commands or into a mail to limit@relay.fidant.se.",
            "They see the file's size and choose whether to receive it. Only then do they see its name.",
          ],
        },
        direct: {
          heading: "The file goes straight to them, locked",
          body: [
            "When the networks allow it, the file goes straight from your computer to theirs, like a locked box you hand over in person. It stays locked the whole way.",
            "Their browser unlocks it and checks that it is exactly the file you sent.",
            "Like on a video call, each device can see the other's internet address.",
          ],
        },
        relay: {
          heading: "Sometimes it goes through our relay",
          body: [
            "You can't always hand the file over yourself. Some networks can't connect directly to each other, which is common on mobile data and office networks.",
            "Then the sender can allow our relay, which works like a courier carrying a locked box without having the key. If the relay is available, the file goes through it instead, still locked.",
            "The relay can't open the box and doesn't keep it.",
            "Like a courier, it sees both addresses, here the internet address of each device, and roughly how big the file is.",
          ],
        },
        never: {
          heading: "What is left behind",
          body: [
            "We never see your file, its name or the key that unlocks it, unless you type them after one of our Slack commands or put them in a mail to limit@relay.fidant.se, or paste the link in either place. Our relay never sees the key at all.",
            "Our server, our relay, AWS and the two browsers keep a few traces, and the recipient keeps the file.",
          ],
        },
        encryption: {
          heading: "It is locked twice",
          body: [
            "Your browser locks the file in a box, with a key that comes from the link. Without the link, nobody can unlock it.",
            "The connection between the two browsers is locked as well. So on its way, the file is in a locked box inside another locked box.",
          ],
        },
        protection: {
          heading: "What protects you, and what doesn't",
          body: [
            "Each risk, and what in Fidant stands against it.",
            "And the risks Fidant can't protect you from, such as someone else getting hold of the link.",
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
        skip: "Skip the menu",
        start: "Get started",
        apps: "Apps",
        depth: "How it works",
        details: "Details",
        intro: "Introduction",
        send: "Send",
        request: "Request",
        slack: "Slack",
        cli: "CLI",
      },
      /** /how: what Fidant is, for someone who has just heard of it. */
      intro: {
        title: "What Fidant is",
        lede: "Fidant sends a file or a secret straight to the person you choose, like handing over a locked box in person. No account, and nothing is uploaded.",
        sections: [
          {
            id: "direct",
            heading: "Straight from you to them",
            body: [
              "There is no post office in between that holds on to the box. The file goes from your browser to the recipient's browser and isn't stored along the way, not by us and not by anyone else.",
            ],
          },
          {
            id: "link",
            heading: "Only the link opens it",
            body: [
              "Your browser locks the box before it leaves your computer. The key is in the link you share.",
              "The lock is encryption: your browser encrypts the file, and it stays encrypted the whole way. The key comes after the # sign in the link, and browsers never send that part to any server when they open the link.",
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
              "You hand the box over yourself, so keep your tab open until the file has arrived. Each recipient gets their own link, which works once.",
              "Fidant is an open-source proof of concept, with no ads, no accounts and no tracking. Anyone can read the code.",
            ],
          },
        ],
        send: "Send a file",
        secret: "Share a secret",
      },
      /** The Details pages (DETAILS in pages/how/step-list.ts): the full technical text behind the steps. */
      detailPages: {
        tech: {
          title: "The words, explained",
          lede: "Fidant is built on WebRTC, the technology browsers use for video calls. This page explains it and the other technical words on these pages, such as STUN and TURN.",
        },
        risks: {
          title: "Risks and protections",
          lede: "Each risk, what in Fidant stands against it, what it can't protect you from, and what is planned.",
        },
        verification: {
          title: "Verification",
          lede: "How the recipient's browser checks every piece and the whole file, what it keeps after a lost connection, and how it saves the file.",
        },
        masking: {
          title: "Masking",
          lede: "How Fidant hides a file's exact size and a secret's length from anyone who sees the encrypted traffic.",
        },
        transfer: {
          title: "Frames",
          lede: "Each frame the two browsers send, in order, from the first setup to the receipt.",
        },
        relaying: {
          title: "Using the relay",
          lede: "When the browsers add our relay, how the sender allows it, what the relay can and can't do, and when it switches off.",
        },
        routes: {
          title: "Routes",
          lede: "The routes a file can take straight between the two browsers, and what our STUN service learns from them.",
        },
        connecting: {
          title: "Connecting the browsers",
          lede: "How our server pairs the two pages, what it sees of their setup messages, how the safety number works, and what happens when a connection drops.",
        },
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
          lede: "How the send page shares a password or other text, how the recipient's page shows it, and what our servers and AWS can see.",
        },
      },
      /** /how/slack and /how/cli: how the apps work, with the apps' own pages at /apps. */
      docs: {
        slack: {
          title: "Fidant in Slack",
          lede: "How the Slack app's commands work, and what Slack and we see when you use them.",
        },
        cli: {
          title: "The CLI",
          lede: "fidant sends and receives files and secrets in a terminal on your own computer, or in a CI job you run, with the same encryption as the web app. This page covers what it does differently from the web app and what it leaves behind.",
        },
      },
      /** /how/request: how to request a file on the Request a file page (/request). */
      request: {
        title: "Request a file or secret",
        lede: "Make a link that asks someone to send you files or texts you name, for example from a CI job, and wait for it with the page open. Whoever has the link submits to it on the link's own page or with fidant submit.",
        cta: "Request a file",
        /** Ends "Reuse a form", before the link to the format, /request-template.txt. */
        templateFormat: "Building a form for someone else? The template link format is at",
        sections: [
          {
            id: "make",
            heading: "Make a request link",
            body: [
              "Open Request a file. If you like, give your name, which the sender sees marked as not verified. Add what you ask for, up to 10 files, texts and choices from a list of options, and give each a label the sender will see, then press Continue. In the next step, pick who submits and, if you like, a name for the link that only you see, then press Add link: the page makes that request link and waits on it. Add a link for each person or group you ask, up to 8 waiting at a time, then press Continue to see them. Remove ends a link's wait, and the link no longer works.",
              "The part after the # sign holds only a public key, so the request link holds no secret.",
            ],
          },
          {
            id: "give",
            heading: "Give it to the sender",
            body: [
              "Send the request link to whoever should send you the file.",
              "Anyone who has the link can send you a file of their own, and every sender that connects before the page takes a reply sees your labels and options and any name you gave, and learns your IP addresses and that your page is open. The page takes a reply with up to 32 MiB of files without your click, unless a fingerprint or safety number you check holds it, and keeps it in the tab until you press Download. A larger reply still needs your click on Receive.",
            ],
          },
          {
            id: "open",
            heading: "Keep the tab open",
            body: [
              "The request lives only in the tab. Closing or reloading it ends the request. A phone, and some browsers on a computer, can pause the tab in the background. The request link then waits too, and works again once you come back to the page. A browser short of memory may drop the tab and reload it when you return, which ends the request.",
              "On a request for one person, once what you asked for has arrived, the page stops waiting, and the request link no longer works. While it holds a file you haven't downloaded, the page asks before you close the tab.",
            ],
          },
          {
            id: "check",
            heading: "Check who connected",
            body: [
              "A sending job can give you a fingerprint of its key. Paste it into the page: until it matches the sender the page is connected to, the page holds the reply and Receive stays off. Paste it before the sender replies.",
              "Or pick Safety number when you add a link for one person. When the sender connects, your page shows six digits and asks whether the sender sees the same. Compare them by phone or in person. Until you say they match, the page takes nothing they send. If they differ, someone may be in between: decline it.",
              "The sender can also choose to compare before they send. If they ask you for the number, read it to them from the link's card, by phone or in person.",
              "The name the sender gives itself isn't verified.",
            ],
          },
          {
            id: "group",
            heading: "Collect from a group",
            body: [
              "To collect from many people with one link, such as a lunch order or signed forms from a class, pick A group under Who submits before you press Add link. A group request takes up to 32 MiB of files from each submission and keeps them only in the tab: nothing reaches your disk until you press Download.",
              "Anyone with the link can submit, as often as they like. The page takes each submission without your click and lists it with the sender's name, which isn't verified. There is no key fingerprint to check.",
              "Keep the tab open while you collect. The request ends, and the link stops working, when you press Stop collecting, when it has as many submissions as you chose under Stop after (100 unless you or a template link set another number) or when you close the tab. After you press Stop collecting, or when the link is full, keep the tab open and the link on the page if you want late senders to see that it has closed. The page can tell them for its 2 newest closed links, when the open links leave room. Otherwise their page can only say that it waits for yours.",
            ],
          },
          {
            id: "reuse",
            heading: "Reuse a form",
            body: [
              "To ask for the same things again, press Copy template link under the form. Keep the link as a bookmark or a note, or share it with your team. Opening it fills in the form again, and picks A group, with the number of submissions it stops after, if you had picked it when you copied the link.",
              "The template link holds your labels and options and, if you picked A group, that choice and the number of submissions, if you set it below 100, so anyone who reads it can read all of that. It holds neither your name nor a key, and can't open a request.",
              "Anyone can write a template link, so check the fields, what is picked under Who submits and the number after Stop after, before you make a request link.",
            ],
          },
        ],
      },
      /** /how/send: the short version, for someone who just wants to send something. */
      send: {
        title: "Send files and secrets",
        lede: "Send files, secrets or both from your browser. No account, and nothing is uploaded.",
        sections: [
          {
            id: "choose",
            heading: "Choose what to send",
            body: [
              "Open the send page and add files, secrets or both. They stay on your computer and are encrypted in your browser.",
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
              "When they open it, what you sent goes straight from your browser to theirs. There is no post office in between: it isn't stored along the way, so keep your tab open until it has arrived.",
            ],
          },
          {
            id: "receive",
            heading: "Receiving",
            body: [
              "Open the link you were sent. The sender's tab must still be open. Your browser uses the key in the link to unlock what you were sent, and checks that it arrived intact.",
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
        never: "Traces",
        protection: "Protection",
      },
    },
  },
};

export type Technical = (typeof en)["technical"];
