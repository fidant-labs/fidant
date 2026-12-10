# 0138: The requester picks how many submissions a group link takes

- Status: Accepted
- Date: 2026-12-10
- Linear: FID-842
- Features: request

This record amends 0108 (`0108-group-requests.md`), 0116 (`0116-group-links-collect-files.md`), 0118 (`0118-concurrent-group-senders.md`), 0122 (`0122-tab-memory-budget-for-group-links.md`), 0124 (`0124-hold-a-delivered-group-pairing.md`) and 0128 (`0128-cli-group-request.md`): read the places of them that "Replacements" below lists with those replacements. What those records say of the CLI's 100 stands until FID-843. It changes nothing in what counts as a leak (see point 5).

## Context

- A group link stops collecting at 100 submissions (`MAX_SUBMISSIONS`), at Stop collecting, when the tab's group links are full of files, or when the tab closes.
- Someone who asks their team for lunch orders knows how many answers to expect. Today they must watch the page and press Stop collecting once everyone has answered, and until then anyone with the link can submit.
- A link that reaches 100 already closes by itself, keeps its submissions on the page and says why.

## Options considered

| Option                                           | For                                                     | Against                                                                                |
| ------------------------------------------------ | ------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Leave it at 100                                  | Nothing to build.                                       | The requester must watch the page to close the link on time.                           |
| A number per link, picked before Add link        | Matches any team. Uses the ending that 100 already has. | One more field in step 2 for a group. A wrong number means a new link.                 |
| A list of presets, such as 5, 10 and 25          | No typing, nothing to check.                            | Rarely the size of the team.                                                           |
| A number that can also be changed on a live link | Forgives a wrong number.                                | More controls on each card, and rules for a number set below what has already arrived. |

## Decision

A number per link, picked before Add link.

1. **The field.** Step 2 shows "Stop after … submissions" only while A group is picked. It starts at 100 and takes a whole number from 1 to 100. Anything else makes no link, and the page says which numbers it takes. 100 stays the most a link takes.
2. **Per link, then fixed.** Each link keeps the number it was added with. The field keeps its value between adds, as the Verification pick does, and a new request starts at 100 again.
3. **At the limit.** The link closes as it did at 100: its submissions stay on the page, and the card names the number. A pairing in flight holds one of the places (0118 point 4), so a link never takes more than its limit, and a place whose submission fails is free for the next sender.
4. **Submissions, not people.** A group request makes no claim about who submitted (0108), so someone who submits twice uses two places. The field's hint says so.
5. **The leak model.** No exception is added or widened. The number stays in the tab: it is not in the request link, FORM or any signaling message.

### Replacements

| Record | Where it says                                                                                                                                                         | Read                                                                                                                                                                   |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0108   | Point 3: "The page stops collecting when its user presses Stop, at 100 submissions, or when the tab closes" (as 0116, 0122 and 0124 amend it)                         | At the link's own limit instead of 100 (points 1 and 3).                                                                                                               |
| 0108   | Replacements, row for 0084 point 9: "closes its socket for good at Stop, at 100 submissions or when the tab closes"                                                   | At the link's own limit instead of 100 (point 3).                                                                                                                      |
| 0108   | Consequences: "fill the 100 submissions with noise"                                                                                                                   | Fill the link's submissions, 100 or the fewer its user picked, with noise (point 3).                                                                                   |
| 0116   | Decision: "stops collecting at 100 submissions or 256 MiB", as 0122 replaces it ("At 100 submissions, or once the tab's group links hold more than 480 MiB of files") | At the link's own limit, or once the tab's group links hold more than 480 MiB of files (point 3).                                                                      |
| 0116   | Point 4: "A group link stops collecting at 100 submissions, as today" and "It then closes its socket for good, as at 100 submissions"                                 | At the link's own limit, which is 100 unless its user picked fewer (points 1 and 3).                                                                                   |
| 0118   | Point 4: "while its submissions and pairings number fewer than 100"                                                                                                   | While they number fewer than the link's own limit (point 3).                                                                                                           |
| 0118   | Point 5: "A group link stops collecting at 100 submissions, as today"                                                                                                 | At the link's own limit (point 3).                                                                                                                                     |
| 0122   | Point 1: "Each link keeps its own caps of 100 submissions (`MAX_SUBMISSIONS`) and 4 pairings at once"                                                                 | Each link keeps its own limit of submissions, 1 to 100 (`MAX_SUBMISSIONS` is the most), and 4 pairings at once (points 1 and 2).                                       |
| 0122   | Point 3: "a group form without a file field is held only by its 4 pairings and 100 submissions"                                                                       | Held only by its 4 pairings and its limit of submissions (point 3).                                                                                                    |
| 0122   | Replacements, row for 0116 point 4: "The 100 submissions are per link, and the bytes are per tab"                                                                     | The submissions, up to the link's own limit, are per link, and the bytes are per tab (point 2).                                                                        |
| 0122   | Consequences: "it stops only at 100 submissions, or when other links' files fill the tab"                                                                             | It stops only at its limit of submissions, or when other links' files fill the tab (point 3).                                                                          |
| 0124   | Point 3: "the 100 submissions"                                                                                                                                        | The link's own limit of submissions (point 3).                                                                                                                         |
| 0128   | Point 12: "a group link takes the same wherever it was made"                                                                                                          | True of the most a link takes. A link made on the page can be set to take fewer, while `fidant request --group` always takes up to 100 until FID-843 (points 1 and 2). |

## Consequences

- A link for 8 people closes after 8 submissions with nobody watching it, and then stops taking submissions from anyone else who has the link.
- Anyone with the link can use up a small limit sooner than 100, and so keep others out. The requester then makes a new link.
- While the last place is held by a pairing, other senders wait for it. 0125 limits how long a sender can hold one.
- A sender who comes after the link closed waits for the requester's page with no word that it is closed, as after Stop collecting today. A small limit makes that more common. FID-846 is about telling them.
- `fidant request --group` still takes up to 100 files (FID-843), and a template link can't carry the number (FID-844).
