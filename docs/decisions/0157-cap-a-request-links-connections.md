# 0157: A request link's two sides each make at most 5 connections unchecked

- Status: Accepted
- Date: 2026-12-17
- Linear: FID-818
- Features: request, cli, recovery

## Context

- Each connection gives someone in the middle one blind guess, one in a million, at two safety numbers that match (0017). The other end learns the requester's number from the answer and the submitter's from the offer, before anyone sees a number.
- 0120 says that on a request link "every new guess costs a click and a comparison". The code didn't hold to that. A request's page, and `fidant request`, waited again by themselves after `host-gone` whatever the attempt had answered (0084 point 7, 0131, 0133), and the limit of 5 failed checks on the sender's side (0017) covers only links with CHECK frames, which a request link doesn't send.
- The server pairs a link at most 10 times in 30 s, so with an honest server someone who joins and leaves could make about 28,800 connections a day on each side, a chance of about 3 % a day. A hostile server had no limit but speed. These are estimates from the code: nobody has run the attack.
- 0127 point 7 decided the rule. This record builds it, apart from the part that needs the submitter's own "It matches", which FID-819 builds.

## Options considered

| Option                                                          | For                                                                                                      | Against                                                                                                                       |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Count connections in the shared controllers                     | The pages and the CLI follow one rule, and a connection counts exactly when its number could be learned. | A submission over a bad network can use up the 5.                                                                             |
| Lower the server's limit of 10 pairings per link and 30 s       | One number to change.                                                                                    | Only an honest server keeps it.                                                                                               |
| No new connection by itself after the answer, as on a send link | The fewest guesses.                                                                                      | Every drop while the sender fills in the form, and every failed CI job, would cost the requester a click, which 0131 removed. |

## Decision

Count in the shared controllers, at 5 connections per side.

1. **The requester's side** (`MAX_ANSWERS` in `packages/transfer/src/receiver-controller.ts`). A one-to-one request counts each connection whose answer went out, whatever ended it, reconnects after `refused` with `turn` included. When the fifth ends, no new one starts by itself: the page shows the lost connection with "Try again", and `fidant request` ends with exit 1. "Try again" and "Wait for a new sender" start the count over.
2. **When the requester's side stops counting.** When the requester says that the number matches, or when the page or the CLI takes an answer. Saying that it differs doesn't stop it, though it pins the key. After "Wait for a new sender" it counts again.
3. **The submitter's side** (`CHECK_ATTEMPTS` in `packages/transfer/src/sender-state.ts`, the count in `packages/transfer/src/sender-controller.ts`). It counts each connection whose offer went out, on every request link, a group's included (its FORM pairing counts), whatever the form says. Nothing stops this count before FID-819. When the fifth ends without a delivery, the link is locked: the submit page stops hosting it. It says how the connection ended, if it knows (a decline, a damaged file, a secret that couldn't be sent, a requester's page that stopped waiting), and then that it ended 5 times and to reload. After a lost connection it says only the second, and an outdated page shows its own text. Removing the submission keeps the count: Submit is off and the page says to reload, which makes a new key pair. `fidant submit` ends with that connection's own outcome and exit code if it has one (20 for a decline), and otherwise with exit 21 and "The connection to the requester's side ended 5 times, so this run makes no more. Run fidant submit again to retry." Both counts stay in the page's or the CLI's memory and are never sent.
4. **What doesn't count.** A connection that ended before the answer, or on the submitter's side before the offer. A dropped route that comes back on the same connection, which keeps its certificates and its number. On the requester's side, a group's link, which has no number (0120). The submitter's side counts there too, because only the other end says that a link is a group's.

Someone between the two, with a connection to each, gets at most 9 comparisons before someone clicks, under 1 in 100,000 (0127 point 7). The 9 counts the two numbers shown now: `fidant submit` prints each connection's number on stderr and leaves the old ones there, so only the last one printed counts.

### Replacements

| Record | Where it says                                                                          | Read                                                                                                                                                                                                        |
| ------ | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0084   | Point 7: "None of these counts toward the page's rejoins."                             | On a one-to-one request, each of them whose answer went out counts toward the 5 of point 1.                                                                                                                 |
| 0120   | Consequences, "How many guesses": "So every new guess costs a click and a comparison." | The requester's side makes at most 5 connections before a click, until the requester says that the number matches or an answer is taken. The submitter's side makes at most 5 before a reload or a new run. |
| 0131   | Point 2: "Each such end counts as one of the page's 4 rejoins (`MAX_REJOINS`)."        | Within the 5 of point 1 too, which a channel that stays open for 10 s doesn't start over.                                                                                                                   |
| 0141   | Point 2: "Each such attempt counts as one of the page's 4 rejoins (`MAX_REJOINS`)"     | Within the 5 of point 1 too, on a one-to-one request.                                                                                                                                                       |
| 0133   | Point 8: "at most 4 such losses in a row wait again"                                   | Within the 5 of point 1 too.                                                                                                                                                                                |
| 0133   | Point 3: "the number of drops has no limit"                                            | `fidant request` sets no limit on drops after the accept, but the submitter's side ends at its fifth connection (point 3 above), and each reconnect after a drop is a new offer that it counts.             |

## Consequences

- A submission whose connection is lost and made again 5 times ends, even when nobody is in the middle, and the submitter starts it over. A route that comes back within 30 s is the same connection and doesn't count, except with the CLI, which can't recover a route.
- A CI job that fails 5 times after it connected, before it sends, leaves the request's page on "Try again".
- No signaling message, link or frame format changes, so `MINIMUM_CLI` stays. An installed CLI gets the limit with its next release.
- Tests in `receiver-controller.test.ts` and `sender-controller.test.ts` play someone who leaves after each answer, and after each offer.
