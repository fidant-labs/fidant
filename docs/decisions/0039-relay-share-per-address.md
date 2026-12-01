# 0039: A share of the relay per address, and a size limit per relayed file

- Status: Proposed
- Date: 2026-11-27
- Linear: FID-124

This record amends 0006, 0007 and 0013 now, and 0023 when FID-396 ships. Read each with its replacement under "Replacements to 0006, 0007 and 0013", from the merge of the pull request named in the row.

## Context

In this record, 0006 is `docs/decisions/0006-signaling-limits-and-turn-credentials.md`, 0007 is `docs/decisions/0007-turn-relay.md`, 0013 is `docs/decisions/0013-relay-service.md`, 0015 is `docs/decisions/0015-relay-switch.md` and 0021 is `docs/decisions/0021-relay-cost-cap.md`.

- 0021 closes the relay ports when the month's estimated overage reaches 20 USD. That bounds the bill, but not who uses the pool. One person can use the whole pool, and the relay is then closed for everyone until the 1st (UTC).
- Anyone can pair with themselves and get relay credentials (0006). Starting a relayed transfer costs nothing. A limit on the size of one transfer, wherever it is enforced, only makes a deliberate abuser start more transfers. A limit that stops a deliberate abuser has to count something the abuser can't make for free. Without accounts, that is the network address.
- An allowance never shows our server a file's exact size (Invariants in `AGENTS.md`), nor anything computed from it except `paddedLength` of it, which 0001's derived-value rule allows (exception (b)) and lists as not secret. Before the connection, only the sender's page knows the exact size, and the relay sees roughly the size of a file it carries. So a check in the page compares padded sizes and changes what the page sends the server only through the relay allowance, which shows that the padded size is at most that of 10 GB. A modified page can skip the check.
- coturn has no byte limit per session or per client address. It has a speed limit per session (`max-bps`), a total speed limit (`bps-capacity`) and limits on concurrent allocations (`user-quota`, `total-quota`), checked with `turnserver --help` on coturn from Homebrew, not yet on the relay's Ubuntu 24.04 package. Its usernames are the credential's expiry second, shared by every pairing minted in that second (0007), so `user-quota` doesn't count per sender either.
- After FID-264 deletes the app box, the pool is the relay box's 2 TB a month, in and out. A relayed byte counts twice, so that is about 1 TB of relayed files, and 0021's cap closes the relay at about 1.1 TB relayed (2 TB plus the 222 GB the budget pays for, halved).
- FID-219 decided (2026-11-25) that each relayed transfer is free up to a size, and that per-address counts may be kept for heavy-use warnings: a keyed hash per day, the day's key deleted with its counts after at most 30 days, the counts on the relay box's disk so they survive a reboot. A replaced relay box starts from zero (FID-219, proposed, leaning yes).
- The relay is IPv4 only (0007), and the signaling load balancer has no IPv6 (`apps/infra/src/signal.ts` sets no `ipAddressType`). So the server and the relay usually see the same public IPv4 address for one browser.
- Today the only link from the relay box to the server is the relay fetching its sealed secret from `/relay-secret/<id>` (0013, 0015). The server reaches the relay only with its TURN check every minute.

## Options considered

| Option                                                                 | For                                                                                                | Against                                                                                                                                                                                                |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A size limit in the sender's page only                                 | Small. Gives honest senders a clear message. Keeps nothing.                                        | Stops no deliberate abuser: a modified page, or credentials from pairing with yourself, skip it.                                                                                                       |
| A byte limit per transfer on the relay box                             | Keeps no address. Stops one endless stream.                                                        | An abuser starts another transfer. Only slows them.                                                                                                                                                    |
| A share per address on the relay box, with the app explaining (chosen) | The only option that bounds one network without accounts. Honest senders get a message, not a cut. | Keeps per-address counts for 30 days. Everyone behind one carrier or office address shares one budget. An abuser with N addresses gets N shares. Needs a new signed link from the relay to the server. |
| A share per address on the relay box, enforced silently                | No new link to the server.                                                                         | A network over its share gets failed transfers with no reason. Rejected 2026-11-24 for a limit that honest users can reach, and again 2026-11-27.                                                      |
| A speed limit for the whole relay (`bps-capacity`)                     | Keeps nothing. Slows how fast the pool drains.                                                     | An abuser at the limit slows every honest relayed transfer. Someone still has to act.                                                                                                                  |
| Verified accounts for heavy relay use                                  | Counts a person, not a network.                                                                    | Not built (FID-219, FID-209).                                                                                                                                                                          |

