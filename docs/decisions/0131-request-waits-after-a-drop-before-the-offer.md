# 0131: A request waits again when its sender's channel drops before the offer

- Status: Accepted
- Date: 2026-12-10
- Linear: FID-762
- Features: request

## Context

- A one-person request page waits again by itself when the server says the sender left (`host-gone`) before the file arrives (0084 point 7). When only the data channel drops and the sender's page stays, the sender refuses the attempt with `drop`, and the requester's page shows "The connection to the sender was lost" with Try again.
- Since 0107 point 9, the submit page connects when it opens and stays connected while its user fills in the form. That can take many minutes, so a drop before the offer is now likely. The sender's page waits to be joined again, and nothing happens until the requester sees the message and clicks.

## Options considered

| Option                                                      | For                                                                                            | Against                                                                                                                     |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| A. Leave it: Try again                                      | Nothing to build.                                                                              | The requester must watch the page while someone else fills in a form.                                                       |
| B. Wait again on a drop before the offer                    | The same rule as `host-gone`. Nothing had arrived, so there is nothing to continue or to tell. | A connection that keeps dropping needs a limit, or it repeats without a message.                                            |
| C. B, but not on a Safety-number link                       | The dialog doesn't come back by itself.                                                        | Two rules for the same page. The dialog already handles a new connection (0120 point 9).                                    |
| D. Wait again on every lost connection, after the offer too | One rule.                                                                                      | After the offer the requester may be deciding on it, and once a file is arriving Try again continues the part that arrived. |

## Decision

Option B.

1. On a one-person request, when the data channel had opened and the connection ended before the sender's offer arrived, the page starts a new attempt that waits (`join` with `wait`), without a click. It keeps the request's link, keys and pin, and shows that it waits. The sender refusing the attempt with `drop` before its offer counts as such an end, whatever its reason.
2. Each such end counts as one of the page's 4 rejoins (`MAX_REJOINS`). Once a channel has stayed open for 10 s (`STEADY_MS`), the count goes back to zero, however that connection then ends. Past the 4, the page shows "The connection to the sender was lost" with Try again, so a sender that fails the same way each time, such as a submit page that needs a reload, isn't retried for ever and its own message stays up.
3. The limit of 4 new attempts after `refused` with `turn` per click (0036, 0050) stays. Once it is used up, a connection that ends before the offer shows the same failure.
4. A sender that hasn't noticed the drop yet refuses the new attempt with `busy`. The page then waits again after 5 s (`BUSY_RETRY_MS`), as it does when the server says `busy`, unless it keeps a part of a file.
5. Everything else ends as before: a connection that never opened, a drop once the offer arrived, an attempt that holds a part of a file, and any other failure. So does `fidant request`, which ends its run (0106).
6. It holds on a Safety-number link too. The new connection has a new number, and the dialog asks about it unless the requester already answered for that sender's key (0120 point 9). 0127 point 7 applies to these connections as to any other.

### Replacements

| Record | Where it says                                                                       | Read                                                                                                                                                          |
| ------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0084   | Point 7: "`host-gone` before the file starts arriving parks the page again at once" | The same, and on a one-person request so does a connection that opened and ended before the sender's offer arrived, within the limits of 0131 points 2 and 3. |

## Consequences

- A submitter whose connection drops while filling in the form is connected again by itself, with what they typed kept, and the requester does nothing.
- A sender whose connection drops soon after it opens, five times in a row, gets the requester the failure and Try again, as before. One that drops now and then, after more than 10 s, is joined again each time, except from `fidant submit`, whose drops count toward the 4 of point 3.
- No signaling message, frame or server change. `MINIMUM_CLI` stays.
- `apps/e2e/tests/request.spec.ts` ("a request link's own page keeps what was typed when the connection drops before Submit") cuts the channel under a filled form and passes only if the reply arrives with no click on the requester's page. Two more tests there cover a connection that keeps dropping and a drop after the offer.
