# 0124: Hold a delivered group pairing until its sender lets go

- Status: Accepted
- Date: 2026-12-09
- Linear: FID-803
- Features: request, signaling

This record amends 0108 (`0108-group-requests.md`), 0112 (`0112-several-request-links.md`), 0118 (`0118-concurrent-group-senders.md`) and 0122 (`0122-tab-memory-budget-for-group-links.md`): read the points of them that "Replacements" below lists with those replacements, from FID-803's merge. Every replacement is about a group link's pairing whose submission was delivered, so one-person requests and send links keep every rule they have. It changes nothing in what counts as a leak (see point 7).

## Context

- Several senders host one group link at once. The requester's card keeps one parked `join` with `group` beside up to 4 pairings, each on its own socket (0118 points 2 to 4).
- Both senders already let go of the link at the receipt. The submit page closes its controller once a group's submission gets a matching RECEIPT (0108 point 5, `apps/web/src/send/SendPage.tsx`), and `fidant submit` ends its run, which closes its socket (`apps/cli/src/send.ts`).
- The card lets go earlier: it closes the pairing's socket as soon as it has sent RECEIPT (`finish` and `release` in `apps/web/src/receive/ReceivePage.tsx`). So the server usually sees the guest leave before the sender does.
- The server then gives the parked join to the sender that just delivered: `disconnect` in `apps/server/src/signaling.ts` runs `leave` and then `pairParked`. That sender is closing and sends no key, so the card's new attempt ends unpaired, and parks again only after 5 s (`BUSY_RETRY_MS`, 0118 point 4).
- Until then no group join is parked. A new sender that comes while another still hosts the link gets `already-hosted` and hosts again 5 s later (`REHOST_AFTER_MS`). One that comes when nobody hosts it hosts at once, but waits for the card to park.
- With 4 senders paired, nothing is parked when one delivers. The card parks once that pairing has ended, and `join()` picks the same freed host, with the same result.

## Options considered

For each option: who waits for whom, and what it costs.

### A. Senders stop hosting at delivery

The issue's first option: a sender lets go of the link once its submission is delivered.

| For                                          | Against                                                                                                                                                                               |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No server change, and no change to the card. | Both senders do it already, and lose the race above. They can't let go sooner: before RECEIPT they don't know that the submission was delivered, and would let go of one that wasn't. |

### B. The server doesn't pair a group join with a host whose guest just left

The issue's second option: a freed host gets no parked join for a moment.

| For                                                               | Against                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One place to change, and neither the card nor the senders change. | The server can't tell a delivery from any other leave. So it needs a timed grace per host, which `pairParked`, `extraKey` and `join` must all respect. The grace also delays a sender whose recipient dropped or declined, and which wants the next join. |

### C. The card keeps the delivered pairing's socket until the sender lets go

After RECEIPT, the card keeps that pairing's socket open until the server says that the sender is gone. The card counts the pairing as ended at once.

| For                                                                                                                                                                                                      | Against                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| While the socket is bound, the server counts that sender as having a guest. So the parked join stays parked, and another sender hosts beside it and pairs at once. No server, protocol or sender change. | One more socket for each delivered sender, for a short time. |

### D. As C, but the card also counts the pairing until then

The pairing keeps its place among the card's 4 until its sender has let go.

| For                                             | Against                                                                                                                                                                                                                                                                            |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A card never has more than 4 pairings' sockets. | With 4 paired, the card parks nothing in that window, so a fifth sender still waits. The pairing's view stays on "Receiving" after the submission arrived. The submission counts twice toward the link's 100, and its files count beside the pairing's reservation (0122 point 3). |

## Decision

Option C. The card keeps a delivered pairing's socket until its sender lets go of the link. This is neither option as the issue worded it: the sender and the server stay as they are, and the card waits instead.