For a lift, the record weighed:

| Option                                                                 | For                                                                                                      | Against                                                                  |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| A maintainer reads each request and adds an exemption                  | No automatic grants.                                                                                     | Hours or days of waiting. Request mail lands in a person's mailbox.      |
| A form in the page, with a code we email                               | The connection proves the network.                                                                       | Our server sends mail, which 0030 turns off until verified transfers.    |
| Mail from the person's own address to an address SES receives (chosen) | Fidant sends no mail. Lifts within minutes. Mail is deleted on a fixed schedule, with everything in CDK. | The mail doesn't prove the network. AWS stores the mail and can read it. |

## Decision

Three limits, from the softest to the hardest:

1. **10 GB per relayed transfer, in the sender's page.** The page never allows the relay for a link whose transfer is over the limit, and sends the server what it sends for a link whose sender never allowed the relay. When such a link can't connect directly, its card says why. The transfer still arrives when the two browsers can connect without the relay.
2. **A share of 100 GB per address per 30 days, at pairing.** When an address has relayed 100 GB or more in the last 30 days, the server leaves the relay out of that side's `joined` and that side's page says why.
3. **A hard cut at 150 GB per address per 30 days, on the relay box.** The relay box drops that address's relayed traffic.

0021's cap stays as the last backstop for the bill. A maintainer can exempt a network from all three (see "Exemptions"). Both messages link to `limit@relay.fidant.se`, and a mail there from the person's own address lifts the network's limit for 7 days, once a month (see "Asking us to lift a limit, and the lift by email").

### What counts

- An address is an IPv4 address. If the relay gets IPv6 (FID-94), an IPv6 address counts by its /64, as the server's limits do.
- The relay box counts the bytes it exchanges with a client address on its TURN listeners (3478 over UDP and TCP, 443 over TLS), in both directions. That charges the address whose browser holds the relay allocation, sender or recipient, for what passed through its allocation. When both sides of a transfer use their own allocation, each is charged.
- The counts don't include the box's own addresses, so relay-to-relay traffic through `relay-ip` isn't charged twice.
- The window is the last 30 days, as 30 daily counts. A day is a UTC day.

### Why the hard cut is 50 GB past the share

- The server checks the share only at pairing. The box counts whole packets, so a 10 GB file counts as more than 10 GB (by estimate, 5 to 10 % more). A transfer whose two sides both relay from one address is charged twice. Several transfers can start just under the share. A 50 GB gap covers a doubly charged maximum-size transfer with its overhead, and a few transfers at once. Many transfers started at once near the share can still pass 150 GB and be cut half way. That is accepted.
- The hard cut catches only traffic that skipped the page's check or the server's: a modified page, or credentials minted for another pairing, from another address.

### The counts on the relay box

- The kernel counts bytes per source address (nftables, a dynamic set with a counter per element). A root timer, every minute, reads and resets the counters, and adds each address's bytes to today's file under `HMAC-SHA256(today's key, address)`.
- One file per UTC day holds that day's counts and its key, readable only by root, never logged, and kept out of snapshots and backups. A file is deleted when it is more than 30 days old. Ubuntu's weekly `fstrim.timer` stays on, so freed blocks are released within a week.
- An address's 30-day sum is the sum of its hashes under each day's key. Plain addresses exist only in the kernel's set, for at most one minute plus the element's timeout, and in the timer's memory while it runs.
- A replaced relay box starts from zero.

### The hard cut

- When the timer finds an address at or above 150 GB, it adds it to a drop set with a timeout of 1 hour.
- Before the drop rule, a second set records every address that sent anything to the TURN listeners in the last minute, without counting bytes. The timer checks those addresses too, so an address that stays over and keeps sending stays in the drop set, while the bytes the box drops don't raise its count. A plain address is still kept only while it is sending, plus the sets' timeouts.
- The drop set drops that address's TURN traffic: everything on 443 over TCP, and on 3478 everything except STUN Binding requests, so the address keeps STUN for direct connections. Going over never bans an address. It only withholds the relay.
- The cut lags by up to a minute of traffic, about 7.5 GB at 1 Gbit/s.

