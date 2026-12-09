# 0123: The submitter can confirm the safety number before the file goes

- Status: Proposed
- Date: 2026-12-09
- Linear: FID-806
- Features: request, cli

## Context

- 0120 (`0120-request-safety-number.md`) gives a one-person request link a safety number. Both sides can see it, but only the requester answers it. It accepts one gap: when the request link is swapped on its way to the submitter, the file has gone to the stranger by the time the requester sees a number that differs. FID-806 asks whether the submitter's side should hold its file until the submitter confirms the number too, and what a CI job does, which has nobody to click.
- A request link is `/s/<link ID>#<public key>`. Every key of the transfer comes from that public key and the submitter's own key (0063), so whoever made the link the submitter opened is the other end. A swapped link is another public key. Our server can't derive the keys from the link.
- The submitter's side learns that a number is wanted from `"number": true` in FORM (0120 point 3). FORM is written by whoever holds the link's private key. With a swapped link that is the stranger, who can leave `number` out, or say `"group": true`, which has no number.
- Every connection has a number on both sides, asked for or not (`checkNumber` in `packages/transfer/src/peer.ts`). The requester's page shows it only on a Safety-number card, so on a "Link" card the requester has nothing to read out.
- The submit page connects when it opens, gets FORM, and waits for its user (0107 point 9). `sendFile` waits for `onForm`'s promise before META, and everything about the answer is in META and the frames after it: names, sizes, types, the form's item names, the sender's name, texts and content (`packages/transfer/src/send-file.ts`). Before that, the other end gets only the submitter's public key, its sealed signaling, which holds its network addresses, and INIT.
- 0017 (`0017-check-number.md`) has the sender's side wait for both people's CHECK frames. `sendFile` can do that on a request too, with CHECK before FORM (0107 point 4), but nothing uses it. `fidant request` ends its run with exit 1 on an offer with the check on (0106).
- `fidant submit` refuses `--check` (exit 2). `fidant send --check` needs the menu, where its user answers.
- 0063 says of a job: "Whoever can change the request link on its way to the job decides who gets the file."

## Options considered

### Who turns the hold on

| Option                                         | For                                                                                          | Against                                                                                                                                        |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Nobody, as today                            | Nothing to build. The requester's check still shows a swap afterwards.                       | The file has gone by then.                                                                                                                     |
| B. FORM's `number`                             | No new control. The two people compare anyway.                                               | The stranger behind a swapped link writes FORM and leaves `number` out. It holds the file only on a genuine link, where the hold isn't needed. |
| C. The submitter, and FORM may only turn it on | The other end can't turn it off. A submitter who trusts the link's route sees no extra step. | Protects only the submitter who picks it. One more control on the submit page.                                                                 |
| D. Always, on every one-person link            | Nobody can forget it.                                                                        | Every submission needs a call. People who must always click "It matches" learn to click it without comparing. A CI job can't submit.           |

### How the file is held

| Option                                                                      | For                                                                                                                                                                                                                           | Against                                                                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E. On the submitter's side alone: `onForm`'s promise waits for "It matches" | No new frame, signaling message or version. It holds everything about the answer. The submitter sees the form first. The sender's own click is the one that protects the file (0017, "The sender's click protects the file"). | The requester's page must show the number on every one-person card.                                                                                                                                                                                                                          |
| F. 0017's CHECK frames                                                      | Built.                                                                                                                                                                                                                        | The question comes before the form. The submitter must choose before connecting, so a change costs a new connection. The requester must click too, though that click doesn't protect the submitter, and answers twice on a Safety-number link. A released `fidant request` ends with exit 1. |
| G. Compare a fingerprint of the link's public key instead                   | Needs no connection.                                                                                                                                                                                                          | 22 characters is too much to read over the phone (0120). A shorter print of a public key can be matched by trying keys (0063).                                                                                                                                                               |

### The CLI and CI

| Option                                                                                  | For                                                               | Against                                                                                                                                                                |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H. `fidant submit --check` asks at a terminal, and without one stops before it connects | Never sends unchecked when it was told to check. The flag exists. | A CI job can't use it.                                                                                                                                                 |
| I. Ask at any terminal when FORM has `number`                                           | Nothing to remember.                                              | FORM comes from the link's maker, as in B. A script that runs in a terminal hangs on a question it didn't ask for.                                                     |
| J. A job gets the expected number or key as an input                                    | Works unattended.                                                 | The number exists only once both sides are connected. A key that travels with the link is swapped with it, and a safer route for the key could carry the link instead. |

## Decision

Options C, E and H. The submitter decides whether to compare. The submitter's side holds the answer, and a CI job can't ask for the check.

