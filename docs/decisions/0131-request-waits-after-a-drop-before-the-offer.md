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
| B. Wait again on a drop before the offer                    | The same rule as `host-gone`. Nothing had arrived, so there is nothing to continue or to tell. | A connection that keeps dropping repeats without a message.                                                                 |
| C. B, but not on a Safety-number link                       | The dialog doesn't come back by itself.                                                        | Two rules for the same page. The new connection's number is asked about anyway (0120 point 9).                              |
| D. Wait again on every lost connection, after the offer too | One rule.                                                                                      | After the offer the requester may be deciding on it, and once a file is arriving Try again continues the part that arrived. |

## Decision

Option B.

1. On a one-person request, when the data channel had opened and the connection is lost before the sender's offer arrived, the page starts a new attempt that waits (`join` with `wait`), without a click. It keeps the request's link, keys and pin, and shows that it waits.
2. Everything else ends as before: a connection that never opened, a drop once the offer arrived, an attempt that holds a part of a file, and any other failure. So does `fidant request`, which ends its run (0106).
3. There is no pause of its own. The server pairs a link at most 10 times in a 30 s window and then answers `busy`, after which the page asks again every 5 s (`BUSY_RETRY_MS`).
4. It holds on a Safety-number link too. The new connection has a new number, and the dialog asks about that one (0120 point 9). 0127 point 7 applies to these connections as to any other.

### Replacements

| Record | Where it says                                                                       | Read                                                                                                                                   |
| ------ | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 0084   | Point 7: "`host-gone` before the file starts arriving parks the page again at once" | The same, and on a one-person request so does a data channel that opened and dropped before the sender's offer arrived (0131 point 1). |

## Consequences

- A submitter whose connection drops while filling in the form is connected again by itself, with what they typed kept, and the requester does nothing.
- A sender whose connection drops every time before its offer leaves the page switching between connecting and waiting, with no failure shown.
- No signaling message, frame or server change. `MINIMUM_CLI` stays.
- `apps/e2e/tests/request.spec.ts` ("a request link's own page keeps what was typed when the connection drops before Submit") cuts the channel under a filled form and passes only if the reply arrives with no click on the requester's page.