### Telling the server

- Every minute the relay box sends the server its over list: the addresses at or above 100 GB, each as `HMAC-SHA256(match key, address)`. The match key is derived from the relay's secret, which the server derives from the relay master (0015), so no key travels with the list.
- The relay box keeps an address's match hash in its over list until that address's 30-day sum drops below 100 GB. It computes the date of that drop from the daily counts when it last saw the address, so an idle network stays on the list without its plain address being kept.
- The relay box sends it as a POST to `$APP_URL/relay-share/<id>`, the same origin it fetches its secret from. Through the CDN, a behaviour and the edge function's guard pass exactly that path, for POST only, to signaling.
- The report is signed with the relay's RSA key and carries the time and the relay's id. The server checks it against the relay's public key in `apps/server/relays.json`, refuses one older than 2 minutes or one it has already seen, and keeps the latest list per relay in memory only, never logged.
- The server answers a verified report with the exemptions, active lifts included (see "Exemptions").
- When the server has no list from a relay younger than 5 minutes, it treats that relay's list as empty. The relay is then offered to everyone, and the hard cut still holds.
- A keyed hash of an IPv4 address can be reversed by anyone with the key, by trying every address. The server and the relay box both hold it. So the over list is pseudonymous, not anonymous, as FID-219 says of the counts.

### At pairing

- For each side, the server hashes the side's address with each relay's match key. If it is on any relay's over list, the server leaves the relay out of that side's `iceServers` and keeps the STUN URL, and sends that side `{"t":"relay-share","link":<link>}` right after its `joined`. A page from before this record can't parse that message and ignores it, as it ignores every message it can't parse, so `joined` keeps its exact keys. Today there is one relay. The second relay (FID-156) decides whether a side over on one relay may be offered another.
- The check runs at the first `joined` of a recipient binding that carries relay credentials, including the rejoin after the sender allows the relay under pull request #192. Repeated joins of the same binding, such as 0031's recovery, keep that first decision, so a relayed transfer that crosses the share is not refused the relay when its route drops.
- The other side still gets the relay, if the sender allowed it. A relayed connection needs only one side's relay candidate.
- The over side's page says that our relay has carried a lot from this network in the last 30 days, so it isn't used here, and that the transfer works if a direct route exists. It says so only when the attempt has no direct route, not on a connection that works without the relay. The other side's page gets no specific message: neither side learns how much the other's network has used.
- Under pull request #192, when both sides are over, the server sends no `turn-up` and the sender's page asks nothing, since no relay can help.

### The size check in the sender's page

- The check compares padded sizes: a file fits when `paddedLength(size) <= paddedLength(10_000_000_000)`, that is up to 10,066,329,600 bytes, unless the network is exempt. `paddedLength` is Padmé, then whole chunks (0001), and isn't secret. The card and the hint say "Our relay carries files up to 10 GB", which is true of every refused file, since each is over 10 GB. The relay is off by default and asked for per link (0036, `docs/decisions/0036-relay-off-by-default.md`). A link over the limit never gets it: the box can't be ticked while such a file is chosen, so `host` carries `turn: false` and leaves the link out of `turnLinks`, and the page shows no question. At a stall with `turn-up`, the page does what 0036 says for a question nobody answers: it reports `path` with `failed`, sends no `refuse`, and the recipient waits. So from the first `host` that names it, the link sends what a link whose sender never allowed the relay sends.
- For a file, the box can be ticked only while one is chosen and fits. Choosing, replacing or removing the file unticks the box, whatever the new file's size, and if it was ticked, the page sends `host` with `turn: false`, as unticking it by hand does. A `network` message that ends an exemption unticks it the same way. That `host` follows every untick of a ticked box, whatever the new file's size, so it says nothing about the new file's size. A relay allowance (`host` with `turn: true`, a link in `turnLinks`, the `refuse` with reason `turn` that can follow a grant, and the journal's `path` line with `failed` followed by a second `joined` for the link, the further `relay` lines when the relay is added and `path` lines with `relay`) tells the server only that the file's padded size is at most that of 10 GB, on a network with no exemption. That is no exception to 0001, because `paddedLength` isn't secret (0001, exception (b)).
- Instead of the question, the card says that our relay carries files up to 10 GB, so this file arrives only if the two browsers can connect directly, with the email link below and no sound or notification. It says so only when the attempt has no direct route.
- A link that continues after a drop checks the whole size, not the rest.

