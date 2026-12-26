# Emailed links

`apps/server/src/signaling.ts`, `apps/server/src/mail.ts`, `apps/web/src/pages/send/SendPage.tsx`, `apps/web/src/pages/send/RecipientForm.tsx`, `packages/transfer/src/sender-controller.ts`, `apps/web/src/pages/receive/ReceivePage.tsx`, `packages/transfer/src/receiver-controller.ts`, `apps/web/src/pages/receive/ConnectSteps.tsx`, `docs/decisions/0012-email-recipients.md`, `docs/decisions/0030-email-off-until-verified-transfers.md`

Email is off: no deployment sets `MAIL_ENABLED=1`, so no server sends mail and no send page offers the email field, and the site's pages don't describe emailed links (0030). This section describes the code, which stays for verified transfers.

The sender can give a recipient an email address, on the send page, for a file or a shared secret. It is opt-in: the address field appears only after the sender ticks "Email the link for me (less private)", which is off on every page load, and ticking it first shows what emailing costs (our server and the mail service see the key, the link stays in the mailbox, and our server could sit in the middle, which a link with a safety number shows). For an emailed recipient the safety number is preselected, and the sender can switch it off. Fidant then emails that recipient their link, and the recipient's browser can connect only after they enter a one-time code sent to the same address. Apart from "Post in #channel", which sends the link straight to Slack (see "Starting from Slack"), this is the one case where a link's secret leaves the browser: our server and the mail service see it, and on fidant.se so does AWS's load balancer in front of our server, which decrypts signaling. Recipients without an address work as described under "The link" and "Connecting the two browsers".

## Registering an emailed link

```
server → sender    hello {mail: true}
sender → server    host {links, turn}                      the new link included
sender → server    email {link, to, secret, from, lang}    once per link
server → mail      notice to `to` with <PUBLIC_ORIGIN>/r/<link ID>#e.<value>.<secret>
server → sender    email {link, status, mark}              sent or failed, with the value
```

- Adding a recipient with an address hosts the link as usual, then sends one `email` message with the link ID, the address, the link's secret, the name the sender typed for themselves and the page language. `host` carries the link ID and none of the others.
- The protocol parser checks every field first: a valid link ID; a secret of exactly the link secret's form (43 base64url characters that decode to 32 bytes); an address that `<input type="email">` accepts, at most 254 characters; a typed name that passes META's rule (see "Names"), at most 100 characters; and `lang` `sv` or `en`.
- The server answers `wrong-role` to a recipient's socket. It answers `failed` (naming the link, no mark) when the socket doesn't host the link, when it has no mail service, or when the link has already had an `email` or a guest while hosted, and `limit` when a notice limit is reached. None of these sends mail or changes a binding. But each comes after the `email` message gave the server the link's secret, so the page never offers that link: it gives the recipient a new link (new link ID and secret), sends `host` without the old link ID and with the new one, and ends any join on the old link with `refuse` `unknown`. Only when the page's own socket was closed, so it sent nothing and answers `failed` itself, does it keep the first link.
- Otherwise the server picks a random value for this registration (16 bytes from `randomBytes`, base64url), never derived from the link's secret and never chosen by a client, and binds the link to the address, the language and the value. It then makes one attempt to hand the notice to the mail service, bounded by nodemailer's timeouts (10 s to connect, 10 s for the greeting, 20 s of silence). A notice the mail service doesn't take is never queued or retried.
- The link in the notice is built from the configured `PUBLIC_ORIGIN`, never from the request, so the server can only email links to its own site.
- The link's secret and the typed name exist on the server only in that send attempt, until it ends. They are never stored or logged.
- The reply to the sender carries the value, never the link's secret: `sent`, or `failed` if the attempt failed or timed out. A failed notice leaves the link email-bound, because a timed-out notice may still arrive. To send again, the sender removes the recipient and adds them again, which makes a new link.
- The sender's card offers no link until the reply arrives. With a value, the page builds the same marked link from the link's secret it already has and shows and copies only that. After a refusal without a value, it offers the new plain link that replaced the one the server saw, and a later join on the old link ID gets `refused: unknown`.
- The notice is plain text, from `MAIL_FROM` to that one address, with no Reply-To. Its subject names neither the sender nor the file. Its body has the typed name marked as not verified ("Someone" when it is empty) and the link, and says "wants to send you something", whatever the link carries. No email names the file, gives its size or type, or says whether the link carries a file or a shared secret.

## Opening an emailed link

```
recipient → server     gate {link, mark}
server    → recipient  gate {link, to}                  the masked address, or ""
recipient → server     send-code {link, mark}
server    → mail       code email to the bound address
server    → recipient  code {link, result}              sent, wait, limit or failed
server    → sender     email {link, status: verifying}
recipient → server     code {link, code, mark}
server    → recipient  token {link, token}              or code {link, result: wrong, expired or tries}
server    → sender     email {link, status: verified}
recipient → server     join {link, attempt, token}
```

