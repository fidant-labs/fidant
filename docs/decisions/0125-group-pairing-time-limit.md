# 0125: A time limit on each pairing of a group link

- Status: Proposed
- Date: 2026-12-09
- Linear: FID-790
- Features: request, cli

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