### Exemptions

- A maintainer can exempt a network, for example a company's office, from the limits above. There are no accounts yet, so an exemption names IPv4 addresses or ranges, never a person. Exempting a person waits for FID-219's verified accounts.
- Each entry holds a range in CIDR form, a share, an end date and a short label. The share is either a number of GB per 30 days or none, meaning no limit. The label names the company, never a person.
- An entry with a share gets that share instead of 100 GB, and a hard cut 50 GB above it. An entry with no share is never over and never cut. Where two entries cover one address, the larger share wins.
- An entry stops applying on its end date (UTC). An entry may run at most 12 months, so a forgotten grant ends by itself.
- An exempt network has no 10 GB limit per file. The server says so in `{"t":"network","address":<address>,"relayExempt":<true or false>}`, which it sends right after `hello` on every socket, and the sender's page then offers the relay for any size.
- The list lives in the SSM parameter `/fidant/relay-exemptions` (SecureString) in `fidant-poc`, eu-north-1, never in this repository, because a customer's addresses are customer data (Invariants in `AGENTS.md`). CDK gives the signaling task the right to read it but never sets its value, so a deploy doesn't change the list. A maintainer edits it with one `aws ssm put-parameter` command.
- The signaling server reads the parameter every 5 minutes with the AWS SDK's SSM client, under its task role, which may read only that parameter. A list it can't read or parse leaves the last good list in place and logs one `exemptions` line with reason `invalid` or `unreadable`, so a typo never stops signaling or drops an exemption. Entries past their end date stop applying by themselves. The relay box fetches every minute, so an edit applies everywhere within about 6 minutes. Until the cutover (FID-263) the app box serves fidant.se, has no AWS role and so no exemptions.
- The relay box gets the list in the response to its signed push (see "Telling the server"). The server answers only a push whose signature it verified, over TLS, so the list needs no sealing. The response carries each entry's range, share and end date, never its label. The relay box keeps the last list it got on disk, readable only by root, so it survives a reboot and an outage of the server. The relay box applies each entry's share and hard cut when it builds the over list and the drop set, so the server's check at pairing needs no exemption logic of its own.
- Exempt networks are counted like any other, so their use can be read against their share.

### Asking us to lift a limit, and the lift by email