1. **The submitter decides.** The submit page gets 0034's "Verification" toggle, "Link" or "Safety number", beside Submit. It starts on "Link". FORM's `number` moves it to "Safety number" if the submitter hasn't touched it. Nothing in FORM moves it to "Link", hides it or turns it off.
2. **The hold.** With "Safety number", Submit opens the dialog that the send page and the request page share, with the current connection's number, and asks whether the requester's page shows the same one. `onForm`'s promise resolves only after "It matches", so no META goes before it. An answer counts only for the number the dialog showed.
3. **What is held.** Everything about the answer: files, texts, choices, names, sizes, types and the sender's name. The public key, the sealed signaling and INIT go before the question, so whoever made a swapped link still learns the submitter's network addresses, as today.
4. **The other answers.** "It differs" and "Not now" send nothing and leave "Compare number" on the card. After "It differs" the page tells the submitter to ask for a new link by another route. When the connection ends, the dialog closes, and the next connection asks again.
5. **A match belongs to the link's key.** After "It matches", the page asks no more on later connections: only the holder of the link's private key can be their other end, and the match showed that it is the requester. This mirrors 0120 point 9.
6. **The requester always has a number to read out.** Every one-person card on the request page shows its current connection's number from when the channel opens, with a line saying to read it out if the sender asks. On a "Link" card it asks nothing and holds nothing. A Safety-number card's dialog stays as 0120 says. `fidant request` shows the number on every run.
7. **A cap on guesses.** Each connection is one blind guess, one in a million (0017). Each side allows 5 connections that got far enough for the other end to learn the number, until the numbers are confirmed or the requester accepts a sender. After that, the requester's side connects again only on a click, and the submitter's side takes no match until its page is reloaded or the CLI is run again. Someone between the two, with a connection to each, then gets at most 9 comparisons before someone clicks, under 1 in 100,000. A connection that ended before that doesn't count. FID-818 builds this cap, and point 2 isn't built before it.
8. **Group links.** A group link has no number (0120). The toggle stays on the page all the same, since a swapped link can claim to be a group's. With "Safety number" and a group's FORM, Submit sends nothing and says to ask for a link for one person.
9. **The CLI.** `fidant submit --check` prints the number on stderr, asks at the terminal whether it matches, and sends only on a yes. `--wait` doesn't run while it asks. Without a terminal on stdin and stderr, so also with a secret piped in, it exits 2 before it connects. On a group's FORM it sends nothing and fails. Without `--check`, `fidant submit` works as before, and FORM's `number` still only makes it print the number.
10. **CI.** A job without a terminal can't compare numbers, and gets no other check in its place. What protects its file is that the request link reaches it unaltered, as 0063 says.
11. **Versions.** No frame, signaling message or link format changes, so `FRAME_VERSION` and `MINIMUM_CLI` stay. The CLI goes up one minor version for `--check`.

### What the text may say

- It may say: compare the number in a call or in person, not in the messages the link came by. If it matches, the file goes only to the page of the person you compared with.
- It may not say that the check proves who that person is, that a link is safe, or that the page's code is honest. It may not say that the requester's own check protects the submitter's file. It says that nothing is checked when the toggle is on "Link", in a job, or on a group link.

### Replacements

This record amends 0017, 0105 (`0105-request-and-submit.md`), 0106 (`0106-cli-request.md`), 0107 (`0107-request-forms.md`) and 0120. Read these points with these replacements from the merge of FID-819, which builds this record and sets it to Accepted. Until then they stand as they are.

| Record | Where it says                                                                  | Read                                                                                                                                                        |
| ------ | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0017   | "The number": never logged, as 0120 amends it                                  | `fidant submit --check` and `fidant request` also print it on stderr (points 6 and 9).                                                                      |
| 0105   | "The request link's page": "It has no recipients, link kinds, …"               | It has the "Verification" toggle (point 1).                                                                                                                 |
| 0105   | "The CLI": `fidant submit` has "the same rules" as `fidant answer` had         | It also takes `--check` (point 9).                                                                                                                          |
| 0106   | "stderr"                                                                       | It also has the connection's safety number (point 6).                                                                                                       |
| 0107   | Point 9: "Submit hands the payload to `onForm`"                                | With "Safety number", only after "It matches" (point 2).                                                                                                    |
| 0120   | Point 2: a "Link" card                                                         | It shows the number too, and asks and holds nothing (point 6).                                                                                              |
| 0120   | Point 4: "It asks for no click", and "Without `number` neither shows a number" | With the submitter's toggle on "Safety number", or `--check`, the number shows whatever FORM says, and the answer waits for the submitter (points 2 and 9). |
| 0120   | Point 11: "`fidant request` shows no number"                                   | It shows the number on every run (point 6).                                                                                                                 |
| 0120   | Consequences, "Accepted gap"                                                   | A submitter who picks the check and compares catches a swapped link before the file goes. The gap stays accepted for everyone else, CI jobs included.       |

## Consequences

- A submitter who picks "Safety number" and compares finds a swapped link before anything about the answer leaves. If the stranger has no connection to the real requester, the requester's page shows no number. If the stranger relays, the two numbers differ, except for the chance in point 7.
- A submitter who leaves the toggle on "Link" is as exposed as today. That is the cost of not asking everyone for a call.
- It costs a conversation while both pages are open, as 0017's check does.
- The submitter's hold is the submitter's side's own rule. Nothing the requester's page, the stranger or our server sends can release it.
- The number isn't secret: it comes only from the two certificates of one connection (0120). No exception to the invariants is added or widened.
- With the number on "Link" cards, the requester's page shows a number that most requesters never use. The line beside it says when it matters.
- FID-819 updates `docs/how-fidant-works.md`, `docs/features.md`, the English and Swedish web text and `/how/cli`, and lands the page and the CLI together, so `apps/cli/src/parity.ts` gets no new gap.
- FID-819's tests cover a swapped link with and without a relay to the real requester, a FORM without `number`, a FORM with `"group": true`, no META before "It matches", "It differs", "Not now", a new connection while the dialog is open, a sixth connection, and `fidant submit --check` with a yes, with a no and without a terminal.
