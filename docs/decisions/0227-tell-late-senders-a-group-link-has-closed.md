# 0227: The requester's open page tells late senders that a group link has closed

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-846
- Features: request, signaling, cli

This record amends 0057 (`0057-command-exit-codes.md`), 0108 (`0108-group-requests.md`), 0112 (`0112-several-request-links.md`), 0116 (`0116-group-links-collect-files.md`), 0118 (`0118-concurrent-group-senders.md`), 0122 (`0122-tab-memory-budget-for-group-links.md`) and 0218 (`0218-line-up-a-group-links-senders.md`), which keep their status. Read them with the rows under "Replacements". It merges as Proposed, with the code it describes, and a later pull request sets it to Accepted once the owner has agreed to it.

## Context

- A group link stops collecting at Stop collecting, at its number of submissions (0138) or when the tab's group links are full (0122). Its card then closed its sockets.
- From then on the link looked like one whose requester's page isn't open. Someone who opened it, or who had the form and pressed Submit, saw "Waiting for the requester's page…", for good. `fidant submit` waited out its `--wait` and said that nobody took the file in time.
- Our server could not tell the two apart either: in both, nobody was joined on the link.
- Anyone with the link can host it and join it, so the server can't tell the requester from a stranger. The requester's page holds one thing nobody else has: the private key of the link's key pair (0063). A sender knows the public key from the link.
- Every sender sends its own public key in its first `relay`. Both ends then derive a secret and seal their signals with it (0063, 0071). A sender drops a signal it doesn't know, when it has the form of an ICE candidate with another username fragment. That is how the version marker reached older pages.

## Options considered

| Option                                                                                                | For                                                                                                                   | Against                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. The requester's page keeps a `join` waiting and answers each late sender, sealed for that sender   | Only the holder of the private key can say it. Nothing is kept beyond open sockets. An older sender drops the answer. | It works only while the page is open. The server learns that the link has closed.                                                                                                                                                                         |
| B. The requester's page signs "closed" once, and the server keeps it and shows it to each late sender | It works after the tab is gone.                                                                                       | The server must keep something for a link nobody is connected to, and for how long has no good answer: a restart forgets it, and a store is new infrastructure. The link's key pair is for key agreement, so signing needs a second key pair in the link. |
| C. The requester's page tells the server, and the server tells the sender with a new `refused` reason | Little code.                                                                                                          | Anyone with the link could close it for everyone, or the server could, and the sender could not tell. An older page or CLI doesn't know the reason.                                                                                                       |
| D. Only better words: the sender's page says that the requester's page may be closed, busy or gone    | Nothing changes on the wire.                                                                                          | A sender still waits for good on a link that its requester knows has closed.                                                                                                                                                                              |

For what the server is told in A:

| Option                                                  | For                                                                        | Against                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1. The `join` says `closed`                            | The server pairs each sender with it only until it has been answered once. | One more field, and the server is told what it could otherwise guess from many short pairings.                                                                                                                                                                                                                   |
| A2. The same `join` as before, and the page keeps count | The server is told nothing.                                                | A sender from before this record stays on the link after the answer it doesn't know, so it is paired again every few seconds, forever. Each pairing starts a released `fidant submit`'s `--wait` over, so its run would never end. The page sees whose key it is only after the pairing, so it can't prevent it. |

## Decision

Options A and A1, with D's words for when nobody can answer.

