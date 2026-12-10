# 0141: The recipient's page joins again when its data channel stays connecting

- Status: Accepted
- Date: 2026-12-10
- Linear: FID-600
- Features: send, request, recovery

This record amends 0050 (its replacement for 0017's rule on the recipient's reconnects) and point 5 of 0131.

## Context

- In Chromium, the recipient's data channel can open and then read `connecting` for good. Messages still arrive, but `send()` throws. The recipient sees the offer and clicks Receive, nothing is sent, and after 5 s the page shows "The connection to the sender was lost".
- Seen in CI in run 47414977996, and in a loop of bare connections on a loaded machine, with no Fidant code: 28 of 117,664 channels in Chromium 159.0.8154.6.
- The cause, read from Chromium's source: for a channel the other side made, the browser sets the state to open by itself, and then posts the native channel's state if that differs. When the native channel opens between that read and the post, the stale `connecting` is applied last, and the native channel reports nothing more.
- FID-385 made both pages wait up to 5 s for the channel to open again. That covers a state that passes, not one that stays.
- The native channel posts its open before it delivers a message. So a message that arrives while the channel reads `connecting` means that the state stays. In two further runs of the loop, 35,610 channels, both that stayed `connecting` showed it at the first message, and no other channel did.

## Options considered

| Option                                                 | For                                                                        | Against                                                                                                   |
| ------------------------------------------------------ | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| A. Leave it: Try again                                 | Nothing to build.                                                          | The recipient waits 5 s after the click and then sees a failure that isn't the sender's or the network's. |
| B. Join again when a message arrives in that state     | Normally over before the offer shows. Uses the path 0050 built for `turn`. | One more case where the page connects by itself.                                                          |
| C. Make the channel on both sides (`negotiated: true`) | Should avoid the race, since no side gets its channel from the browser.    | Not tested. Pages and CLIs from before it would not connect.                                              |

## Decision

Option B.

1. When a message arrives while the recipient's channel reads `connecting`, the page ends the attempt and joins again as a new attempt, without a click. It keeps the part that arrived, as after `refused` with `turn` (0050).
2. Each such attempt counts as one of the page's 4 rejoins (`MAX_REJOINS`), not as one of the 4 restarts after `turn`, because an attempt after `turn` also starts with our relay. Past the 4, the attempt ends as a lost connection, with Try again.
3. On a link the sender made with the safety number on, the page never does this: a new connection is another guess at the number. The attempt ends as a lost connection at once, and Try again starts the next.
4. On a group's link the attempt ends the same way, because the page has already parked a join that takes the sender.
5. A one-person request joins again whenever the page sees this state, also after the offer or with a part of a file, and on a Safety-number link too. 0131 point 6 already allows a new connection there before the offer, and the page shows the new connection's number.
6. The 5 s wait stays, for a state that goes stale after the last message.

### Replacements

| Record | Where it says                                                                                                                                                                                                                                          | Read                                                                                                                                                                                 |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0050   | Its replacement for 0017, The recipient's reconnects: "One exception: on `refused` with `turn`, it joins again by itself, at most 4 times per click: before its channel has opened, and, on a link without the safety number, after it opened (0050)." | The same, and a second exception: on a link without the safety number that isn't a group's, when its open channel can send nothing, at most 4 times, counted with its other rejoins. |
| 0131   | Point 5: "Everything else ends as before: a connection that never opened, a drop once the offer arrived, an attempt that holds a part of a file, and any other failure."                                                                               | The same, except that a connection whose channel can send nothing starts a new attempt, within the 4 rejoins, also after the offer or with a part of a file.                         |

## Consequences

- The sender's card goes back to waiting for a moment and then connects again. The server logs `left`, then a second `joined`, its `relay` lines and a second `path` line.
- The server can't cause this: the page acts only on its own channel's state. The sender can't either, beyond closing the connection, which it could always do.
- A sender that hasn't noticed the old connection close refuses the new attempt with `busy`, and that view has no Try again. It didn't happen in 19 rejoins on one machine. If it shows up, wait and join again, as 0131 point 4 does.
- If Chromium fixes the race, the check never fires and can be removed.
