# 0247: After a Decline, a request offers "Wait for a new sender"

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-1050
- Features: request

This record amends 0084 (`0084-request-page.md`) and 0120 (`0120-request-safety-number.md`): read them with "Replacements" below, from this record's merge. It changes nothing in what counts as a leak, and no message, frame or log line.

## Context

- After Decline the request page's join is over, so the link waits for no one. A new sender who opens it reads "Waiting for the requester's page…", and after a minute to ask the person who sent the link.
- The only button was "Show it again", which is about the answer that was declined. After "It differs" the sender's key is also pinned (0120 point 9), so a new sender was turned away once more before "Wait for a new sender" came.
- The card still said "Decline it, or wait for a new sender", and the page "Keep this tab open until it has arrived".
- A Decline without a safety number ends in the same view, with the same wait for the new sender. It pins no key.

## Options considered

| Option                                                          | For                                                                   | Against                                                                                                                               |
| --------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| A. Wait again by itself after Decline                           | No press. A new sender is answered at once.                           | The declined sender's page still has the link and offers the same answer again at once. A new key would get in without a press.       |
| B. "Wait for a new sender" in place of "Show it again" (chosen) | One press, with the name the button has elsewhere. It clears the pin. | Until the press, a new sender waits, and after it too while the declined one stays. There is no way back to only the declined sender. |
| C. Both buttons                                                 | A way back to the declined sender alone.                              | Two buttons that mostly do the same: the declined sender, if still there, is offered again after either.                              |

## Decision

Option B, after every Decline on a link for one person. A send link's page keeps "Show it again".

1. **The press** clears the pin and waits again, as the button does elsewhere (0084 point 5). Nobody gets in before it.
2. **The number.** On a link with the safety number, a new sender who comes after it is compared, and so is one whose number differed. The old "It differs" no longer stands in for a new answer, but the warning and the hold stay until a number matches (0242, 0245). A sender whose number matched before isn't asked about again (0120 point 9).
3. **The words.** The card says that the link waits for no one, what the press does, that anyone who has the link can answer then, and what to do if the same person comes back: remove the link and send a new one only to the right person. The page that says another sender connected names the same two ways, the press or a new link, instead of a reload, which ends every link on the page. The page asks to keep the tab open only while a link waits. The line about the number names only buttons that are there. When the sender that differed is gone, it says that the requester chooses whether someone else gets in.

### Replacements

| Record | Point                                                                             | Read it with                                                                                                                                                        |
| ------ | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0084   | 5: "Wait for a new sender" on the page that says another sender answered          | Also after a Decline (0247).                                                                                                                                        |
| 0120   | 7: Decline and "Wait for a new sender" work as today                              | After a Decline the card offers "Wait for a new sender" (0247).                                                                                                     |
| 0120   | 9: "It matches" holds for that key on its later connections, and "It differs" too | "It differs" holds until "Wait for a new sender" is pressed. Then the same key is asked about again, and the answer stays held until a number matches (0245, 0247). |

## Consequences

- While the declined sender's page is open, it still holds the link, and the server answers another sender with `already-hosted`. So every press brings the declined one back, and the right sender gets in only once that page is closed, or on a new link. A requester who declined by mistake gets the same sender back in the same way.
- Before the press, a new sender still waits, and their page says after a minute to ask the person who sent the link.
