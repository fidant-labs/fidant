# 0125: A time limit on each pairing of a group link

- Status: Accepted
- Date: 2026-12-09
- Linear: FID-790
- Features: request, cli

This record amends 0036 (`0036-relay-off-by-default.md`), 0108 (`0108-group-requests.md`), 0111 (`0111-every-send-a-bundle.md`), 0114 (`0114-every-transfer-a-bundle.md`), 0116 (`0116-group-links-collect-files.md`), 0118 (`0118-concurrent-group-senders.md`) and 0124 (`0124-hold-a-delivered-group-pairing.md`): read the points of them that "Replacements" below lists with those replacements, from FID-790's merge. Every replacement is about group links only, so a one-person link keeps every rule it has. It changes nothing in what counts as a leak (see point 9).

## Context

- A group link's card pairs with up to 4 senders at once (`MAX_GROUP_PAIRINGS`), each on its own socket, and keeps one parked `join` beside them while it has room (0118 point 4). A pairing counts once its sender's public key has arrived. With 4 paired, the card parks nothing, and a fifth sender gets `already-hosted` and hosts again every 5 s (`REHOST_AFTER_MS`) until a pairing ends.
- A sender that pairs and never sends holds one of the 4 pairings, so 4 such senders hold them all (0118 point 8). On a form with a file field each pairing also reserves 32 MiB of the 512 MiB that the tab's group links share, so a stalled pairing on one link can keep another link from parking (0122 points 3 and 4). 0118 left a time limit on each pairing, on the requester's side, to FID-790.
- What limits a pairing today, on the requester's page (`apps/web/src/receive/ReceivePage.tsx`):
  - From `joined`, the data channel has 30 s to open (`CONNECT_TIMEOUT_MS`).
  - When the direct route stalls and a relay is up, the page stops that timeout and waits for the sender to allow our relay, with no deadline (0036).
  - Once the channel is open, nothing limits the time until the sender's offer (META), nor the transfer after it. A pairing then ends only with the transfer, a bad frame, a lost connection, or Stop or Remove on the card.
- How long an honest sender needs:
  - Before the offer, little. The submit page lets go of a group's link once FORM has arrived and hosts it again at Submit, so nobody fills in the form while paired (0108 point 5). It then offers as soon as FORM arrives, as `fidant submit` does. Only the relay question waits for a person.
  - After the offer, it depends on the connection. A submission holds up to 32 MiB of files (`MAX_GROUP_FILES_BYTES`), which take about 4.5 minutes at 1 Mbit/s and about 32 minutes at 140 kbit/s.
  - A connection that drops gets up to 30 s to come back (`RECOVERY_TIMEOUT_MS`, 0031), and no bytes arrive meanwhile.
- The card takes each offer by itself and writes it to memory, so once it has accepted, a transfer that stands still waits for the sender or the network, not for the requester.
- What a sender does when the requester's page closes the connection during a transfer: it goes back to waiting with "The connection ended while the file was on its way." (`INTERRUPTED`), and stays hosted. The card's next parked `join` can pair with it, and it then sends the same submission again from the start, without a click, since a group's submission is never resumed (0108 point 3).
- DECLINE is an empty frame, and today it only answers the offer (0111 point 6). A sender that gets one after ACCEPT treats it as a protocol error and ends the attempt as a lost connection (`packages/transfer/src/send-file.ts`). One sent before the offer waits in the sender's inbox and is read as the answer to the offer that follows.
- The server relays signaling and never sees the data channel's frames, so it can't tell a transfer that moves from one that stands still. A transfer under way goes on when its signaling socket closes.

## Options considered

There are two questions: what the limit measures, and how the sender learns that it was cut. A one-person link keeps every rule it has in every option, since nobody waits behind its sender.

### What the limit measures

#### A. No limit

A pairing lasts until its sender finishes or leaves, or the requester presses Stop or Remove.

| For               | Against                                                                                                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nothing to build. | Four stalled senders keep everyone else out for as long as their tabs are open. The requester can only stop or remove the whole link, which shuts the honest senders out too. |

