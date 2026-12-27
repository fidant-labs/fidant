# Signaling: the rules in force

This summary comes from the decision records that name `signaling`. Where it differs from a record, the record wins, read with the records that amend it.

The server is `apps/server/src/signaling.ts` and `apps/server/src/server.ts`, the messages are in `packages/protocol/src/signaling.ts` and the client is `packages/transfer/src/signaling-client.ts`. A **host** is a sender's socket and a **guest** is a recipient's. A **window** is the 30 seconds between two heartbeats.

## Who may connect

- The WebSocket is at `/signal`. An upgrade is taken with no `Origin`, with one whose host matches `Host`, or with one exactly equal to `PUBLIC_ORIGIN` ([0023](../decisions/0023-hosting-off-the-box.md)).
- A client counts by its address, an IPv6 one by its /64 ([0006](../decisions/0006-signaling-limits-and-turn-credentials.md)). `X-Forwarded-For` is trusted only from loopback or a range in `TRUSTED_PROXIES`, and only its rightmost entry. More than one such line from a trusted proxy gets 400 ([0023](../decisions/0023-hosting-off-the-box.md)), also for an HTTP request with a body ([0210](../decisions/0210-share-waiting-bodies-between-addresses.md)). The load balancer must append the client's address, without its port ([0023](../decisions/0023-hosting-off-the-box.md)).
- Links name no server. A build with `SIGNALS_FILE`, as on fidant.se, connects to the first entry of `apps/web/signals.json` ([0023](../decisions/0023-hosting-off-the-box.md)) and publishes the list at `/signals.json` for the CLI. Without a list, both use `/signal` on the page's own host, but the CLI has its own copy for fidant.se. An installed CLI refuses a list whose entries hold more than `id` and `url` ([0046](../decisions/0046-command-signaling-name-and-type.md)).
- An address is only a key in counts in memory, never logged ([0006](../decisions/0006-signaling-limits-and-turn-credentials.md), [0210](../decisions/0210-share-waiting-bodies-between-addresses.md)).

## Limits

| What                                               | Limit                                   | Past it                                                                                                                                     |
| -------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Open sockets                                       | 1,000                                   | The upgrade gets 503 ([0006](../decisions/0006-signaling-limits-and-turn-credentials.md))                                                   |
| Open sockets per address                           | 32                                      | The upgrade gets 429 ([0006](../decisions/0006-signaling-limits-and-turn-credentials.md))                                                   |
| Messages from one socket                           | 1,000 per window, invalid ones included | Closed with 1008 ([0006](../decisions/0006-signaling-limits-and-turn-credentials.md))                                                       |
| Links one host may have                            | 256                                     | Closed with 1008, as an invalid message ([0006](../decisions/0006-signaling-limits-and-turn-credentials.md))                                |
| Pairings per link, for each host of a group link   | 10 per window, repeated joins included  | `refused` with `busy` ([0031](../decisions/0031-ice-restart-recovery.md), [0118](../decisions/0118-concurrent-group-senders.md))            |
| Waiting joins                                      | 1 per link, 8 per address               | `refused` with `busy` ([0074](../decisions/0074-held-join-for-request-pages.md))                                                            |
| Hosts on one group link                            | 8                                       | `already-hosted` ([0118](../decisions/0118-concurrent-group-senders.md))                                                                    |
| Bytes queued to one socket                         | 256 KiB                                 | Relayed messages to it are dropped ([0006](../decisions/0006-signaling-limits-and-turn-credentials.md))                                     |
| Bytes queued to one socket                         | 512 KiB                                 | It is ended at the next message the server would send it ([0016](../decisions/0016-audit-limit-fixes.md))                                   |
| Bytes queued to all sockets                        | 32 MiB                                  | Sockets are ended until the rest fits ([0204](../decisions/0204-bound-the-total-queued-to-sockets.md))                                      |
| Frames in a message, pieces of an unfinished frame | 64 each                                 | The socket is ended ([0204](../decisions/0204-bound-the-total-queued-to-sockets.md))                                                        |
| Pongs waiting for one socket                       | 1                                       | Another ping ends it ([0204](../decisions/0204-bound-the-total-queued-to-sockets.md))                                                       |
| HTTP requests with a body waiting for an answer    | 200, and 32 per address                 | 503 ([0206](../decisions/0206-limit-http-requests-and-connections.md), [0210](../decisions/0210-share-waiting-bodies-between-addresses.md)) |
| All connections, WebSockets included               | 1,500                                   | The new one and every idle HTTP one are closed ([0206](../decisions/0206-limit-http-requests-and-connections.md))                           |

