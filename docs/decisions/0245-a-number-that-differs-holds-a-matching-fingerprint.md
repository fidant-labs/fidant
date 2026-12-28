# 0245: A safety number that differs holds the answer, also when the fingerprint matches

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-1048
- Features: request

This record amends 0120 (`0120-request-safety-number.md`), 0121 (`0121-take-one-person-answers-unasked.md`) and 0242 (`0242-keep-the-mismatch-warning.md`): read them with "Replacements" below, from this record's merge. It changes nothing in what counts as a leak, and no message, frame or log line.

## Context

- On a Safety-number link the requester can compare the number, paste the sender's key fingerprint, or both. A fingerprint that matches in full lets the answer through without the number (0120 point 6).
- So when the fingerprint matched and the requester then pressed "It differs", the page held nothing, while the card said "What they send stays held."
- A misheard digit is the likely cause of a number that differs (0017). But the requester has then said that something is wrong, and the two checks disagree.

## Options considered

| Option                                                    | For                                                                                                        | Against                                                                                                                  |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| A. The fingerprint wins, and the card says so             | No new hold. The fingerprint is 128 bits, the number six digits.                                           | The page goes on after the requester said that something is wrong, and a fingerprint can come from the wrong person too. |
| B. "It differs" wins until a number is confirmed (chosen) | The page does what the requester's own click and the card say. A misheard digit costs one more comparison. | An answer that was arriving when they pressed can end up held with no new number to compare. They then ask again.        |

## Decision

Option B.

1. **The hold.** After "It differs", the page takes nothing, also with a matching fingerprint, until the requester says "It matches" about a number on the link. It is the state that shows 0242's warning (`lastCheck`), so the page holds for as long as the warning stands: through "Compare number", "Not now", a new connection and a new sender. A number that is not compared yet, or was cut off, still holds nothing when the fingerprint matches.
2. **The ways out.** Compare a number again, decline the answer, or remove the link.
3. **An answer that is arriving.** The page doesn't stop it. What goes to memory stays held once it is in. What goes to a place the requester chose is saved there, which the page can't hold back, so the card says not to open it before a number matches. If that place isn't chosen yet, no save dialog opens, and the button for it is off until a number matches.
4. **An answer that has arrived.** The dialog closes when the answer is in, because its connection has ended, so there is no number left to answer about. After an "It differs" that came first, no new number comes on the used link, so the answer can't be released. The card says so, and to talk to the sender, whose side may say that it was delivered, before removing the link and making a new one. It adds not to open a file only when one was saved.
5. **The words.** The card says when the two checks disagree. For any answer the page holds, whichever check holds it, the page's bar, its heading for screen readers and its notification say that the reply is held, not that it is ready or here, and nothing on the card or the bar is green but a fingerprint that matches, the tab's icon is the logo once the reply has arrived and no other link needs its dot, and there is no advice to copy. One line over the fields says that the texts aren't shown because the requester hasn't confirmed who sent them, instead of promising to show them.
6. **The CLI stays as it is.** `fidant request` takes no fingerprint to compare: it prints the sender's, and `--from` is the requester's name. With `--check`, a number that differs ends the run (0126).

### Replacements

| Record | Point                                                                                                                            | Read it with                                                                                        |
| ------ | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 0120   | 6: "A fully matching pasted fingerprint also lets the file through"                                                              | Unless the requester has said that a number on the link differs, and none has matched since (0245). |
| 0120   | 7 and 9: "It differs" holds the file for that sender key                                                                         | With a matching fingerprint it holds a later sender's answer too, until a number matches (0245).    |
| 0121   | 3: the page takes nothing "until the requester says "It matches" for the current sender key, or the typed print matches in full" | The same, but after "It differs" only a number that matches ends the hold (0245).                   |
| 0242   | 1: "The answer does nothing else to the new number"                                                                              | It leaves the new number to be answered, and the hold of 0245 stands until then.                    |

## Consequences

- A requester who misheard a digit compares again before the answer comes through, although the fingerprint matched.
- If they pressed while the answer was arriving, the sender may read "Delivered" while the requester can't open it.
