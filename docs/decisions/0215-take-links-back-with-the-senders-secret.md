# 0215: A sender takes its links back with a secret of its own

- Status: Proposed
- Date: 2026-12-26
- Linear: FID-1023
- Features: signaling, recovery

This record amends 0033 (`0033-signal-socket-takeover.md`) and 0214 (`0214-free-an-ended-attempt-after-a-lost-connection.md`), which stay Accepted. Read them with the rows under "Replacements". It is Proposed until the owners accept it.

## Context

- A sender hosts its links with `host`. When its connection dies without a close, as when a laptop sleeps or changes network, the server keeps the links for the dead socket until the heartbeat ends it, for up to a minute.
- The resume token (0033) proves that a new socket is the same sender's, but only while the server holds an attempt that has opened. 0214 used it for an attempt that ended meanwhile. Two cases were left:
  1. Nobody has opened the link yet, so there is no token. The sender gets `already-hosted` from its own old socket, for up to a minute.
  2. Only the sender's connection died, and the server heard the recipient quit. The quit spends the token, and the link stays with the old socket for 58 to 62 s (measured in 0214). A new recipient is paired with that socket and hangs at "Connecting".
- In case 2 someone else who has the link, and asks for it again and again, can also host it as soon as the server lets go, before the sender's next try, which comes every 5 s. Anyone can host a link ID nobody hosts (0006, 0012), so that isn't new, but a sender that is back shouldn't lose to it.
- The same address is no proof: people behind one address could push each other out with the link alone (0214, option D).

## Options considered

| Option                                                     | For                                                                                | Against                                                                                                                                                                                                |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **A. One secret per sender, sent with every `host`**       | One optional field. Covers both cases. Released CLIs and open tabs work as before. | One more secret in the server's memory. A gap stays: once the server let go of the old socket, anyone with the link can host it before the sender is back.                                             |
| B. A, and the server remembers the secret for some minutes | Narrows that gap.                                                                  | Memory that outlives the socket needs limits of its own. "Our server forgets its links within a minute" would be untrue. It locks out someone who moves a request from a dead laptop to a phone.       |
| C. A, and link IDs that only their maker can host          | Closes the gap for send links for good, and the server stores nothing.             | A new link format: older CLIs must upgrade and open tabs break once. It can't cover request links, whose maker is the requester and not the sender. Far more code. An issue of its own, if we want it. |
| D. Leave it                                                | Nothing to build. It passes by itself within a minute.                             | A change of network, likely the most common loss, leaves a link that looks alive and connects nobody.                                                                                                  |

## Decision

A.

1. **The secret.** The sender controller, which the send page, a request link's page and the CLI share, makes 16 random bytes once, as 22 base64url characters. It sends them as the optional field `owner` with every `host`. They derive from nothing, stay in memory and are never logged, printed, stored or put in a URL. One secret for the whole sender, and not one per link, adds one field and tells the server nothing it couldn't tell from the list of links on one socket.
2. **The takeover.** The server keeps `owner` with the socket and compares it in constant time. When a `host` names a link that another socket holds with the same `owner`, the server ends the old socket as `resume` does (`terminate()`), unhosts the link there and hosts it for the new one. A recipient paired with the old socket gets `host-gone` and joins again by itself (0186). Another `owner`, or none on either side, gets `already-hosted` as before.
3. **An armed attempt goes only to its token.** `owner` doesn't take a link whose attempt the server has armed, whether its sender's side is held or its old socket still looks open. The controller sends `resume` before `host`, so normally the attempt has moved already. The rule covers the rest:
   - A `resume` that was refused, or a token that was lost with a socket: the link waits as it does today, until the attempt ends. Taking it would free it a little sooner, but the server can't tell this from the next case.
   - A `host` of an earlier socket of the same page that arrives late, after a newer socket took the attempt back: it can't take the attempt. If it takes an idle link, the newer socket is ended as at a lost network, so its attempts are held, and the page's next socket takes them back with their tokens.
   - A `host` sent again on the live socket: the socket already holds its links, so nothing changes.
4. **Group requests.** Each sender of a group link has its own place (0118). The takeover looks at every place of the link and gives the new socket the one its `owner` held, also when no `join` is parked, when a new sender would get `already-hosted`.
5. **Emailed links.** `owner` doesn't take a link that has an email binding. Dropping the binding would let the same link ID open with no code, and moving it would keep alive a link that the send page has already declared dead (0012). So the link stays with its old socket and its binding until that socket ends. The send page never hosts such a link again.
6. **Older servers.** One from before this record answers `bad-message` and closes the socket. The controller then connects again and leaves `owner` out for as long as it lives. It drops the relay grants (0036) only when a `host` without `owner` is refused too, so a server from before 0036 costs one more round. `MINIMUM_CLI` stays.

### Replacements

| Record | It says                                                                                                                                 | Now                                                                    |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 0033   | Not covered: "the sender's idle links behind a silent socket, which still wait for the heartbeat"                                       | They move with `owner` (point 2)                                       |
| 0033   | "Until then, a page's new socket meets `already-hosted` on `host`"                                                                      | Only for a link that `owner` doesn't take (points 3 and 5)             |
| 0214   | "Whoever has only the link still gets `already-hosted` on `host`"                                                                       | The same. `owner` isn't in the link, and the server tells it to nobody |
| 0214   | "When only the sender's network changed, which is likely the most common case, nothing gets faster", and a link nobody opened waits too | Both are free as soon as the sender is back                            |

## Consequences

- **The gap that stays.** The server remembers nothing of a sender once its socket, and any hold, is gone. That is after about a minute of silence, at once when it saw the connection close and held nothing, and after a restart or a closed tab. From then until the sender hosts again, anyone with the link can host it, and the sender gets `already-hosted` for as long as they do. With the whole link of a send, key included, they can send its recipient a file of their own, and only a safety number compared with the sender shows it. Option C would close this for send links.
- The server can tell that two connections, and their addresses, are the same sender's, also after a send page cleared its list and made new links. Before, it could tell from the list of the same links. `/privacy`, `/how/traces` and `/how/cli` say so.
- Whoever has a sender's `owner` and a link ID can take that link's place, but reads nothing with it. Only the sender, our server and the load balancer that ends TLS in front of it have it, and the last two can already do that.
- The CLI's lines about its own lost connection (0214) are rarer and stay true. They are left for an attempt that only its token takes back, and for a server from before this record. As 0214 says, `fidant submit` still guesses from its clock: another sender that hosted the request while the CLI was away is taken for the CLI's own old connection for 65 s.
- While a release has the new pages out and the old server still runs, each sender's first `host` is refused once and it connects again. A sender that met such a server goes without `owner` until it is reloaded or started again.
- The log gets no new line. A takeover shows as `host`, with `host-gone` for a link that had a recipient.