- Two limits have no record: more than 16,384 characters in a relayed payload or 64 KiB in a message closes the socket.
- For the 32 MiB, a message counts as its text and 300 bytes, and a socket as the most it has had queued since it opened. Only a socket above 33 KB can be ended, first the largest at the address that counts for the most. A higher socket limit needs a higher total, and the arithmetic for the task's memory again ([0204](../decisions/0204-bound-the-total-queued-to-sockets.md), [0199](../decisions/0199-one-signaling-process-until-measured.md)).
- The 1,500 connections are the socket limit plus 500 ([0206](../decisions/0206-limit-http-requests-and-connections.md)). The 32 bodies per address are the same constant as the 32 sockets ([0210](../decisions/0210-share-waiting-bodies-between-addresses.md)).
- Every request with a body gets `connection: close`. An `Expect` header other than `100-continue` gets 417 ([0206](../decisions/0206-limit-http-requests-and-connections.md)).
- An invalid message gets `error` `bad-message` and closes the socket. `wrong-role`, `already-hosted`, `already-joined` and `not-on-link` leave it open ([0006](../decisions/0006-signaling-limits-and-turn-credentials.md)).

## Hosting, joining and refusing

- `host` carries the sender's full list of links, and a hosted link it leaves out is unhosted ([0033](../decisions/0033-signal-socket-takeover.md)). One that another socket holds gets `already-hosted` ([0006](../decisions/0006-signaling-limits-and-turn-credentials.md)) and the server hosts the rest. The sender hosts again every 5 seconds until it has them all ([0074](../decisions/0074-held-join-for-request-pages.md)).
- **`owner`** is 16 random bytes a sender makes once and sends with every `host`. A `host` takes a link from another socket with the same `owner`: the server ends that socket, and its recipient gets `host-gone`. On a group link the sender gets its own place back, also when no join is parked. `owner` never takes an emailed link, or one with an armed attempt, which only the resume token moves. The server compares it in constant time, tells it to nobody and forgets it with the socket. It is never logged, stored, printed or put in a URL. After a `bad-message` the sender drops `owner` first, and its relay grants only if the next `host` is refused too ([0215](../decisions/0215-take-links-back-with-the-senders-secret.md)).
- The recipient makes a random 16-byte attempt ID for each attempt. A `join` sent again on the same socket keeps it ([0031](../decisions/0031-ice-restart-recovery.md)). The sealed signals are bound to it, and a `refuse` that names another attempt than the bound guest's is ignored ([0006](../decisions/0006-signaling-limits-and-turn-credentials.md)).
- A link has one guest, and another `join` gets `busy` ([0018](../decisions/0018-restart-warm-up-window.md)), except on a group link. A bound guest may repeat its own `join`, and any other `join` on its socket gets `already-joined` ([0031](../decisions/0031-ice-restart-recovery.md)).
- `joined` goes to the guest first and then to the host, with the ICE servers for that connection ([0006](../decisions/0006-signaling-limits-and-turn-credentials.md)).
- Whoever knows a link ID can host the link while nobody else does, or occupy it as its guest. Without the key they learn no content ([0006](../decisions/0006-signaling-limits-and-turn-credentials.md), [0074](../decisions/0074-held-join-for-request-pages.md)). With a send link's key they can send its recipient their own file, and only a compared safety number shows it ([0215](../decisions/0215-take-links-back-with-the-senders-secret.md)).

## Waiting for a sender

- A `join` with `wait` for a link that nobody hosts is parked, also just after a start. The server answers nothing until a host comes, and then pairs the two. A park has no time limit and ends when it is paired or its socket closes ([0074](../decisions/0074-held-join-for-request-pages.md)).
- `wait` never comes with an email token. The request page ([0074](../decisions/0074-held-join-for-request-pages.md)) and `fidant request` ([0106](../decisions/0106-cli-request.md)) send it. On a send link, `fidant receive` sends it after its accept ([0146](../decisions/0146-cli-receive.md)), and the page and the CLI while they wait for a sender that left ([0186](../decisions/0186-wait-for-a-sender-whose-socket-dropped.md)).

