# Every server log line

Written as one JSON line, `{event, ...fields}`, to stdout. On fidant.se the container's output goes to `FidantSignal`'s CloudWatch log group, which keeps each line 14 days; AWS then deletes it, typically within 72 hours. `LogEvent` and `LogFields` in `packages/protocol/src/server-log.ts` are the only allowed shape; /privacy lists them from the same type. A refused start writes one plain-text line to stderr instead, naming a missing or bad setting or file and never a secret.

Fields: `link` (first 6 characters of a link ID), `links` (a count), `bytes` (a message size), `reason`, `code` (an error code), `port`, `path` (the route), `relay` (a relay's ID), `keySha256` (the SHA-256 of the public key in a relay's certificate, in SPKI DER, as 64 hex characters), `returned` (`true` when the server kept that key for that relay before, since it started, and otherwise left out), `daysLeft` (the whole days until a relay's certificate expires).

There is one `joined` line for each `joined` the server sends, so a recipient's repeated join after a dropped route logs `joined` again for the same link, or `refused` with `busy` past the link's 10 pairings, or `refused` with `unverified` when its token doesn't fit. A repeated join that crosses the sender's refusal logs `joined` and then the sender's `refused` with `drop` for that attempt. No event or field says that a join was a repeated one. Two `joined` lines for one link with no `left`, `refused` or `host-gone` line between them show either a repeated join or a sender who allowed our relay when asked, because the server logs neither the grant nor the `refused` with `turn` that follows it (see "Allowing the relay"). A `path` line with `failed` between the two hints at the grant, since the asked attempt reports `failed`, but `path` lines carry no link, so another transfer's line can fall there too. With no such line between them, it was a repeated join, or a new attempt after the CLI, as the sender, refused the recipient with `turn` after a drop, which a second `path` line for the new connection then follows (when a repeated join crossed the CLI's refusal, a `refused` line with `drop` sits between the two, which the page ignores): the `path` line is written once per connection and not again after a recovery, and not at all while the sender can't name the path.

A page, or the CLI, that takes its attempt back on a new socket logs `resumed`, or `resume-refused` when the server refuses (see "Taking an attempt back on a new socket"). A takeover of the sender's side after the recipient asked again logs `joined`, or `refused` with `busy` past the link's 10 pairings. The server logs nothing when it starts to hold a side. When a hold runs out, that side's `host-gone` or `left` line comes up to 30 s after its socket closed, and when both sides were held and the sender's hold runs out first, the log shows `left` and no `host-gone`. The sender's page, and the CLI, send `host` again when the link's current connection reports `disconnected`: while another socket still holds one of its links, each such `host` logs `error` with `already-hosted` again.

A sender that takes its links back with its `owner` logs `host` for its new socket, and first `host-gone` for each link that had a recipient. No line says that it was a takeover. `host-closed` for the old socket comes only when that still held other links.

A `join` from the Request a file page or `fidant request`, which waits for its sender, logs `parked` (decision 0074). When a sender then hosts the link, the server logs `host` and then `joined`, or `refused` with `busy` past the link's 10 pairings. A second waiting page for the same link, or one past its address's 8, logs `refused` with `busy`. A parked page that leaves logs nothing, so a `parked` line can have no line that ends it. The page parks again after `busy`, every 5 s, after its socket drops while it waits, after `host-gone` before the file arrives, and on a one-to-one request after the connection ends before the offer (0131), each on a link for one person only until its fifth answered connection ends, unless the requester said "It matches" or an answer was taken (see "How many guesses"), so one request can log several `parked` lines, and one `refused` with `busy` for each retry while another page holds the link's place. `fidant request` parks again in the same cases, with the same limit, and without `--group` it also joins again after a drop once the file was arriving (0133). That logs more of the same lines: `joined`, or `parked` when the sender no longer hosts the link, and a `joined` and a `refused` with `busy` every 5 s while the sender still holds the old connection. `fidant receive` logs the same lines after such a drop, so a send link can have a `parked` line too (0146). It can also have one from before the accept, from the receive page or `fidant receive`, when the sender left and the recipient waits for it (0186), and then a `refused` with `busy` every 5 s if another recipient already waits on the link. So the server can tell that the transfer dropped and that the CLI joined again, but not how much of the file had arrived. A page with several links (0112) logs a `parked` line for each, close together and from one address, each with its own link ID's first 6 characters, so the server can tell they likely come from one requester, as it could for several tabs.

A group request (0108, 0118) logs no other event, only more of the same lines, all with the link ID's same first 6 characters. For each submission the log shows a `host` and a `joined` when a request link's page opens and pairs with the parked requester, `relay` lines for that pairing's setup, a new `parked` once the sender's key has reached the requester's page, which parks another attempt for the next sender while the card has room, or later, once room frees: a pairing on any of the tab's group links ends, a card is removed or a link stops (0118, 0122), a `host-gone` and a `host` when the page lets go of the link once FORM has arrived, and when the requester's page stopped its submission, a `host` and a `joined` when its user presses Submit, that pairing's `relay` lines, and, once the submission has arrived, the lines that end the pairing, such as `host-closed` and `host-gone` as the page closes its socket. Several senders' lines interleave, since up to 4 pair at once, and `already-hosted` comes only when the requester's page has no room. `fidant submit` logs the same lines as the page when it asks for a text or a pick, and otherwise one pairing, with a let-go only when the requester's page stopped it or the CLI's fifth connection ended. A page that is opened and never submitted logs only its first `host` and `joined`, its `parked` and its let-go. So the server can count a group request's opened submit pages and its submissions, see when each came and how many overlap, and tell from the `join` that the link is a group's. `fidant request --group` logs the same lines, with the CLI in the page's place (0128). Link IDs and timestamps are on 0001's "Not secret" list, so this is metadata, not a leak.

| Event | Fields | Path |
| --- | --- | --- |
| `listening` | `port` | start |
| `upgrade-rejected` | `reason` | failures and refusals |
| `bad-message` | `bytes` | failures and refusals |
| `rate-limited` | none | failures and refusals |
| `error` | `code` | failures and refusals |
| `host` | `links` | all |
| `host-gone` | `link` | failures and refusals; group request |
| `host-closed` | `links` | all |
| `joined` | `link` | all |
| `parked` | `link` | request, 0074; failures and refusals, 0146, 0186 |
| `refused` | `link`, `reason` | failures and refusals; emailed |
| `relay` | `link`, `bytes` | all |
| `relay-dropped` | `link`, `bytes` | failures and refusals |
| `path` | `path` | all |
| `left` | `link` | all |
| `email` | `link`, `reason` | emailed |
| `code` | `link`, `reason` | emailed |
| `verified` | `link` | emailed |
| `resumed` | `link` | failures and refusals |
| `resume-refused` | `link` | failures and refusals |
| `slack-installed` | none | Slack install |
| `slack-not-installed` | none | Slack install |
| `relay-key` | `relay`, `keySha256`, `returned` | relay check, no transfer |
| `relay-cert` | `relay`, `daysLeft` | relay check, no transfer |