1. **When it holds.** Only a group pairing whose submission was delivered, that is, RECEIPT went out and the card took the submission. Every other ending closes the socket at once, as today: one-person requests, send links, and group pairings that end undelivered, a checksum mismatch included.
2. **Until when.** The card closes the held socket at `host-gone`, or after 5 s (`LINGER_MS`). If the socket drops first, the hold is over: the card doesn't reconnect and sends no `resume`. If `host-gone` came before the pairing ended, nothing is held.
3. **What the card counts.** The card drops the pairing and lists the submission at once, as today. So the 4 pairings, the 100 submissions, the tab's 512 MiB (0122) and the parked join follow the rules they have, and a held socket counts toward none of them.
4. **Stop and unmount.** Both leave a held socket to end by itself, as point 2 says. It is bound to a finished attempt and takes no sender.
5. **Nothing else changes.** No server, protocol, sender or CLI change, and `MINIMUM_CLI` stays. The submissions of a released `fidant submit` gain too, since the card does the waiting.
6. **The CLI's group mode.** FID-771's group mode for `fidant request` does the same. After RECEIPT it keeps that pairing's socket until `host-gone` or for 5 s, and parks the next join without waiting for it. Before it exits it closes any held socket with 1000.
7. **The leak model.** No exception is added or widened. The server sees the same kinds of events and logs the same lines, with `host-gone` where it mostly logged `left`. File content, file names, file metadata and keys stay off the server and every other infrastructure, and keys stay where they were.

### Replacements

From FID-803's merge, read these points with these replacements.

| Record | Where it says                                                                                                                              | Read                                                                                                                                                                              |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0108   | Point 3: the page stops collecting at Stop or at 100 submissions, and "It then closes its socket and never joins again"                    | The same, except that a delivered pairing's socket closes by itself at `host-gone`, or after 5 s (0124 points 2 and 4).                                                           |
| 0112   | Point 3: "Removing a card closes its socket, so its server wait ends and its link stops working"                                           | The same, except that a delivered pairing's socket closes by itself, as in the row above.                                                                                         |
| 0118   | Point 4: "when the pairing ends its attempt closes its socket and never parks again, with no 5 s pause"                                    | The same, except that after a delivered submission the attempt keeps its socket until `host-gone`, or for 5 s. The card counts the pairing as ended at once (0124 points 1 to 3). |
| 0118   | Point 4: "So a card holds one parked place and at most 4 sockets, and 8 waiting group links use at most 32, `socketsPerAddress`"           | The same, plus one socket for each delivered sender that hasn't let go yet, for at most 5 s each (0124 point 2).                                                                  |
| 0118   | Point 7: "FID-771's group mode for `fidant request` follows this record: one parked join with `group`, up to 4 pairings and the same caps" | The same, as 0122 amends it, and it also holds a delivered pairing's socket (0124 point 6).                                                                                       |
| 0118   | "Replacements": its row for 0112 point 2, "at most 4 sockets in all"                                                                       | At most 4 sockets, plus one for each delivered sender that hasn't let go yet, for at most 5 s each (0124 point 2).                                                                |
| 0118   | "Consequences": "A page with 8 group links, each with 4 pairings, uses all 32 sockets its network address may open"                        | The same. For up to 5 s, a page with fewer pairings can use them all too, while delivered senders let go (0124 point 2).                                                          |
| 0122   | Point 5: each group link "lets its pairings in flight finish, closes its socket"                                                           | The same, except that a delivered pairing's socket closes by itself at `host-gone`, or after 5 s (0124 point 2).                                                                  |

## Consequences

- A sender that arrives as another delivers pairs at once, instead of up to 5 s or more later.
- A card has more sockets open for a short time. Past 32 from one network address the server refuses the upgrade with 429, and the client tries again with a growing wait.
- A sender that never got the RECEIPT, because its connection dropped just then, stays hosted. If the submit page notices during the hold, it gets the parked join at once. If `fidant submit` does, it refuses with `turn`, so the server gives it the parked join only after 30 s (`TAKEOVER_MS`, 0118 point 2), and new senders get `already-hosted` until then (FID-821). One that notices later pairs through the card's retries every 5 s, as before.
- Still open: a sender that hosts between a new sender's `joined` and its key gets `already-hosted`, since the card parks its next join only at the key (0118 point 4).
- Still open: a sender whose submission wasn't delivered and that stays hosted still takes the next parked join.