A group link's card ([0118](../decisions/0118-concurrent-group-senders.md)) and `fidant request --group` ([0128](../decisions/0128-cli-group-request.md)) add `group` to `wait`, and then ([0118](../decisions/0118-concurrent-group-senders.md)):

- Another socket may host the link too while a group join is parked on it, every host has a guest, a held one included, and there are fewer than 8 hosts.
- A group join takes any host without a guest, and is parked when each has one. A `join` without `group` takes only the link's first host.
- When a guest leaves or is refused, the parked join gets the freed host. After a refusal with `turn`, it gets the host only if it is still free 30 seconds later.
- Each pairing has its own attempt, pairing limit, resume tokens and holds. Messages carry only the link ID.
- The requester's side takes at most 4 senders at once and parks one more join while it has room. A join that ends before the sender's key came waits 5 seconds before it parks again, or a sender that keeps refusing would use up its 10 pairings ([0118](../decisions/0118-concurrent-group-senders.md), [0128](../decisions/0128-cli-group-request.md)).
- After a delivered submission ([0124](../decisions/0124-hold-a-delivered-group-pairing.md)), or one that a time limit cuts after the accept ([0125](../decisions/0125-group-pairing-time-limit.md)), that pairing's socket stays until `host-gone`, or for 5 seconds, so that the next join doesn't get a sender that is leaving.

## When the route or a socket drops

- **The route drops, the sockets stay.** Between two pages, the recipient repeats its `join` when its open connection goes `disconnected` ([0031](../decisions/0031-ice-restart-recovery.md)), or straight from `connected` to `failed` ([0039](../decisions/0039-straight-to-failed-recovery.md)): once per change of state and never on a timer, because each repeat is one of the link's 10 pairings. The server sends both sides a new `joined`, and the sender restarts ICE. A repeat that the server refuses leaves the guest bound. Without a route after 30 seconds the connection ends ([0031](../decisions/0031-ice-restart-recovery.md)).
- **The CLI can't restart ICE.** As sender it refuses the attempt with `turn`, so that the recipient joins again and the file continues, or with `drop` when the link has the safety number ([0050](../decisions/0050-command-recovers-on-a-new-attempt.md)). As recipient it never repeats a bound `join` and keeps no resume token ([0147](../decisions/0147-shared-receiver.md)). After the accept it makes a new attempt instead, except with `--group` ([0133](../decisions/0133-cli-request-continues-a-dropped-file.md)).
- **Arming.** When the sender reports a `path` other than `failed` and the guest is still bound, the server gives each side its own resume token ([0033](../decisions/0033-signal-socket-takeover.md)). A transfer whose route the sender can't name has no token ([0181](../decisions/0181-show-a-route-only-when-known.md)).
- **The hold.** An armed side whose socket closed with no close frame (1006) keeps its place for 30 seconds, but not past the heartbeat that would have ended a silent socket. A close with a frame frees the place at once, and so does an end by the server for a broken limit or message, a missed heartbeat, a full queue or a restart ([0033](../decisions/0033-signal-socket-takeover.md), [0204](../decisions/0204-bound-the-total-queued-to-sockets.md)). Three ends by the server count as a lost network, and the armed attempts the socket still has are held: after a takeover ([0033](../decisions/0033-signal-socket-takeover.md)), after `owner` took a link from it ([0215](../decisions/0215-take-links-back-with-the-senders-secret.md)), and for a second waiting ping ([0204](../decisions/0204-bound-the-total-queued-to-sockets.md)).
- A hold also ends when the attempt ends on the other side. While a host is held, `host` gets `already-hosted` and `join` gets `busy`, except beside it on a group link ([0118](../decisions/0118-concurrent-group-senders.md)). Messages to a held side are dropped ([0033](../decisions/0033-signal-socket-takeover.md)).
- **Taking over.** A new socket sends `resume` with the token, also while the old socket still looks open, which the server then ends. Each takeover replaces the token, and a client sends each token at most once. If the sender hadn't answered a repeated `join`, its takeover sends both sides a new `joined`. Every refusal is a `resume` without a token ([0033](../decisions/0033-signal-socket-takeover.md)).
- The sender sends `resume` before `host`, and waits for the answers ([0033](../decisions/0033-signal-socket-takeover.md)), also for an attempt that ended meanwhile, which it then refuses to free its link ([0214](../decisions/0214-free-an-ended-attempt-after-a-lost-connection.md)).
- A silent socket keeps its links until the heartbeat ends it, up to a minute, unless its sender takes them back first ([0215](../decisions/0215-take-links-back-with-the-senders-secret.md)). A sender whose open connection goes `disconnected` sends its `host` again, unchanged, so that a dead socket closes ([0033](../decisions/0033-signal-socket-takeover.md)).
- On `pagehide` the pages close their socket with 1000, unless the browser keeps the page ([0033](../decisions/0033-signal-socket-takeover.md)).

