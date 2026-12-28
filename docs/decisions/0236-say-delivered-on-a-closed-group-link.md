# 0236: Tell a sender on a closed group link that its answer is there

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-1034
- Features: request, signaling, cli, recovery

This record amends 0001 (`0001-e2e-tests-and-leak-model.md`), in how the file checksum travels and not in what counts as a leak, 0227 (`0227-tell-late-senders-a-group-link-has-closed.md`), and 0235 (`0235-list-a-repeated-group-answer-once.md`): read the places of them that "Replacements" below lists with those replacements, from the merge of FID-1034's pull request. It merges as Proposed, with the code it describes, and a later pull request sets it to Accepted once the owner has agreed to it.

## Context

- A group link's page lists an answer once RECEIPT went out. When RECEIPT is lost on its way, the sender is paired again and sends it once more, and the page answers that with a new RECEIPT and lists it once (0235).
- That works only while the link collects. The lost receipt can be the one of the answer that filled the link, or the requester can press Stop collecting before the sender is back. The sender then gets the closed marker (0227), and reads that the link has closed and that its answer wasn't confirmed as received. `fidant submit` exits 20. But the page has the answer.
- With a link for one answer, or `fidant submit`, which comes back about 30 s later, this isn't far-fetched.
- The closed marker is one signal, sealed with a key that only the holder of the link's private key and that one sender can derive. It has the form of an ICE candidate, with an empty candidate and the username fragment `fidant-closed`. Its `sdpMid` and `sdpMLineIndex` are null. It is always 188 characters.
- A sender since 0227 takes a signal as the marker when the candidate is empty and the username fragment is `fidant-closed`. It doesn't look at `sdpMid`. A sender from before 0227 drops it whatever `sdpMid` says. No CLI release has 0227 yet; the pages do.
- The page keeps, for each sender's key, the checksum and the sender's name of the latest answer it listed from it (0235 point 6).

## Options considered

| Option                                                                                                | For                                                                                                                                                            | Against                                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Nothing: the sender hears "closed" and "wasn't confirmed"                                          | True, and no code.                                                                                                                                             | The sender sends again some other way, or asks, for an answer that is there.                                                                                                 |
| B. The closed page takes connections from senders it knows, and sends RECEIPT over one                | RECEIPT is what every sender understands.                                                                                                                      | A closed link gives out the requester's network addresses again, and the answer crosses once more. The page would send FORM to a sender on a link it has just called closed. |
| C. The closed marker says which answer the page has, and the sender compares it with its own (chosen) | Nothing is sent again. It rests on nothing the sender says. The form doesn't change for older senders, so neither the CLI's floor nor the frame version moves. | The marker is longer. Only a page that still answers can say it.                                                                                                             |
| D. The closed marker says yes or no                                                                   | Shorter.                                                                                                                                                       | The page can't know which answer the sender means: it may have changed it after the one that is listed. A "yes" would then be untrue.                                        |

How C names the answer:

| Option                                                                  | For                                                                                            | Against                                                                                     |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| C1. The checksum and the name as they are                               | Nothing to compute.                                                                            | The name's length shows in the length of the sealed signal, unless it is padded.            |
| C2. One SHA-256 over the checksum and the name, and always one (chosen) | 43 characters whatever the name is, and also when there is no answer. One comparison for both. | A sender can't tell a changed name from a changed answer. It has no use for the difference. |

## Decision

Options C and C2. It is small enough to be worth it: one field of a message we have, one value both sides compute, and one new end for a state the senders have.