1. **Who says it.** A group link's card that stopped collecting, for any of the three reasons, keeps one `join` waiting on the link, with `wait`, `group` and the new `closed`. When a sender hosts the link, the two are paired, the sender sends its public key, and the card answers with one sealed signal, the closed marker: the version marker's form, with the username fragment `fidant-closed`. It then waits for the sender to let go of the link, 5 s at most from the pairing, and waits again on a new attempt. A card that is only out of room for now (0122 point 4), or that ended with a problem, is not closed and says nothing.
2. **Who can fake it.** Only the requester's private key, or the sender's own, makes the secret the marker is sealed with. A stranger with the link, our server, or both together can't make one. Our server can hold it back, as it can any message, and then the sender waits as before. A marker is good for one sender and one attempt. Playing it again would tell nothing untrue, because a closed link doesn't open again.
3. **What a stranger can do.** Someone who joins the link with `closed`, and relays anything, uses up that sender's one answer, so the sender waits instead of being told. The stranger could already hold a sender by joining (0118 point 8). It can't make a sender believe that the link has closed.
4. **What the late sender learns.** No peer connection is made and FORM isn't sent, so it learns neither the requester's network addresses nor the form or the name. It learns that the page is open.
5. **What the server learns and keeps.** It learns that the link has closed, and that the requester's page is still open and for how long. In memory it keeps, for each socket that hosts a link, whether a `closed` `join` has relayed to it, until the socket lets go of the link. It pairs no such `join` with that sender again, and leaves the line (0218) to the others. When the page goes, so does everything the server knows. It logs none of it: no log event or field is added. No exception to the leak model is added or widened.
6. **The places on the server.** An address has 8 waiting joins (`parkedPerAddress`), which the page's 8 open links may use. So only the newest closed cards answer, and only as many as leave the tab's open links their places. The card says that it tells late senders only while it may.
7. **The sender.** On a request link whose channel isn't open yet, the shared core takes the marker: the link fails with `LINK_CLOSED` and is let go, with no retry. The submit page says "This link has closed. The person who asked takes no more submissions on it." After Submit it adds that this submission wasn't confirmed as received. It doesn't say that it wasn't sent, because an earlier attempt whose receipt was lost may have arrived. `fidant submit` says the same and exits 20, the code for a decline: the requester's choice, which a retry won't change.
8. **When nobody can say.** The tab is closed, the card is removed, the browser is offline, or the page has no place left to answer from. The submit page then says, under its waiting line, that the requester's page has to be open, and that it can't tell if that page is closed, busy or gone for good. It never says "closed" without the marker.
9. **`fidant request --group`.** When it ends, its process and its private key are gone, so nobody can say it, and the sender sees point 8. While it finishes the submissions in flight, 5 minutes at most, it doesn't answer late senders either. Staying alive only to answer would keep a script running after its work is done.

### Versions

- **A sender from before this record**, a released CLI or an open older page: it drops the marker, its attempt ends about 5 s later as a failed connection, and it goes on waiting. That happens once for each time it hosts the link, so `--wait` starts over once and then runs out, with exit 124.
- **A requester's page from before it:** nobody answers, as before.
- **A new page with an older server**, as after a rollback: the server answers `bad-message` to the `join`, and the card stops trying. The sender sees point 8.
- `MINIMUM_CLI`, `apps/cli`'s version and `FRAME_VERSION` stay. The CLI gets this at its next release.

### Replacements

From the merge of FID-846's pull request, read these points with these replacements.

| Record | Where it says                                                                                                         | Read                                                                                                                                                                            |
| ------ | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0057   | The table of exit codes, 20: "Without the menu, the recipient declined the file or the secret"                        | The same, or a group link's page said that the link has closed (0227 point 7).                                                                                                  |
| 0108   | Point 3: "It then closes its socket and never joins again"                                                            | It takes no more submissions. It joins again only with `closed`, to tell late senders so (0227 point 1).                                                                        |
| 0108   | "Replacements", row for 0084 point 9: "closes its socket for good at Stop, at 100 submissions or when the tab closes" | As the row above.                                                                                                                                                               |
| 0112   | Point 4: "a group link that has stopped or is full, and a removed link don't count"                                   | The same. A closed group link uses one of the server's 8 places only while the open links leave one (0227 point 6).                                                             |
| 0116   | Point 4: "It then closes its socket for good, as at 100 submissions"                                                  | As the first row for 0108.                                                                                                                                                      |
| 0118   | Point 4: "Beside them it keeps one parked join with `group`, while fewer than 4 are paired"                           | The same for a join that takes a submission. A closed card keeps one with `closed` (0227 point 1).                                                                              |
| 0122   | Point 5: "Each lets its pairings in flight finish, closes its socket"                                                 | The same for the sockets that take submissions (0227 point 1).                                                                                                                  |
| 0218   | Point 2: "A `join` with `group` takes the host with no guest that has waited longest"                                 | The same. One with `closed` passes over the hosts that a `closed` `join` has already answered, and gets `busy` when the only others have used up their pairings (0227 point 5). |

## Consequences

- A late sender is told within a second or so while the requester keeps the tab open. Several late senders are answered one at a time, about a second apart, and a silent one holds the others up for 5 s each time its turn comes.
- A requester who wants late senders to know keeps the tab open. The card and the /how page say so.
- A closed card keeps one socket open. It never warns before the tab closes because of it, and shows no lost connection.
- A one-person link that has been used still looks like waiting to a second sender. The same marker could say it, with a rule for the sender that delivered. This record leaves it out.