## When the server restarts

- Hosted links, pairings and tokens live in one process's memory and go with it ([0018](../decisions/0018-restart-warm-up-window.md), [0033](../decisions/0033-signal-socket-takeover.md)).
- On SIGTERM the server closes every socket with 4012 and exits within a second. On 4012, and on 1012 from older servers, the client reconnects at once with no back-off ([0025](../decisions/0025-restart-close-code.md)). On fidant.se clients may see the load balancer's 1006 instead, which isn't settled ([0023](../decisions/0023-hosting-off-the-box.md)).
- After any other close the client waits a random time of up to 1 second, doubled for each socket in a row that failed or closed within 10 seconds, 30 seconds at most ([0018](../decisions/0018-restart-warm-up-window.md)).
- For 60 seconds after a start, twice that longest wait, a `join` without `wait` for an unknown link gets `starting` instead of `unknown`, and the recipient asks again after 1 second ([0018](../decisions/0018-restart-warm-up-window.md)).

## The relay's part in signaling

- `host` carries `turn` for the whole send and `turnLinks` for single links. Either allows the relay for a `join`, and both are off unless the sender chooses it ([0036](../decisions/0036-relay-off-by-default.md)). An armed attempt keeps its choice until the sender's next `host`, so a takeover, whose `resume` comes first, doesn't lose the relay ([0033](../decisions/0033-signal-socket-takeover.md), [0036](../decisions/0036-relay-off-by-default.md)).
- When the relay isn't allowed but one is up, both sides get `turn-up` after `joined`, except after a repeated `join` or a takeover. A sender that then allows it sends `host` first and `refuse` with `turn` second, and the recipient joins again ([0036](../decisions/0036-relay-off-by-default.md)).
- With the relay allowed, `joined` carries the first relay in `apps/server/relays.json` that is up ([0015](../decisions/0015-relay-switch.md)), with credentials made for that `joined` ([0031](../decisions/0031-ice-restart-recovery.md)) that work for 5 minutes ([0006](../decisions/0006-signaling-limits-and-turn-credentials.md)). Otherwise it carries only that relay's `stun:` URLs, or the first listed relay's when none is up. A relay starts down and is checked at start and every 60 seconds: one passed check makes it up, two failed in a row make it down ([0015](../decisions/0015-relay-switch.md)). Without a relay list, `joined` carries only `STUN_URLS` ([0044](../decisions/0044-delete-the-app-box.md)).
- fidant.se's pages, and the CLI without `--signaling`, drop each URL in `joined` that the pages don't name ([0185](../decisions/0185-take-only-named-stun-servers.md)).
- `/relay-status` is public. The load balancer's health check needs its 200 ([0023](../decisions/0023-hosting-off-the-box.md)), and the relay cap's Lambda reads only a JSON array of exactly `{id, up}`, so a new field needs the Lambda changed first ([0015](../decisions/0015-relay-switch.md)). `/relay-secret/<id>` gives a relay its secret only for a signed POST ([0139](../decisions/0139-relay-proves-its-name.md)).

## Logs