- The recipient page reads the value from `#e.<value>.<secret>` and sends `gate` with it before the first `join` on every signaling socket, rejoins and reloads included, except a socket that takes its attempt back with `resume` (see "Taking an attempt back on a new socket"), which sends no `gate` and no first `join`. A `join` it sends again on the same socket, after `starting` or when its open connection drops, follows no new `gate`; it carries the token, and the server checks it. The server answers with the masked address (`a***@example.se`) only when the value matches the link's current binding. Any other `gate` (no value, a wrong value, a link that is not email-bound or unknown) gets `to: ""`, the same answer as for a plain link. So someone with only the link ID can't see the masked address or cause code emails.
- For a marked link, `to: ""` means the binding is gone: the page joins nothing and says the link no longer works (`unbound`).
- `send-code` and `code` carry the value too. With a wrong one, `send-code` answers `failed` and `code` answers `expired`, and no code is sent or checked. A code is 6 digits from `randomInt`, works for 10 minutes or until the fifth wrong try, and replaces any earlier code for the link. The server compares it with `timingSafeEqual`. A right code gets a token of 16 random bytes, base64url.
- The page keeps the token in that tab's `sessionStorage` under `token:<link ID>` and joins with it. A reload or a rejoin in the same tab reuses it. Another tab or browser needs its own code, except a tab the browser copies sessionStorage into, such as a duplicated tab.
- The server refuses a `join` on an email-bound link without a token its current binding issued, and a `join` that carries a token on any other link. It logs `refused` with reason `unverified` and answers `gate {link, to: ""}`, never the masked address. The page then drops its token and, for a marked link, asks `gate` again, unless its data channel is open: then the `gate` can only answer a repeated `join`, and the page ignores it.
- A rejoin keeps the code field. A `failed` or `expired` code result makes the page ask `gate` again, so a binding that is gone ends as "this link no longer works".
- The page shows no sender name before the code. As for any link, the recipient reads it from META.

## What the server keeps, and limits

- While the sender's page hosts the link, the server holds in memory the address, the language, the value, the latest code with its expiry and tries, when the link's codes went out, the tokens, and whether the link already had its `email` or a guest.
- Unhosting the link (a `host` without it, which is what removing the recipient sends, or the sender's socket closing) drops all of it, and so does a server restart. One exception: when the sender's socket ends with no close frame while the link's attempt is armed, the server holds the binding for up to 30 s, and a takeover by the sender's new socket keeps it (see "Taking an attempt back on a new socket"). An emailed link whose binding is dropped connects to nothing, even if someone hosts the same link ID again as a plain link. The sender's `owner` never moves an emailed link: a new socket's `host` that names one gets `already-hosted`, and the link keeps its binding until its old socket ends (0215).
- The limits are `LIMITS` and the code constants in `apps/server/src/signaling.ts`:

| Limit | Value |
| --- | --- |
| Notices from one sender socket | 20 an hour |
| Notices from one client address (IPv6 by its /48) | 50 an hour |
| Notices to one email address | 5 an hour |
| Notices from the whole server | 500 an hour |
| Codes for one link | 5 while it is hosted |
| Time between two codes for one link | 30 s |
| Codes asked for by one client address (as above) | 5 an hour |
| Codes to one email address | 10 an hour |
| Codes from the whole server | 500 an hour |
| A code's life | 10 minutes, or until the fifth wrong try |

- The limits per email address and for the whole server can be used up by anyone, a stranger with no link included: they can stop notices or codes to one address, or all of them, for up to an hour, and a sender who gets `limit` can tell that the notice limit was reached. A refused code counts against nothing, and a client's own limit on codes (5) is below the address's (10), so one client can't use up an address's codes on its own (0016).
- The counters per email address and per client address hold only send times, under an HMAC-SHA-256 of the lowercased address or the client address with a 32-byte random key made when the server starts. The two counters for the whole server hold only send times. They outlive the link, stay in memory for at most an hour and are pruned on the heartbeat. The per-socket count lives on the socket and goes with it.

## The mail service

- The server sends mail over SMTP with nodemailer only when `MAIL_ENABLED` is `1` and `MAIL_SMTP_URL`, `MAIL_FROM` and `PUBLIC_ORIGIN` are all set (`mailService` in `apps/server/src/mail.ts`). Without `MAIL_ENABLED=1` it ignores the mail settings, `MAIL_PASSWORD_FILE` included, and `MAIL_ENABLED=1` without them stops it at start. Without mail `hello` says `mail: false` and every `email` gets `failed`. An SMTP password comes only from the file named by `MAIL_PASSWORD_FILE`, never from the URL. `smtps://` uses TLS from the start, and `smtp://` requires STARTTLS whenever a password is set and for every host except loopback (localhost, 127.0.0.0/8, ::1), and never falls back to plain text. Certificate verification stays on.
- Mail service errors can quote the address, so the server keeps none of them and logs only the outcome.
- Locally, `pnpm e2e` runs Mailpit, which catches every mail and never sends it on, and sets `MAIL_ENABLED=1`. `pnpm start` sends no mail unless those variables are set.
- In production the mail service is Amazon SES in eu-north-1. fidant.se's container sets no mail settings, so its server sends no mail and fidant.se offers no email field (0030).
- SES stops all sending when the account's bounce rate reaches 2 % or its complaint rate 0.05 %, below the rates at which AWS reviews the account. Every `email` and code then gets `failed` until a maintainer turns sending back on. The alarms read only these rates, never a bounce or complaint itself.

## Who can read an emailed link's key

- Our server, while it builds and sends the notice, and the mail service. On fidant.se, AWS's load balancer in front of our server also sees the key in the `email` message, since it decrypts signaling (`docs/decisions/0023-hosting-off-the-box.md`).
- Anyone who can read the mail in transit, the recipient's mailbox provider for as long as the mail is kept, and link scanners that fetch it. A scanner can't connect without the code.
- Anyone who can read that mailbox, who can also get the code and so the file or shared secret.
- With the key, our server could open that link's sealed setup messages, swap the DTLS fingerprints and sit in the middle of the transfer, or open the link itself and act as the recipient. The code doesn't stop this, because Fidant sends the code. The safety number, which is preselected when the sender emails a link, shows the two people when it happens: the recipient's screen shows a different number, or none. Without a safety number, nobody would notice. A sender who doesn't want any of this leaves "Email the link for me (less private)" unticked and passes the link on themselves.