- Both messages, the one for a network over its share and the one for a link over 10 GB, carry an "Ask us to lift the limit" link: a `mailto:` to `limit@relay.fidant.se` with the subject and body filled in. The body holds the line `Fidant network: <address>`, the same in both languages, with the network's public address. The person sees all of it in their own mail program before anything is sent.
- The page learns the address from the server, in the `network` message that follows `hello`. It is the address the server already sees, and STUN tells a browser the same, so this reveals nothing new to anyone.
- Amazon SES receives mail for `relay.fidant.se` in eu-north-1 (endpoint `inbound-smtp.eu-north-1.amazonaws.com`, https://docs.aws.amazon.com/general/latest/gr/ses.html). `FidantDns` publishes the MX record. `FidantApp` holds the receiving identity (receiving needs a verified domain), a receipt rule with spam and virus scanning that takes only `limit@relay.fidant.se`, and a private S3 bucket that stores each mail encrypted at rest. A mail to any other recipient on the domain matches no rule, and SES blocks it after the SMTP conversation (https://docs.aws.amazon.com/ses/latest/dg/receiving-email-concepts.html). The rule has no Bounce action.
- AWS can read the stored mail: it isn't end-to-end encrypted, and `/privacy` says so. Fidant sends no mail for this, so 0030 stays as it is: the person's own mail program sends the request, SES only receives it, and nothing replies automatically.
- The bucket's lifecycle rule deletes every object 30 days after it was written, so a mail and anything kept about it are gone 30 days after it arrives.
- Every stored mail sends one alert without its content to its own topic, "Fidant relay requests", apart from the topics of the "Fidant ..." alarms, so a flood of mail floods only that topic. A maintainer reads a request for a lasting exemption from the bucket with the AWS CLI and answers it from their own mail, if at all.
- A Lambda in `FidantApp` reads each mail and grants a lift when all of these hold:
  - The mail has exactly one header From address, and SES's DKIM or DMARC verdict for it is PASS. A DKIM PASS means the signature's domain is the From domain, and a DMARC PASS means an aligned SPF or DKIM result. An SPF PASS alone covers only the envelope sender (`mail.source`), so it doesn't count (https://docs.aws.amazon.com/ses/latest/dg/receiving-email-notifications-contents.html).
  - SES's spam and virus verdicts aren't FAIL.
  - The From domain, and every parent of it, is off the list of throwaway and public inboxes.
  - The body has exactly one `Fidant network:` line, with an IPv4 address.
  - Neither that network nor the normalized From address had a lift in the last 30 days.
  - Fewer than 3 lifts have been granted in the last 24 hours, across all networks.
- A lift is a temporary exemption: a share of 150 GB and a hard cut at 200 GB until the end of the 7th day after the grant, with no 10 GB limit per file while it runs. It applies everywhere within about 6 minutes, as an exemption does. Where a company exemption also covers the network, the larger share wins.
- A request that gets no lift gets no answer. The page promises a lift only "if your network can get one", and the mail stays in the bucket for a maintainer.
- The mail doesn't prove that the sender is on that network. Lifting a network the sender doesn't use only gives that network more room, but it also uses up that network's lift for 30 days. Anyone who knows a network's address can do that. A catch-all domain with DKIM gives one sender any number of From addresses, so the bound is one lift per network every 30 days and 3 a day in all.
- The Lambda runs with reserved concurrency 1. It records each lift as two empty objects in the bucket, `lifts/network/<address>` and `lifts/email/<normalized address>`, which the lifecycle rule deletes after 30 days. It checks the 30-day rules by whether those objects exist, and the daily limit by counting the `lifts/network/` objects of the last 24 hours. It writes the active lifts to the SSM parameter `/fidant/relay-lifts`, which only it writes, so it never races a maintainer's edit of `/fidant/relay-exemptions`. The parameter holds at most 24 entries, under the standard tier's 4 KB (https://docs.aws.amazon.com/systems-manager/latest/userguide/parameter-store-advanced-parameters.html). Each entry is an exemption entry, `{"range":"<address>/32","shareGb":150,"until":"<YYYY-MM-DD>","label":"Temporary lift"}`. The signaling server reads it with the exemptions, so the relay box gets lifts in its exemption list.
- An active lift's network address is then kept in plain text for its 7 days: in SSM, in the server's memory and in the relay box's exemption list, as every exemption is, because applying it needs the address.
- The normalized address is the From address in lower case with any `+` and what follows it in the local part removed. For `gmail.com` and `googlemail.com`, the dots in the local part are removed too and the domain reads `gmail.com`, because Gmail delivers all of those to one mailbox.
- The list of throwaway and public inboxes is a pinned copy of the public `disposable-email-domains` list in this repository (its license to verify before the copy), changed only by pull request. Most such inboxes can't send signed mail anyway, and no list is complete, so it adds friction; the once-per-network rule and the daily limit stay the bound.
- After the email link, the page says: email us from your own address; if your network can get a lift, it gets 50 GB more for 7 days within a few minutes.
- Not GitHub issues, which are public and would publish the address, and not a personal mailbox: request mail stays in AWS.
- One network can then relay at most 200 GB in 30 days. After FID-264, closing the relay by abuse needs about 6 addresses with a lift, which the daily limit spreads over at least 2 days.

## Consequences

- One network can relay at most 150 GB in 30 days, or 200 GB with a lift, plus up to a minute of traffic. After FID-264, closing the relay by abuse needs about 8 addresses. Before it, with the 4 TB pool, about 15.
- Everyone behind one carrier or office address shares 100 GB. A network that reaches it gets a message, not failed transfers, unless it skips the page.
- A forged UDP source can raise another address's count, because the kernel counts packets before coturn checks them. A forger who sends 100 GB at our relay can make one network lose the relay, never anything else, for up to 30 days, and that traffic counts toward our pool like any other inbound flood. Counting only what coturn accepts needs coturn's own counts per session, which this record leaves for later.
- An address that crossed 100 GB inside one transfer is on the over list from the next run. Its next pairing gets the message.
- From FID-398, the relay box keeps per-address counts for 30 days. `/privacy`, `docs/how-fidant-works.md` (the relay's traces, "Every path and its traces" and the `/how/traces` explorer) and the `technical` text in `apps/web/src/i18n/en.ts` and `sv.ts` change in the pull requests that build it. 0007's "keeps no log" stays true: the counts are not a log, and the record says what they are.
- From FID-395, the server keeps, in memory, the match hashes of the networks over their share. That changes what `docs/how-fidant-works.md` says the server keeps.
- The server sends a new message, `network`, and from FID-395 a second, `relay-share`. Pages from before this record ignore the server's new messages, so no existing message changes shape.
- FID-398's change to `apps/infra/relay/install.sh` replaces the relay box. The new box makes a new key pair, so the relay is offered nowhere until a pull request commits its public key and that merge is promoted (0013).
- An exemption covers everyone on that network, guest Wi-Fi included, and anyone who later gets one of its addresses, until its end date.
- An entry with no share can use the whole pool, and 0021's cap then closes the relay for everyone until the 1st. Whoever adds such an entry also decides whether to raise `relayOverageBudgetUsd`.
- An exempt network has no limit per file, so a large transfer that starts near an entry's share can pass its hard cut and be cut half way. A side that isn't exempt and relays a large file from an exempt sender through its own allocation is charged for it, and can reach its own hard cut half way. An allowance never shows the server a link's exact size, so it can't keep that side off the relay.
- From FID-397, `/privacy` says that exempt companies' address ranges are kept in AWS while their entry runs, and on the relay box.
- FID-219's three windows and escalating steps wait for verified accounts. This record has one window and one step.
- The recipient of a link over 10 GB that has no direct route waits, as for a question nobody answers, until the sender removes it or leaves. Anything the page sent to end that wait would differ from what a sender who never allows the relay sends.
- A sender who ticks the box and then chooses, replaces or removes the file loses the tick, whatever the new file's size, and ticks the box again to allow the relay. Nothing announces the untick: the box sits under the folded "Connection options".
- 0021's cap, its alarms and its budget don't change. The month running out still closes the relay until the 1st (FID-124 question 3).

### Replacements to 0006, 0007 and 0013

The rows below hold from the merge that the row names. Rows for 0023's `/relay-secret/` guard (Part 3) and for what mail 0012 and 0016 say Fidant sends (Part 6) are added by those parts, quoting the exact sentences. From this record's merge, only the `network` message in the 0006 row and the 10 GB limit in the 0007 row hold. The rest of each row holds from the merge of the FID named in it.

| Where it says                                                                               | Read                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0006: "The address is only a key in an in-memory count. It is never logged."                | The address is a key in in-memory counts, and the server sends each socket its own address in `network`. It is never logged. From FID-395, the server also matches it against relays' over lists as a keyed hash (0039).                                                                                                                                                                                                                                                                         |
| 0013: "So the relay box keeps no log of relayed transfers, but it does keep certbot's log." | So the relay box keeps no log of relayed transfers, but it does keep certbot's log. From FID-398, it also keeps for 30 days its per-address counts and over list as keyed hashes, and the exemptions it last got (0039).                                                                                                                                                                                                                                                                         |
| 0007: "A bandwidth cap waits until transfers through the relay have been measured."         | The sender's page allows the relay only for a file whose padded size is at most that of 10 GB (up to 10,066,329,600 bytes) unless the network is exempt, so an allowance shows the server that bound and no more; a modified page can skip the check. From FIDs 395 and 398, each address may relay 100 GB in 30 days before the relay isn't offered to it, and 150 GB before the relay box drops its relayed traffic. From FID-397, a maintainer can exempt a network from these limits (0039). |

### Left to the pull requests that build it

- The exact nftables rules, after a spike in Ubuntu 24.04 (the networks harness): the counter set, its timeout, and the STUN Binding match on 3478.
- The wording of both messages, in English and Swedish.
- The order of the pull requests.
- The JSON shape of an exemption entry, and the runbook to add, change and remove an entry, with checks as `docs/decisions/README.md` asks.