#### B. A fixed total per pairing

Each pairing gets the same time, for example 10 minutes, from the sender's key to the end.

| For                                                               | Against                                                                                                                                                                                                                                            |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One timer, easy to explain. A pairing never lasts past the limit. | No number fits. 10 minutes cuts a sender of 32 MiB below about 450 kbit/s, however steadily it sends, and each retry is cut the same way. It also lets a sender that sends nothing hold a pairing for 10 minutes. A longer limit makes that worse. |

#### C. A total scaled to the offer's size

The time after the offer follows from META's size and a lowest accepted rate, for example 32 minutes for 32 MiB and the least for a text.

| For                                                                          | Against                                                                                                                                                                                            |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Small submissions get a short limit, and a large one gets the time it needs. | The size is the sender's own claim, so one that offers 32 MiB and sends nothing holds the pairing for the whole 32 minutes. Nothing before the offer has a size, so that part needs its own limit. |

#### D. A rolling limit

The sender gets a fixed time to make its offer. After that, each window of time must bring a fixed amount of verified bytes, or the end of the transfer, for example 1 MiB in 60 s.

| For                                                                                                                                                                                                                               | Against                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A stalled sender is cut within one window, whatever size it claimed, and one that keeps up the pace is never cut. It doesn't depend on the offer's size. The slowest accepted rate, about 140 kbit/s in the example, is explicit. | Two limits, one before the offer and one after. A sender that keeps just above the pace holds a pairing for about 32 minutes. The window must be longer than the 30 s a dropped connection gets to come back. |

#### E. A limit in the server

The server ends a group pairing after a fixed time.

| For                                                         | Against                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One place, and it holds whatever the requester's page does. | The server doesn't see the frames, so it could only use a fixed total, with B's problem. A transfer under way goes on without the server, so the page would have to end it anyway, and the page is the one that counts its pairings. The page can do it alone. |

### How the sender learns that it was cut

#### F. A plain close

The requester's page closes the connection, as when it ends an attempt for any other reason.

| For                                      | Against                                                                                                                                                                                                              |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nothing to build, and no sender changes. | The sender reads it as a lost connection. It says nothing about time, stays hosted, pairs with the card's next parked `join` and sends from the start again, so a stalled or too slow sender keeps taking a pairing. |

#### G. A new frame kind

The requester sends a new frame that says its time ran out, then closes.

| For                                                | Against                                                                                                                                                          |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The frame says exactly why, also before the offer. | A new kind in the frame format, for one use. A released sender refuses a kind it doesn't know and ends as after a plain close, so it gains nothing there over H. |

#### H. DECLINE after ACCEPT

The requester sends the DECLINE it already has, now also during a transfer. A sender that gets one after ACCEPT knows that the requester's page stopped the submission.

| For                                                                                                                                                                                 | Against                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No new frame. The sender can say that it took too long and let go of the link, so the next sender gets in. A released sender ends as after a plain close, so nothing breaks for it. | DECLINE carries no reason, so the sender's text can only say what most likely happened. It works only after ACCEPT: one sent before the offer reads as the answer to it, so a sender cut before its offer still sees a plain close. Released senders stay hosted and try again. |

## Decision

Options D and H. On a group link, a sender has 120 s to make its offer, and then must bring 1 MiB, or the end, in each 60 s. A sender that doesn't is cut: the requester's page ends the pairing and parks again. A sender cut during its transfer gets DECLINE, says that it took too long and lets go of the link.