- A line names at most the first 6 characters of a link ID ([0033](../decisions/0033-signal-socket-takeover.md)). No line holds an address, an attempt ID ([0006](../decisions/0006-signaling-limits-and-turn-credentials.md)), a token ([0033](../decisions/0033-signal-socket-takeover.md)), `owner` ([0215](../decisions/0215-take-links-back-with-the-senders-secret.md)) or the sender's relay choice, the refusal reason `turn` included ([0036](../decisions/0036-relay-off-by-default.md)).
- `host` is logged only when the list of links changes ([0009](../decisions/0009-relay-opt-out-follow-ups.md)). A park logs `parked`, and its end by a closed socket logs nothing ([0074](../decisions/0074-held-join-for-request-pages.md)). A hold's start logs nothing, and `resume` logs `resumed` or `resume-refused` ([0033](../decisions/0033-signal-socket-takeover.md)). Ending a socket for its queue ([0204](../decisions/0204-bound-the-total-queued-to-sockets.md)) and refusing a request with a body ([0210](../decisions/0210-share-waiting-bodies-between-addresses.md)) log nothing.
- From `owner` the server can tell that two connections, and their addresses, are the same sender's, also after a send page made new links ([0215](../decisions/0215-take-links-back-with-the-senders-secret.md)).

## How it runs on fidant.se

- One Fargate task (0.25 vCPU, 0.5 GB) in Stockholm runs behind a load balancer at `sto.signal.fidant.se`. Two tasks never run at once, so a release that changes the signaling image, and no other, stops signaling for about 2 minutes or more. `/signal` is never reachable through the CDN, and signaling has no IPv6 ([0023](../decisions/0023-hosting-off-the-box.md)).
- It stays one process until, on an ordinary day, the load balancer counts 1,200 connections (at most 600 sockets) for 5 minutes or the CPU averages 60 % for 15. Then come a larger task and a higher socket limit, and later a second process that the link names, not a shared store ([0199](../decisions/0199-one-signaling-process-until-measured.md)).
- No web ACL and no limit per source stand in front of the server, so about 32 addresses can fill the 1,000 sockets. Three alarms email the maintainers near the limits (`docs/runbooks/signaling.md`), and a web ACL is the step if one shows a real flood of requests ([0199](../decisions/0199-one-signaling-process-until-measured.md)).
- With `SIGNALING_ONLY=1` the server serves no pages, only `/signal`, the two relay routes ([0023](../decisions/0023-hosting-off-the-box.md)) and Slack's two (see "Proposed records").
- `apps/web` holds no AWS-specific code, and `apps/server` none outside a seam with a neutral default, today only the `Mailer` type ([0023](../decisions/0023-hosting-off-the-box.md)).
- The load balancer closes a connection idle for 2 minutes. The server pings each socket every 30 seconds, and with `HTTP_KEEP_ALIVE_MS` at 125000 it closes an idle HTTP connection later than the load balancer. The load balancer's logs are off, and the server's lines are kept 14 days ([0023](../decisions/0023-hosting-off-the-box.md)).

## Email, which is off

No deployment sets `MAIL_ENABLED`, but the code for emailed links and its tests stay ([0030](../decisions/0030-email-off-until-verified-transfers.md)). Its limits ([0016](../decisions/0016-audit-limit-fixes.md)) are in `docs/how-fidant-works/emailed-links.md`.

## Proposed records

- Not built: an address that has relayed 100 GB in 30 days gets a `relay-share` message instead of a relay, and a `network` message tells each socket its address ([0043](../decisions/0043-relay-share-per-address.md)).
- Partly built: `@fidant/protocol` holds what the server parses or produces, and `@fidant/transfer` what the clients agree on among themselves. `AGENTS.md` doesn't state the rule yet ([0117](../decisions/0117-package-boundaries.md)).
- Built, but not accepted yet: the wait for a sender that left, 15 seconds on a send link ([0186](../decisions/0186-wait-for-a-sender-whose-socket-dropped.md)), and Slack's two routes, `/slack/command` and `/slack/oauth` ([0032](../decisions/0032-slack-and-mattermost-commands.md)).

## Records that add no rule here

- [0065](../decisions/0065-address-change-tested.md): a takeover after a changed public address is tested only for the recipient, behind a stand-in for the load balancer.
