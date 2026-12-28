# 0228: What the submitter's safety number check does where the code had moved on

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-819
- Features: request, cli

This record amends 0126 (`0126-cli-request-safety-number.md`), 0127 (`0127-confirm-before-submit.md`), 0129 (`0129-cli-submit-several-fields.md`), 0130 (`0130-cli-answer-choice-fields.md`), 0132 (`0132-cli-request-ask-before-saving.md`) and 0157 (`0157-cap-a-request-links-connections.md`). FID-819 builds 0127 and this record, and its pull request merges with both Proposed: the maintainers accept them in a later one, not that pull request as 0127's "Replacements" says. The replacements in 0127 and below hold from the merge of FID-819 all the same, because they describe the code it puts on `main`. It changes nothing in what counts as a leak (0001 and the records that amend it).

## Context

- 0127 decides that the submitter can hold their answer until they say that the safety number matches. FID-819 builds it three weeks later, and other records changed the code in between.
- 0127 point 6 takes the number off the requester's card once "the number is confirmed". On a Safety-number link the requester's page asks as soon as the two are connected (0120 point 5), and the submitter is asked only at Submit. A requester who has already said "It matches" then has nothing left to read out when the submitter asks.
- 0127 point 9 ends `fidant submit --check` with exit 1 at a sixth connection. 0157 has since built the cap for every `fidant submit`: after the fifth connection it ends with that connection's own outcome, or with exit 21.
- `fidant submit` can now ask on the terminal for the texts and picks of the form (0129, 0130). 0127 doesn't say whether the number comes before or after them.
- 0132 point 1 says that a run of `fidant request` that asks nothing prints what it printed before, "byte for byte". Its number on every run (0127 point 6), which 0132's Consequences expect, is a new line there.
- 0157 point 3 says that nothing stops the submitter's count before FID-819.
- 0121, 0131, 0133, 0137, 0145, 0174, 0186, 0214, 0215 and 0220 need no change with 0127. The first says when a card accepts an answer, which is when its number goes. An answer that waits for the submitter has not been offered, so the requester's page can't take it by itself.

## Options considered

- **When the requester's number goes.** At "It matches", as 0127 says, or once an answer is accepted (chosen). The number isn't secret (0120), and showing it for longer costs one line. Without it, the submitter's side can only be answered from memory, or with "It matches" without comparing.
- **What `--check` asks first.** The texts and picks and then the number, as the submit page does, or the number first (chosen). Nobody types a password for a link that then turns out to be swapped, and `fidant request --check` asks in the same order. The page keeps its order, because its form is filled in before Submit.
- **The exit code after the fifth connection.** 1 with `--check`, or 0157's code (chosen). It is the same end with the same words, so it keeps one code.

## Decision

1. **The requester's number stays until an answer is accepted.** A one-person card shows its current connection's number from when the channel opens until the page takes an answer, also after "It matches" on that page, but not after "It differs", where the card says to decline. When the connection of a taken answer was lost, a new one from that sender shows its number after 2 seconds, unless the answer has gone on by then: the sender may have removed the submission and started over with "Safety number". `fidant request` prints the number of each connection before its accept, also with `--check` on a later connection of a sender whose number already matched. A connection that continues an accepted answer shows none.
2. **`fidant submit --check` asks about the number first,** once the form has come and this run can answer it. It asks for texts and picks only after `y`. A form it can't answer, or a group's, ends the run with no question.
3. **The end after the fifth connection is 0157's,** with and without `--check`.
4. **A match ends the submitter's count.** The controller drops the link's count at "It matches" or `y`, and counts none of its later connections. A transfer over a bad network can need more than 5, and a reload makes a new key, which the requester's side turns away once it has taken anything. The cost: someone whom the submitter wrongly confirmed can hold one connection to the requester's side and draw new numbers on the submitter's, so the bound of 9 comparisons no longer covers the requester's own check of that sender. A match and a count both last until the page is reloaded or the CLI is run again, also over Remove.
5. **The form moves the toggle only before Submit.** `"number": true` moves it to "Safety number" while the submitter hasn't touched it and hasn't submitted. After Submit the toggle is locked, so a later form can't make it say something else than what was submitted with.
6. **The page shows the number once the toggle is on "Safety number",** also before Submit and when the form doesn't ask for it. It asks about it only after Submit.
7. **The requester's count goes on after a match.** Its later connections still show their numbers (1), so "It matches", and `y` in `fidant request --check`, stop no count: only an answer that is taken does. After the fifth connection the page waits for a click, and `fidant request` ends, as on a "Link" request.
8. **No number means don't send.** A swapped link whose maker has no connection to the real requester leaves the requester with no number at all. The page's question, the line under its number and the CLI's question say so: choose "It differs", or press `n`, and ask for a new link another way.
9. **`-y` skips the picks, not the number,** as in `fidant request --check -y` (0132 point 9).

### Replacements

| Record | Where it says                                                                                                                               | Read                                                                                                                 |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 0126   | Point 1, as 0132 reads it: without `--check`, FORM stays the same and stdin is read only for the question about the file                    | stderr also has each connection's safety number before the accept, and one line on what it is for (1).               |
| 0126   | Point 7: the same key "isn't asked again if it connects again"                                                                              | The same, but its new number is printed, because the sender's side may ask for it (1).                               |
| 0127   | Point 6: the number shows "until the number is confirmed or the card accepts an answer"                                                     | Until the card accepts an answer (1).                                                                                |
| 0127   | Point 9: "a sixth connection" ends the run with exit 1                                                                                      | The run ends after the fifth, with 0157's outcome and code (3). A no and a group's form still exit 1.                |
| 0129   | Point 4: "the CLI asks after FORM, once per text field in the form's order"                                                                 | With `--check`, only after `y` to the number (2).                                                                    |
| 0130   | Point 4: "With no `--pick`, the CLI asks when stdin and stderr are terminals"                                                               | With `--check`, only after `y` to the number (2).                                                                    |
| 0132   | Point 1: in every other run "its output stays byte for byte what it was"                                                                    | Apart from the lines about the safety number (1).                                                                    |
| 0157   | Point 2: the requester's side stops counting "When the requester says that the number matches, or when the page or the CLI takes an answer" | Only when an answer is taken, and on the page a later connection counts again (7).                                   |
| 0157   | Point 3: the submitter's side counts each connection "on every request link", and "Nothing stops this count before FID-819"                 | The submitter's "It matches", or `y` in `fidant submit --check`, ends the count: no later connection is counted (4). |

## Consequences

- A requester whose page was opened before this release, or who runs a CLI from before it, has no number on a "Link" request. The submitter then has nothing to compare with, and "Not now" or `n` sends nothing. Reloading the page makes a new request, and a newer CLI shows the number.
- On a Safety-number link both people now answer, each for their own side: the requester before they take anything, and the submitter before they send anything. The submitter can move the toggle back to "Link", and then only the requester compares, as before.
- `apps/cli` goes up one minor version for `--check` (0127 point 11). `MINIMUM_CLI` stays: FORM, the signaling messages and the link are unchanged.
- The number in a log of `fidant request` helps nobody guess another connection's, as for `fidant submit` (0120).