1. **Before the offer: 120 s.** From the moment a sender's key arrives, its offer (META) has 120 s (`GROUP_OFFER_MS`) to come. Otherwise the requester's page ends the pairing. The limit also covers the wait for the sender to allow our relay, which has no deadline on other links. When the sender allows the relay, the page joins again, and the key on that new pairing starts a new 120 s, so a sender that answered late still gets the full time. After the sender's `refuse` with `turn`, or another restart of a page that has already paired, the page's new attempt waits for its sender for at most 120 s too, because it still counts as one of the card's pairings while it waits. The 30 s for the data channel to open stays as it is.
2. **After ACCEPT: 1 MiB in each 60 s.** Each 60 s (`GROUP_STALL_MS`) must bring 1 MiB (`GROUP_STALL_BYTES`) of verified CHUNK bytes, padding included, or END. The 60 s start at ACCEPT's first CREDIT and start again each time another 1 MiB has arrived, so they are no fixed windows. A submission with less than 1 MiB left has 60 s to finish. 60 s is longer than the 30 s a dropped connection gets to come back (`RECOVERY_TIMEOUT_MS`), so one recovery alone doesn't use up the time.
3. **The offer's size changes nothing.** The size is the sender's own claim. A sender that keeps up the pace is never cut, whatever it sends.
4. **What the requester's page does.** It ends the attempt as any pairing of a group ends (0118 point 4): it discards what arrived, frees the pairing and what it reserved of the tab's 512 MiB (0122 point 3), and parks a new join when the card has room. After ACCEPT it first sends DECLINE, and keeps the connection up for 5 s (`LINGER_MS`) so that the frame arrives, as after any DECLINE. It also keeps the pairing's socket until `host-gone`, or for those 5 s, as 0124 does after a delivery, so the server doesn't pair the card's parked join with a sender that is letting go. Cut before the offer, it closes the socket at once. The card says nothing new, as for every other pairing that ends without a submission.
5. **A sender that gets DECLINE after ACCEPT.** On a request link it fails as "took too long", sends `host` without the link, and refuses a join that still comes with `used`.
   - The submit page says: "The requester's page stopped waiting for this, most likely because it took too long, so nothing was delivered. Press Remove, then try again." Remove and then Submit hosts the link again with the same key pair and sends from the start. The page doesn't try again by itself.
   - `fidant submit` says: "The requester's page stopped the submission before it had arrived, most likely because it took too long. Run fidant submit again to retry." It exits 21.
   - On a recipient link, where no page sends it, the frame still ends the attempt as a lost connection.
6. **A sender cut before its offer is told nothing.** It sees the connection close, goes back to waiting and can pair again. A DECLINE sent then would be read as the answer to its offer.
7. **One-person links.** A one-person request, a recipient link and `fidant request` have neither limit, and the wait for our relay keeps having no deadline there.
8. **The CLI.** `apps/cli` goes to 0.16.0 for `fidant submit`'s new message. `MINIMUM_CLI` stays 0.14.0 and `FRAME_VERSION` stays 6, since no frame changes its form and a released sender that gets the late DECLINE ends the attempt as a lost connection. FID-771's group mode for `fidant request` follows this record, with both limits.
9. **The leak model.** No exception is added or widened. DECLINE is empty, and travels on the data channel encrypted under the file key, as today. No signaling message, `ErrorCode` or log field is added. The server sees the page's socket close and the sender's `host` without the link, as it does when a pairing ends today. From the times it could guess that a sender was cut, and timestamps are on 0001's "Not secret" list.

### Replacements

From FID-790's merge, read these points with these replacements.