1. **What the marker carries.** `sdpMid` of the closed marker holds the base64url SHA-256 of the latest answer that the page has listed from the key it answers: over the answer's checksum and the sender's name, as 0235 compares them (`answerMark` in `request.ts`). For a key without a listed answer it holds the same over an empty string, which no answer gives. The checksum is the one the page computed over what arrived.
2. **What our server learns.** Not whether an answer was there. The sealed marker has 243 characters in both cases. What the sender does next is the same too, as our server sees it: it hosts no links, and the page keeps its socket, or the CLI closes it. So a submit page that hears of its delivery this way keeps the socket that it closes after a normal delivery. Our relay carries nothing of it. The length tells our server that the page is from after this record, and still that the link has closed (0227 point 5). What someone does at the page afterwards, such as closing it or pressing Remove, can still differ.
3. **Whose answer.** Only that of the key the sender proved, since the marker is sealed with a secret made from that key. A stranger with the link gets the value for a key with no answer, sealed for itself. It learns what it could know: that it has sent nothing.
4. **What the sender compares.** The answer it last sent whole on this link, with END, and the name it sent with it. If the two are equal it is delivered: it shows and says what it does after RECEIPT, with exit 0 from `fidant submit`. If not, or if it has sent nothing whole, it says what 0227 point 7 says. That covers an answer or a name changed since: the page has the older one, not this one.
5. **After Remove.** Remove on the submit page forgets what was sent. The next answer is confirmed by the marker only once it has gone out whole itself, even when it is the same as the one before. The page doesn't claim more than it knows of the answer on screen.
6. **The route.** A sender that hears it this way doesn't say how the answer went, directly or through our relay. The connection that carried it is gone, and this pairing never had one.
7. **How long.** The page keeps nothing new, and nothing longer: what 0235 point 6 remembers stays with the card, also after the link has closed, until Remove, a new request or the tab closing.
8. **When nobody can say.** The tab is closed, the card isn't among the 2 newest closed ones that answer (0227 point 6), or its place on our server is taken. Then the sender waits, and what it reads stays true: its submit page says that the transfer was interrupted and may have arrived, and `fidant submit` says so when its `--wait` runs out, with exit 124.
9. **`fidant request --group` still doesn't answer.** When it ends, its private key is gone. It could answer while it finishes, but a sender that comes back in those seconds is luck, and staying longer would keep a script running for a sender that may never come (0227 point 9). A requester with such a script has the answer, and its sender hears that it may have arrived.

### Versions

- **An older sender with a new page** reads the closed marker as before: a page since 0227 says that the link has closed, and a released CLI, from before it, drops it.
- **A new sender with an older page** gets no value and says what 0227 point 7 says.
- `MINIMUM_CLI`, `apps/cli`'s version and `FRAME_VERSION` stay. `fidant submit` gets this at the CLI's next release.

### Replacements

| Record | Where it says                                                                                                                                           | Read                                                                                                                                                                               |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0001   | "The file checksum (END and RECEIPT frames) travels only over the encrypted data channel, never through signaling."                                     | The same for the checksum itself. A SHA-256 over it and the sender's name also goes through signaling, only inside the sealed closed marker (point 1), which exception (a) covers. |
| 0227   | Point 1: "the closed marker: the version marker's form, with the username fragment `fidant-closed`"                                                     | The same, with the value of point 1 above in `sdpMid`.                                                                                                                             |
| 0227   | Point 4: "It learns that the page is open."                                                                                                             | It learns that, and whether the page has the latest answer that it sent itself (point 3).                                                                                          |
| 0227   | Point 5: "the sealed marker always has 188 characters"                                                                                                  | 243, always.                                                                                                                                                                       |
| 0227   | Point 7: "the link fails with `LINK_CLOSED` and is let go, with no retry" and "After Submit it adds that this submission wasn't confirmed as received." | The same, unless the marker names what the sender last sent: then it is delivered, and the link is let go in the same way (point 4).                                               |
| 0235   | "A link that has closed": "But the page has the answer, and its sender isn't told."                                                                     | A page that still answers tells it (points 1 and 4).                                                                                                                               |

## Consequences

- The sender of the answer that filled a link hears "delivered" once it is back, a second or so after it is paired, as long as the requester's tab is open.
- "Delivered" still rests on the requester's side alone. A changed page could always send RECEIPT and drop the answer, and it can as easily name one here.
- The value is computed from the answer's checksum and the sender's name, so by 0001's derived-value rule it is as secret as they are. It passes our server only inside the sealed marker, encrypted under a key that no infrastructure holds, which is 0001's exception (a), and our server sees the same length whatever it says. So no exception is added or widened, and `docs/invariant-exceptions.md` stays as it is.
- The seal protects the value, not the hash. For a yes or no, or a pick, whoever could open the marker would find the answer in a few tries. Only the requester's page and that sender can open it, and both have the answer.
