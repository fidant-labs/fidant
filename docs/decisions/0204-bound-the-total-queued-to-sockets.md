# 0204: Bound the total bytes queued to sockets

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-1003
- Features: signaling

This record amends 0006 (`0006-signaling-limits-and-turn-credentials.md`), 0016 (`0016-audit-limit-fixes.md`) and 0033 (`0033-signal-socket-takeover.md`), which stay Accepted. Read them with the rows under "Replacements".

## Context

The signaling server queues a message in memory until the socket it is for has taken it. 0006 and 0016 limit that queue for each socket: from 256 KiB a relayed message is dropped, and past 512 KiB the socket is ended. The task has 512 MB of memory for 1,000 sockets, so the queues also need a limit for all of them together.

What a page needs is far smaller. Over 147 end-to-end tests on 2026-12-26 (files, secrets, requests, group links, Slack posts, the relay and the CLI, one run), no socket had more than 1,700 bytes queued at once. The most sent to one socket within a second was 46 messages with 12,094 bytes of text.

A queued message takes more memory than its text:

- About 290 bytes of bookkeeping, measured with Node 26.13.1.
- Up to three copies of the text while it is being sent: the text, the copy handed to TLS and the encrypted one.
- TLS keeps buffers about as large as the most it had to send at once, until the socket closes.

## Options considered

| Option                                                                                             | For                                                                                                               | Against                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. A lower limit per socket, so that 1,000 times it fits in the memory                             | No counting                                                                                                       | It would be about 32 KiB, two of the largest messages. A sender whose recipients all open their links at once would lose messages: with 60 of them and a page that read nothing for 5 s, 64 KiB a socket dropped 653 of 1,020 relayed messages (one run), and today's 256 KiB dropped 0 and 73 (two runs). |
| B. A total, and at the total every relayed message is dropped                                      | Small                                                                                                             | Sockets that don't read would stop everyone's transfers from starting.                                                                                                                                                                                                                                     |
| C. A total, and at the total the sockets with the most queued are ended                            | The limits per socket stay.                                                                                       | One counter for each socket. It misses the TLS buffers that stay once a queue has drained.                                                                                                                                                                                                                 |
| D. As C, but each socket counts for the most it has had queued                                     | The total covers those buffers too.                                                                               | The socket that counts for the most isn't always one of those that take up the memory: one page with a long queue in the past can count for more than each of many others.                                                                                                                                 |
| E. As D, but the client address whose sockets count for the most together loses one first (chosen) | One page with a long queue in the past isn't ended before the sockets of an address that count for more together. | People behind one address count together.                                                                                                                                                                                                                                                                  |

## Decision

Option E, in `send` and `nextToEnd` in `apps/server/src/signaling.ts`.

- **The total is 32 MiB** (`queuedBytes`). It counts the messages the server sends, each as its text and 300 bytes. Each socket counts for the most it has had queued since it opened, until it closes.
- **What happens past it.** The server ends sockets one at a time until the sum fits. Only a socket that counts for more than its share can be ended: 32 MiB divided by the 1,000 sockets, 33 KB. When the total is passed, at least one socket does. Of those, the server ends one at the client address (0006) whose sockets count for the most together, and at that address the largest.
- **So a socket that never had more than 33 KB queued is not ended by it**, whoever shares its address. The busiest second in the tests above comes to 26 KB with the 300 bytes a message, if the socket had read nothing in all of it.
- **What is left.** A socket that counts for more than 33 KB can be ended although it reads, when no other address with such a socket counts for more. People behind one address count together, and the other side of a link can raise a socket's count with what it relays. A sender's page that connects while about 40 or more of its recipients wait counts for more than 33 KB too, although it reads.
- **What a page does when it is ended.** It sees a dropped connection and connects again, as after any other. A file that is already going between the two browsers goes on, but the server no longer holds its attempt, so the pages can't restart the connection if its route drops later. Before the recipient has accepted the file, their page loses the offer, joins again and gets a new offer once the sender's page is back, with a new safety number if the link uses one. A pairing that is still connecting starts again or ends, as after any dropped connection.
- **A takeover** (0033) stops counting the old socket before the new one gets its answer, so the total never ends the old socket in its place, and its other attempts are held.
- **A message may have at most 64 frames, and one unfinished frame may arrive in at most 64 pieces** (`messageParts`, for both). One more ends the socket. The largest message a client sends has about 16,500 bytes, so its frames or pieces would have to be smaller than about 260 bytes each to reach a limit.
- **One pong at a time** (`maxPendingAutoPongs`). The WebSocket library answers a ping itself, outside the total. A ping that comes while the pong to the one before still waits to go out ends the socket, as a lost connection, which a takeover recovers. No page and no CLI sends pings itself, but Firefox sends one when the computer's network changes (`WebSocketChannel.cpp` in its source, read 2026-12-26).
- **The arithmetic.** With 1,000 idle sockets the server took 180 MB on a Mac. Three times 32 MiB is 101 MB. A waiting pong keeps the received data its ping came in, at most 64 KB, so 66 MB for 1,000 sockets. That leaves about 165 MB of the task's 512 for the rest: messages being read, hosted links and TLS buffers for what arrives.
- Counting takes the same time for each message however many sockets are open. Finding the socket to end looks at each of them, and each look ends one.

Clients change nothing: no message, size or close code they use is different.

### Replacements

| Where it says                                                                                 | Read                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0006, Limits, the table                                                                       | Four more rows. Bytes of messages queued to all sockets together: 32 MiB, and past it sockets that count for more than 33 KB are ended until the sum fits. Frames in one message: 64, and pieces in which one unfinished frame arrives: 64, and one more ends the socket. Pongs waiting to go out to one socket: 1, and another ping ends the socket (0204). |
| 0016, Decision: "so an honest reader that is only slow keeps its socket"                      | so an honest reader that is only slow keeps its socket, unless all queues together pass their total while it counts for more than 33 KB (0204).                                                                                                                                                                                                              |
| 0033, The hold: "the heartbeat's `terminate()`, and the end of a socket that stopped reading" | the heartbeat's `terminate()`, the end of a socket that stopped reading, and the end of a socket because all queues together passed their total (0204).                                                                                                                                                                                                      |

## Consequences

- Whoever raises the limit of 1,000 sockets, or the task's memory, does this arithmetic again. At 3,000 sockets the same total gives each a share of only 11 KB.
- Ending a socket for the total logs nothing of its own, as ending one for its own queue doesn't.
- The memory was measured on a Mac, not in the task's Linux container.
- `docs/how-fidant-works/the-web-app-and-the-server.md` lists the limits, and "The hold" in `docs/how-fidant-works/connecting-the-two-browsers.md` lists the close.
