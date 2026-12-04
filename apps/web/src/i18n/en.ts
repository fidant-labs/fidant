// English text of /how's technical detail and of /apps/cli, which only those pages load. The rest is in
// site-en.ts.
// sv.ts must have the same keys; messages.test.ts checks it.

import type { Line } from "../how/traces.ts";
import type { Section, Sections } from "./site-en.ts";

/** A place on the /how/traces explorer and the traces it keeps. */
export type Place = {
  name: string;
  kept: string;
  never: string;
  lines: readonly Line[];
};

export const en = {
  // A reader's version of docs/how-fidant-works.md, the source of truth. Change both together.
  technical: {
    // The `fidant` command's page, /apps/cli. Its title and lede are in site-en.ts.
    cli: {
      sections: [
        {
          heading: "What it does",
          body: [
            "fidant <file> sends a file, and fidant --secret a secret text, from your own computer. It runs the same code as the Send a file and Share a secret pages: the same links, keys and encryption, over a direct connection to each recipient's browser, or, if you allow it and no direct route connects, through our relay. The recipient opens the link in the usual page. When the command sends, the file's protection rests on the code in your own copy of it and its dependencies, not on the code our site serves.",
            "In a terminal it opens a menu, where you choose whether the relay may be used or asked for per link, add recipients, copy, view or share each recipient's link and follow each transfer. It copies a recipient's link to your clipboard when you press c, and shows it when you press v, until you press v again, press Esc or move on. On a Mac, s opens the Mac's share menu with the link, the one the Share button on the send page opens, and you pick where it goes, such as Messages, Mail or AirDrop. The command hands the link to the program that opens that menu through a pipe, never in its arguments, which other users of your computer could read in the list of running programs. With --print-links it opens no menu: it prints one link for a script to pass on, or, with --to, one line per name with the name, a tab and that recipient's link, only into a pipe or a file, never onto the terminal, and in CI only into a file. With --to, run in the foreground of a terminal, you can press + while it sends, type a name and press Enter to print one more line for a new recipient. Each link goes to whoever opens it first. The command sends the names to no server: they go only into what it prints, never into a request or a setup message. Without a terminal, or with -y, it needs --print-links and otherwise stops. A secret comes from a pipe or from a hidden prompt, never from an argument, and a piped secret always needs --print-links.",
            "Without the menu, its exit status says how the send ended: 0 when the recipient's checksum matched, 20 when they declined, 21 when the transfer failed, 124 when nobody took it before --wait ran out (10 minutes unless you set it), 2 for a bad or conflicting option or argument, 1 for any other error, and 128 plus the signal's number when a signal stops it, such as 130 after Ctrl-C. With several names, each recipient ends on its own, --wait counts for each of them, and the command ends when all have: 0 only when every checksum matched, otherwise 21 if any transfer failed, else 20 if anyone declined, else 124. Quitting the menu gives 0 only when every recipient's checksum matched.",
            "A few things the send page does are still missing from the command. fidant --help lists them.",
          ],
        },
        {
          heading: "Before it starts",
          body: [
            "Each run first asks the origin, fidant.se or the site you name with --origin, which versions of the command its pages work with: one GET /command.json over HTTPS, with no query, body or cookies, and nothing of your file, its name, a key or a token. It follows no redirect, and gives up after 10 seconds or 64 KiB.",
            "If your command is older than the minimum in the answer, it stops before it opens any connection or prompt, and says how to upgrade. If a newer command is out, it prints one line that says so: at the start without the menu, and after the menu closes with it. Only a request that gets no answer at all stops a send, because the links need the origin. With --browser the command goes on and leaves that to the page. Every other answer, such as a redirect, an error or text it can't read, lets the command go on as if no versions were published. So this check is no kill switch: a network that drops the answer lets an old command go on.",
            "To send, it then asks the origin where its pages connect for setup: one GET /signals.json, with the same limits, unless you named a server with --signaling or ran fidant --browser. If the origin answers 404, it publishes no list: for fidant.se the command uses the address it was built with, and for any other origin wss://<host>/signal. Any other answer, a redirect or a list it can't read stops it, and it suggests naming the server with --signaling.",
            "Those are the only requests it sends to the origin. It sends no HEAD / and nothing else. On a Mac, the share menu that s opens draws its preview from a title and icon the command gives it, and made no request of its own when we tried it on macOS 26.7.3. The app you pick there may fetch the link's page for its own preview (see Traces elsewhere). A secret you pipe in is read and checked before the first request. The hidden prompt opens only after it, so you never type a secret only to be told to upgrade.",
          ],
        },
        {
          heading: "Another signaling server",
          body: [
            "With --signaling wss://<host>/signal the command uses that signaling server instead of asking /signals.json. The address must have exactly that form. The server can be ours or anyone's. It then passes the setup messages instead of ours, and sees what ours would: your IP address and each recipient's, which recipient connects to you and when, and how many recipients you have.",
            "A link connects only when the recipient's page uses the same server, because the page connects on its own, and a server that doesn't know the link can't pair it. The links are still built on the origin, so they open the origin's receive page. --signaling can't be used with --browser, because the send page uses its own server.",
          ],
        },
        {
          heading: "Your name",
          body: [
            "--from <name> gives your own name, with or without the menu. In the menu it fills in the From row, which you can change until sending starts. The name goes to every recipient inside the encrypted META, and they see it as on the page: typed by you and not verified.",
            "The command checks the name as the page does, before any request: at most 100 characters, none of the characters the page refuses, and short enough to fit in META beside the file's name. --from can't be used with --browser: type your name on the send page instead.",
          ],
        },
        {
          heading: "The file",
          body: [
            "Before any request, the command checks the file's name and size as the send page checks a file you choose, and stops with the page's message when the page would refuse it: characters the page refuses in a name, a name that is too long, or a size over 4 PiB.",
            "A browser tells the page a file's type. The command has no browser to ask, so it guesses the type from the name's last extension, from a fixed table modelled on Chromium's. An extension it doesn't know gives an empty type, as in a browser. The type travels inside the encrypted META, like the name.",
            "It reads the file where it lies, in pieces, and writes nothing to disk. It computes the file's checksum with Node's own SHA-256 code, over the same bytes it sends.",
          ],
        },
        {
          heading: "The relay",
          body: [
            "By default the command sends as the page does with “Use our relay if needed” unticked: it uses our relay only to learn your public address (STUN), never to carry the transfer. --relay, or the choice in the menu, allows it.",
            "With the relay allowed and our relay up, if the two ends still haven't connected 3 seconds after the recipient answers, the command ends that attempt, and the recipient's page joins again. If our relay isn't up, the attempt keeps trying directly, and fails if nothing has connected after 20 seconds. The page would add the relay to the stalled connection, but the command can't. So the new attempt, and every later attempt on that link until the file is delivered, reserves a relay address from its start, even where a direct route would work. Only the command reserves one; the recipient's page doesn't. So a recipient that can reach the relay only over TCP or TLS can't connect through the command, though they could from the page.",
            "With the relay not allowed and our relay up, the menu asks you, as the page does, whether to allow our relay for a link that can't connect directly: it rings the terminal's bell once and shows a notice, and r on that recipient's row allows it for that link only. The recipient's page waits until you answer. The page also beeps again after a minute and after five and can show a notification; the menu doesn't. Without the menu nobody is asked: the attempt keeps trying directly, and fails if nothing has connected after 20 seconds. If a route drops after the transfer started, the recipient's page joins again, and the new attempt continues the file from what arrived.",
          ],
        },
        {
          heading: "Handing a file to your browser",
          body: [
            "With fidant --browser <file>, the command instead hands that file to the Send a file page in your default browser. Before it serves the file, it asks our site once which versions of the command the page works with, and stops if it is too old. That request carries nothing of the file, its name or the token. Apart from it, the command talks to no server of ours. It serves the file on 127.0.0.1, an address only your own computer can reach, and opens the page with a port number and a random token of 32 bytes after the # sign, which browsers never send to us. The page takes them out of the address at once and trades the token for a new one, which the command makes for this page only and which never goes in an address, so the token in the address works once. The page then reads the file from that port with the new token, part by part as it needs them, and sends it as if you had picked it. It reads at most 4 MiB of the file for each read and never stores it in your browser's profile, so your browser has no copy of it to keep. The command answers only Fidant's page and only with the new token. It keeps running while the page holds the file, because the checksum and each recipient's transfer read the file from it, and stops once the page lets go of it: when you close the tab, reload it, start a new send or choose another file. So keep the command running until you are done with the file. If you stop it earlier, the page says the command stopped, and a transfer under way fails.",
            "If you choose a file, add a recipient or start a new send before the page has taken the file, the page keeps your choice and, once it has the new token, tells the command, and the command stops and says the send page moved on without the file. If the page had already started to take the file, the command also warns that someone else on this computer may have taken part of it if you didn't choose something else on the page; since you did, you can ignore that. If the token in the address is used a second time, the command stops and says so, because someone else may have used it. It also stops after 5 requests with a wrong or missing token, or after 10 minutes if no page has taken the file. Other stray requests, such as ones from another website, never count toward the 5.",
            "Safari doesn't let a page on fidant.se reach 127.0.0.1, so it can't take the file, and the page says so. The browser and the file must be on the same computer, so it doesn't work over SSH. Our tests run it against a local copy of Fidant in Chromium and Firefox, and in WebKit they check Safari's message. Chrome, and Firefox in our test of a Firefox 159 build, first ask whether fidant.se may access other apps and services on this device. Choose Allow, or the file doesn't arrive and the command waits until it stops. Choosing Block in Chrome, private windows, Firefox's release build, other browsers and Windows are not tested yet.",
            "This leaves traces in your browser. The page reads the parts of the file it needs, at most 4 MiB at a time for the checksum and 48 KiB for each transfer, keeps no reference to a part once it has used it and keeps the answers out of the browser's cache, so the browser stores no copy of the file in its profile. A file of 4 MiB or less can be in the tab's memory whole. Your browser's history probably keeps the address the command opened, with a token that stops working once the page has traded it for the new one, which in Chrome and Firefox is once access is allowed (in Safari, and if you choose Block, it works until the command stops). The new token stays in the tab's memory while the page holds the file or, if you chose something else first, until the page has told the command. In our test, Chrome didn't ask again once access had been allowed, and our Firefox build asked each time unless “Remember my choice for this site” was ticked. We saw that before the page read the file in parts; whether Firefox asks again during one long handoff, without that box ticked, is not tested yet.",
            "While the program that opens the browser runs, other users of the same computer can read the address with the token in the list of running programs, and could use it before the page has traded it and take the file. Your page then gets no file, and if the command still runs, it stops and says the address was used twice. They could also take the file, read part of it and then stop the command before your page trades the token, by telling it the page moved on or with 5 wrong tokens, and the command then never sees the address used twice. So if the file had started to go out, which it does as soon as a page takes it, when the command stops because the page moved on or after 5 requests with a wrong or missing token, it also says that someone else on this computer may have taken part of it: after the page moved on, if you didn't choose something else on the page. It can't say how much they took. As soon as anyone takes the file, the command says that it handed the file to the page that asked for it, and that someone else may have taken it if your browser doesn't show it. In Safari, and if you choose Block, the page never trades the token, so it works until the command stops, and the page can't reveal that someone else used it first. Another user of the same computer could also run a program of their own on 127.0.0.1 and get you to open a Send a file address that points at it. The page would then show their file as the one you chose, and send it if you went on. In Safari it can't reach their program either, so no file arrives. We accept that for now, so check the file's name and size before you send.",
          ],
        },
        {
          heading: "Traces on your computer",
          body: [
            "When you send a file: the command with the file's path, the recipients' names, your own name if you gave it with --from and any signaling server you named with --signaling, in your shell's history until you clear it, and in the list of running programs while it runs, which other users of your computer can read. Every link and key in the command's memory until it exits, up to a second after you quit or stop it, after it crashes, or, with --print-links, after its last recipient ends, while it closes its connection to our server. Once a recipient's connection opens, a random token from the signaling server for that link, in the command's memory only and never printed, so the command can take its place back if its connection to that server drops; a new one replaces it each time the command takes its place back, and it stays until the command's next connection to the server uses it, the link connects again or the command exits. A link you copied, key included, on your clipboard until you copy something else, or longer with a clipboard manager. A link the menu showed, in any recording of the terminal, such as with script or asciinema, until you delete it. On a Mac, a link you shared with s, in the memory of the program that opens the share menu until you close the menu without picking, the app you picked has sent it or you cancel there, or you quit the command's menu, at most 10 minutes (if the command is killed before it can close it, within a second after), and wherever you sent it, for as long as that app or device keeps it. With --print-links, the printed links, with any names you gave with --to or typed after +, in the pipe or file they went to, for as long as whatever reads or keeps them does. When the menu closes, the terminal keeps only each recipient's name and how it went, never a link; without the menu, the same goes for the lines it writes to stderr, which start with each name you gave with --to or typed after +, wherever stderr goes, such as a CI job's log. A name you type after + is shown on the terminal, which keeps it, but it isn't in your shell's history or the list of running programs.",
            "When you send with fidant --secret: the same, except that the secret isn't part of the command line, so it is in neither your shell's history nor the list of running programs, except for a late part of a paste (below). If you piped it in, such as pass show db | fidant --secret --print-links, the history keeps that command, but not the secret, and the program that wrote it, or the file you read with <, keeps its own traces. The secret stays in the command's memory until it exits. The hidden prompt shows nothing it reads. If you paste a long secret into a terminal that doesn't mark pastes, a part that arrives after the prompt has ended, such as over a slow connection or after you stopped the command, is shown on screen and can reach the shell, and with it the shell's history. So pipe in a secret of several lines.",
            "When you run fidant --browser: the command with the file's path in your shell's history, until you clear it. While the program that opens the browser runs, the address with the token in the list of running programs. In the command's memory until it exits: the file's path, name, size and modification time, the two tokens and an open handle to the file, and while the page holds the file, pieces of the parts it reads, each part's last piece held back until the file proved unchanged. It exits once the page lets go of the file.",
            "The command writes nothing to disk and logs nothing but what it prints. If you installed it from its release tarball, npm's cache on your computer keeps the packages until you clear it, and npm's log keeps the install's command line and working directory until npm has written 10 newer logs and runs again. The folder you unpacked the tarball into and ran npm ci in keeps the command and the packages npm put in it until you delete it.",
            "If you installed it with Homebrew, Homebrew's download cache keeps the command's tarball and the packages npm fetched, and its logs keep the install's output, both until brew cleanup, which brew install and brew upgrade also run now and then. Homebrew keeps its copy of our tap, with the formula's history, until you untap it, and its trust list keeps the command's name until you uninstall it or run brew untrust. The command and its packages stay installed until you uninstall it, and an older version until brew cleanup.",
          ],
        },
        {
          heading: "Traces elsewhere",
          body: [
            "The CDN that delivers fidant.se's pages, or the site you named with --origin, sees the request for /command.json on each run and, unless you ran fidant --browser or named a server with --signaling, the one for /signals.json, each with your computer's IP address and node as the user agent, as it sees a page load. Neither holds anything of your file, its name, a key or a token. On a Mac, the app you pick in the share menu that s opens may fetch the link's page to show its own preview of it, as a chat app does when you paste a link, so the CDN sees the IP address it comes from, your computer's when the app runs on it, and the link ID, as it does when the recipient opens the link. That request doesn't hold the part after the # sign, which holds the key. When we tried Notes on macOS 26.7.3, its preview didn't run the page's script.",
            "Our signaling server, and AWS's load balancer in front of it, see what they see of a sending page, except that the command names no browser and sends no Origin header. With --signaling, the server you named sees that instead, your IP address included. The command closes its connection to our server before it exits, also when you stop it. Then our server keeps no place for it. If the command is killed outright, crashes without its menu, is stopped or crashes just as its menu starts to send, or loses its network, our server keeps its place in a transfer under way for up to 30 seconds, as for a page, and if the command connects again within that time, it takes its place back.",
            "Our relay sees your IP address when the command asks it for your public address. Once the relay is allowed and a stall has made the command reserve a relay address on that link, the relay can also learn the recipient's IP address, even when a direct route carries the file. When it carries the transfer, it also sees when the transfer happens and roughly how big the file is. Each recipient sees your IP address, and the file's name, type and size and your name, as when you send from the page.",
            "If you installed the command from its release tarball, the npm registry, which isn't ours, saw your computer's address when you installed it.",
            "If you installed the command with Homebrew, GitHub saw your computer's address when Homebrew fetched our tap and the command's tarball, and counts each download of that tarball, which anyone can read. GitHub's package registry also saw it when Homebrew fetched ready-built packages: on an Apple silicon Mac for Node and all its dependencies, on an Intel Mac only for the few built for every Mac. On an Intel Mac, Homebrew fetches the source of the rest, and of what it needs to build them, from each one's own site, such as nodejs.org, and those sites saw it. The npm registry, which isn't ours, also saw it when npm fetched the command's packages. Unless you turned Homebrew's analytics off, Homebrew counts the install under our tap's name, with your Mac's processor and major macOS version, keeps that for a year, and its public totals may include it. The signed record that our workflow built the command's tarball is public and names no one who installs it.",
          ],
        },
      ] satisfies Sections,
    },
    sections: {
      parts: {
        heading: "The parts",
        body: [
          "The web app runs in the sender's and the recipient's browsers and does the encryption. Amazon CloudFront, the content delivery network (CDN) of Amazon Web Services (AWS), delivers the web app's files from a location near each visitor. Our server, in Stockholm, passes setup messages between sender and recipient over a WebSocket and serves no pages. It runs at AWS, behind an AWS load balancer that decrypts the connection to our server and passes it on. Our relay, on a machine of its own in Stockholm, tells both ends their public address (STUN). If the sender allows it and the relay is available, the relay also carries encrypted traffic (TURN). It does this when the two ends haven't reached each other directly 3 seconds after the recipient answers.",
          "There are no accounts, no storage of the files people send and no database of people or transfers, apart from mail you send to limit@relay.fidant.se, which is kept until 30 days after it arrives, and Amazon S3 removes it after that. The web app's files are kept in storage at AWS that holds nothing else. The server holds what it knows about pages and transfers only in memory, apart from the lines it logs. The secret that the relay's secret comes from is kept in AWS's service for secrets, which hands it to the server each time it starts, and the server keeps it only in memory. We can read it in that service too, and so can the automated jobs that set up our AWS services, through what they set up. It gives access to our relay, not to any file. The relay keeps its current and previous secret in a small database file.",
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
          "WebRTC encrypts the connection between the two ends with DTLS. Fidant doesn't rely on that alone: every frame after INIT is also encrypted with AES-256-GCM under the file key, which only the two ends have.",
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
          "The file or shared secret isn't stored along the way, so a link works only while the sender's page is open. When it closes, our server forgets its links within a minute.",
        ],
      },
      request: {
        heading: "Asking for a file",
        body: [
          "The Ask for a file page turns the link around. The recipient's page makes a request link of the form https://fidant.se/a/<link ID>#<public key> and waits on it, and whoever has the link, such as a CI job, sends a file or a secret to it. Nothing we have released answers a request yet: the fidant command will.",
          "The page makes a key pair of its own, whose private key the browser won't let it read out. The part after # is only the public key, so the request link holds no secret. The sender makes its own key pair and sends its public key to the page through our server, unencrypted, before any other setup message. Each side then works out the same secret from its own private key and the other's public key, with ECDH and HKDF-SHA-256, and from there the transfer runs as with any link. Our server passes the sender's public key on, but can't work out the secret from the two public keys.",
          "Our server holds the page's request until a sender connects to the link, with no time limit, while the page's connection is open. Meanwhile it keeps the link ID, a random attempt ID and how many pages wait from that IP address, and it logs one line that a page waits, with the first 6 characters of the link ID. The request lives only in the tab: closing or reloading it ends the request, and so does the browser putting the tab to sleep in the background.",
          "The page answers the first sender that connects without asking you, so that sender learns your IP addresses from the connection setup, and that the page is open, whoever it is. Anyone who can read the request link can connect first and send you a file of their own. Download and Show still need your click.",
          "From then on the page pairs only with that sender's key. Another key gets no answer, and the page says another sender answered. If the job that sends you the file ran again, with a new key, Wait for a new sender lets it in.",
          "A sending job can print a fingerprint of its key, 22 characters long. Paste it into the page, and the page says whether the sender it is connected to is that job. While it doesn't match, or only part of it is there, Download and Show stay off. Without the fingerprint, a hostile server, or someone who read the request link, could take the job's place unseen. Even then they couldn't read the job's file, because the job's secret depends on both public keys.",
          "The name the sender gives itself isn't verified. Once the file or secret has arrived, the page stops waiting, and the request link no longer works.",
        ],
      },
      secret: {
        heading: "Sharing a secret",
        body: [
          "The Share a secret page sends a secret that the sender types or pastes. The shared secret is sent the same way as a file: the same keys, frames, checks and one-time links. The shared secret isn't stored along the way, so the sender's page must stay open until each recipient has it.",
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
          "Our Slack app has three commands: /fidant and /fidant-secret open the Share a secret page, and /fidant-file the Send a file page. The app asks Slack only for its commands: it can't read messages and has no buttons. Its bot user, which Slack requires for commands, only gives it a name in Slack, and nobody can send it messages there. Slack sends each command to our server at sto.signal.fidant.se, in Stockholm, which first checks Slack's signature and logs nothing about the request. It reads only which command it was, the channel and workspace names, your Slack user ID, and Slack's address for replying there. Its reply, which only you see, links to the page with those names, your user ID, that address and the time after the # sign, signed by our server. Browsers never send that part to us, but the address bar and history keep it.",
          "Slack also sends the names and IDs of the user, channel and workspace, and whatever was typed after the command. A secret, a file name or a link typed there by mistake reaches our load balancer and server inside Slack's request. The server never uses it, logs it or sends it back, but Slack keeps it, so the reply says never to type one there.",
          "When the page opens from the reply, it checks the signature with our server's public key, that the link is less than 30 minutes old and that Slack's address is on hooks.slack.com. You then create a link for the channel for each person who should get it, and each link's card offers “Post in #channel”, naming the channel and the workspace, unless the channel's name is directmessage, the name Slack gives a direct message, or privategroup, the name Slack is reported to give some private channels, because those names don't tell you where the post would go. Then you copy the link instead. The button sends that link, after a line that mentions you and a line saying it works once and only while your page is open, from your browser straight to Slack, which posts it in the conversation for everyone there. The post never passes through our servers, but Slack keeps it, key included. Never the file, its name or the secret: they leave your browser only encrypted. Slack takes five posts per command within 30 minutes, so after that, or when a post fails, the card offers copying only.",
          "Anyone can add the app to a workspace from fidant.se/apps/slack. The app isn't listed in Slack's Marketplace, so Slack shows “App not approved by Slack”. After you allow it, Slack sends your browser to our server with a one-time code, and your browser's history can keep that address. Our server sends the code back to Slack once, with the app's own secret, to finish the install. This is the only call our servers make to Slack. Slack answers with a token for the workspace, the workspace's name and ID (and its enterprise's, on Enterprise Grid), the Slack user ID of the person who added the app, the bot user's ID and the app's ID. Our server reads none of it except whether the install worked, and drops all of it without using, keeping or logging it, so we keep no Slack token. Our server logs only whether the app was added, and then sends your browser to a page that says so. Slack keeps who added the app to which workspace, and when.",
        ],
      },
      command: {
        heading: "Sending from a terminal",
        body: [
          "The fidant command sends a file or a secret from a terminal with the same code. These pages describe the web app. The command has its own page, which says what it does differently and what it leaves behind.",
        ],
        link: ["The fidant command", "/apps/cli"],
      },
      site: {
        heading: "The site itself",
        body: [
          "The site is served only over HTTPS, and browsers are told never to use plain HTTP for it. Sending and receiving refuse to run without a secure connection.",
          "A Content Security Policy lets the pages load code, styles and fonts only from our own site, and connect only to our own site and our server's own address, and stops other sites from showing them in a frame. The send page, in English or Swedish, may also connect to hooks.slack.com, for “Post in #channel”. The Send a file page, in English or Swedish, when it is opened by loading the page (the address the fidant command opens, or the Swedish one a Swedish browser is sent on to), may also connect to 127.0.0.1 on your own computer, and a page you move to from it without reloading keeps that. It uses 127.0.0.1 only to read a file the command hands it and to tell the command when you chose something else instead, but the policy would let our code on that page reach any service on your own computer that answers such requests. There are no cookies, no third-party scripts and no trackers.",
          "The setup WebSocket refuses connections opened from other sites. Limits protect the server from overload: connections in total and per address, messages per connection, pairings per link, links per sender and the size of each setup message.",
        ],
      },
      limits: {
        heading: "What it doesn't protect against",
        body: [
          "The link is the key. Anyone who gets a link can open the file or shared secret behind it until the link has been used. Send each link only to the person it is for, over a channel you trust.",
          "Your browser runs the code we serve it, from our storage at AWS through its CDN. We can change that code, and so can AWS, the automated jobs that release our code and set up our AWS services, and GitHub, which runs those jobs. Different code could read files, and could skip the safety number. The code is public, but browsers can't yet check that what they got matches it.",
          "The sender's name is typed by the sender and not verified.",
          "A request link from the Ask for a file page holds no key, but anyone who reads it can send you a file of their own, and the first sender to connect learns your IP addresses and that the page is open. A hostile server can do the same by swapping the sender's key. Only the optional key fingerprint shows whether the sender is the one you expect.",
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
        "Passing the setup messages between two browsers before they can reach each other. WebRTC leaves this to the app. Fidant passes them through our server, encrypted so the server can't read or change them, except the sender's public key on the Ask for a file page, which isn't secret.",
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
        "A service that receives the connections to a server and passes them on. Our server sits behind one from AWS. It decrypts the connection, so it sees what the pages and our server send each other. Setup messages stay encrypted, except the sender's public key on the Ask for a file page, which is not secret.",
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
        "The part of an address after the # sign. Browsers don't send it to servers when they open the address, so that is where the link keeps its secret. A request link keeps only a public key there, which is no secret.",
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
          "The file is encrypted in your browser, with a key from the part of the link after #, which browsers never send to a server when they open the link. Only someone with the link can decrypt it. On the Ask for a file page, the key comes instead from a key exchange between the page and its sender, and the request link holds only a public key. All of this rests on the code we serve being the published code (see What it doesn't protect against; for the fidant command, see /apps/cli).",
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
          "No accounts, no storage of the files people send and no database of people or transfers, apart from mail you send to limit@relay.fidant.se. Amazon SES stores it raw, with your address, name, text, attachments and headers, in AWS's Stockholm region. A maintainer reads it by hand. Amazon can read it too, and so can the automated jobs that set up our AWS services, through what they set up. It is kept until 30 days after it arrives, and Amazon S3 removes it after that. Each mail also sends us an alert with its size, a checksum of it and the time it came, which we keep until we delete it. AWS keeps counts and sizes of these mails, and when they came, in its own metrics, which it keeps for up to 15 months, and in our bill. They name no one, but on a quiet day they can show roughly how big one mail was and when it came. The server holds what it knows about pages only in memory, apart from the lines it logs, and forgets a page within a minute after the page disconnects. The server's logs have fixed fields and never hold names, keys, file data or IP addresses. Log lines are kept for 14 days, and then AWS deletes them, usually within 72 hours. The CDN, its firewall and the load balancer have their request logs off, AWS's security analytics included. What AWS still keeps about them is under What is left behind. The relay keeps no log of the traffic by default. While the relay renews its certificate, it logs the addresses that reach it on port 80, never those of the browsers in a transfer, and keeps them for about five weeks.",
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
        "This covers the web app. The fidant command leaves other traces, on your computer and elsewhere, which its own page lists.",
      ],
      questions: {
        what: {
          legend: "What do you send?",
          options: { file: "A file", secret: "A secret" },
        },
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
      commandLink: ["The fidant command's traces", "/apps/cli"] as readonly [string, string],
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
              "Each page fetches its scripts from it the first time it needs them, so it also sees when you first open the send page, How it works or the page about the fidant command inside the app, when either of you switches language, and which language the recipient's page shows. Its script requests don't show whether you send a file or a secret: both modes use one script.",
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
              "If our relay is available and the browsers still haven't connected 3 seconds after the recipient answers: both IP addresses together, even if a direct route wins after all. Both browsers then reserve a relay address. Only yours does if the recipient's browser had already connected when your page's request to add the relay reached it. Either way the relay can learn both IP addresses.",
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
  },
};

export type Technical = (typeof en)["technical"];