| Record | Where it says                                                                                                                                                                                                                  | Read                                                                                                                                                                                                               |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0036   | "The stall": "There is no "Try again" and no deadline on that view."                                                                                                                                                           | The same, except on a group link's card, which ends the pairing 120 s after the sender's key arrived when no offer has come (0125 point 1).                                                                        |
| 0036   | "Consequences": "The recipient waits, with no deadline, until the sender answers, leaves or removes them."                                                                                                                     | The same, except on a group link's card, as above (0125 point 1).                                                                                                                                                  |
| 0108   | Point 5: "Once its submission is delivered, it lets go of the link again."                                                                                                                                                     | The same. It also lets go when the requester's page stopped its submission, until its user presses Remove and then Submit (0125 point 5).                                                                          |
| 0111   | Point 6: Stop is not a decline, "because DECLINE answers only the offer"                                                                                                                                                       | Stop after Receive still ends the attempt as a dropped connection does. DECLINE answers the offer, and on a group link it also stops a submission that stalls (0125 points 2 and 4).                               |
| 0114   | "Context": "DECLINE answers only the offer (0111 point 6), so once a receiver has accepted it can't decline"; and the same reason under "Exit 20, declined"                                                                    | The same, except that a group link's card sends DECLINE after ACCEPT to a submission that stalls (0125 point 4). The sender reads that as "took too long", not as a decline, and `fidant submit` exits 21.         |
| 0116   | Point 6, as 0118 replaces it: "one that pairs and stalls holds that pairing (0118 point 8)"                                                                                                                                    | It holds that pairing until a limit cuts it (0125 points 1 and 2).                                                                                                                                                 |
| 0118   | Point 6: "Senders don't change."                                                                                                                                                                                               | Senders pair, host and read `already-hosted` as point 6 says. One that gets DECLINE after ACCEPT fails as "took too long" and lets go of the link (0125 point 5).                                                  |
| 0118   | Point 8: "A sender that pairs and never sends holds one of the card's 4 pairings", and "so 4 such senders still hold every pairing"                                                                                            | It holds one until a limit cuts it. One cut during its transfer lets go of the link. One cut before its offer, or a released sender, stays hosted and can pair again (0125 points 1, 2 and 6, and "Consequences"). |
| 0118   | "Replacements": its row for 0108 "Consequences", "A host that pairs and never sends holds one of the card's 4 pairings, and pairs again with the next parked join while it stays hosted with no guest (0118 point 8, FID-790)" | It holds one for at most 120 s from each key, and can then pair again (0125 point 1).                                                                                                                              |
| 0118   | "Replacements": its row for 0116 "Consequences", "A time limit on each pairing is FID-790 (0118 point 8)"                                                                                                                      | The limits are 0125 points 1 and 2.                                                                                                                                                                                |
| 0124   | Point 1: "Only a group pairing whose submission was delivered", and "Every other ending closes the socket at once, as today"                                                                                                   | The same, except that a pairing cut after ACCEPT also keeps its socket, as a delivered one does (0125 point 4).                                                                                                    |

## Consequences

- A sender that stalls frees its pairing within 120 s before its offer, and within 60 s of its last full 1 MiB after it. The next sender then gets in, without the requester doing anything.
- The slowest rate a group link takes is about 140 kbit/s, and 32 MiB at that rate takes about 32 minutes. A sender on a slower connection can't send 1 MiB or more to a group link, however often it tries. The requester can give it a one-person link, which has no limit. A drop of 30 s leaves the sender 30 s for the rest of its 1 MiB, so a slow sender can be cut after one.
- Submit pages loaded before the release, and a released `fidant submit`, read the late DECLINE as a lost connection. They stay hosted, pair again and send from the start, as after any lost connection today.
- The limits stop a stalled sender, not a hostile one, which can always pair again. The card doesn't refuse a cut sender's key. A pairing it refused before counting it would leave the card with nothing parked for 5 s (`BUSY_RETRY_MS`), which is worse for the others than one held pairing. Such a sender can also have the page join again with `refuse` `turn`, at most 4 times in a pairing (`MAX_TURN_RESTARTS`), and each time the limits start over.
- A sender whose user doesn't answer the relay question is cut after 120 s, but stays hosted, so it can pair and ask again. Up to 3 such senders hold nobody up, and 4 at once can keep a fifth out. This record doesn't end the sender's hosting when the requester leaves during the question: on a one-person link, the requester's Try again works because the sender stays hosted, and before FORM the submit page can't tell that a link is a group's. FID-817 covers it.
- A sender whose direct route fails with no relay up repeats its setup timeout, as today.
- A sender cut during its transfer that takes more than 5 s to let go of the link can still be paired with the card's parked join. It refuses that join with `used`, and the card parks again 5 s later.
- FID-790's pull request updates `docs/how-fidant-works.md`, the `technical` text and `/how/cli`, and the traces explorer's text where this makes it untrue.
