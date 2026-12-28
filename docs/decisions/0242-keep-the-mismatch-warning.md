# 0242: The warning that a safety number didn't match stays until one matches

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-1041, FID-1043
- Features: send, request, cli

This record amends 0017 (`0017-check-number.md`) and 0120 (`0120-request-safety-number.md`): read them with "Replacements" below, from this record's merge. It changes nothing in what counts as a leak, and no message, frame or log line.

## Context

- When someone said that the safety numbers differ, the sender's card said "The numbers didn't match, so nothing was sent. Someone may have been in between." The next join took that away. So whoever was in between, or our server, could remove the warning by opening the link once more. Nothing leaked by it, because no file goes before the sender has confirmed a new number. But a sender who was away from the screen when the recipient said "They said it differs" could come back to "Couldn't connect" or to a new number, and not learn that somebody may have tried. The activity log on the card kept a line. The CLI's menu kept nothing.
- No record weighed this. The code's own rules said that the next join clears the reason, "because a misheard digit is the likely cause". The reason was kept in `error`, which says why the last attempt ended, and every new attempt starts without one. That is right for a dropped connection. 0017 gives the misheard digit as why the link still works, not as why the warning goes.
- The sender's own "It differs" was noted only once the attempt had ended, up to 2 seconds later. If the 5 minutes ran out in between, or a new connection had just replaced the one the sender answered about, it was not noted at all. The other side decides when a connection ends.
- On the request page the number's verdict belongs to one sender key (0120 point 9). "Wait for a new sender", "Compare number" and "Not now" are the requester's own clicks, but after them the page no longer said that a number had differed.
- The receive page's "The numbers didn't match" is a final view. Only the recipient's "Try again" or a reload leaves it, so nobody else can remove it.

## Options considered

| Option                                                                                 | For                                                                                          | Against                                                                                                                               |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| A. Leave it to the activity log                                                        | No change.                                                                                   | The log is closed until someone opens it, and the CLI has none.                                                                       |
| B. A line of its own that stays until a number matches or the link is removed (chosen) | No new button. What ends it is what answers the question: a number that matches, or no link. | A sender who knows that a digit was misheard sees the line until the next number matches.                                             |
| C. The same line with a button that closes it                                          | The sender can put it away.                                                                  | One more control, which is easy to press by habit. The sender who pressed it compares the next number without knowing about the last. |
| D. End the link when a number differs                                                  | Nobody can try again.                                                                        | A misheard digit is still the likely cause (0017), and anyone who holds the link could end it.                                        |

## Decision

Option B, on every page and in the CLI's menu.

1. **What sets it.** On a link with the sender's check, the sender's "It differs" or a CHECK 0 from whoever opened the link, so anyone who has the link can set it, and the requester's "It differs" on a request. The sender's and the requester's own click sets it at once, also when the number they answered about was replaced while they clicked. The answer does nothing else to the new number.
2. **What ends it.** On a link with the sender's check, a later number that is confirmed. What protects here is the sender's own "It matches", as 0017 says: whoever is in between can send the other side's confirmation itself. On a request, the requester's "It matches". On both, removing the link, which on the send page includes starting a new send. Nothing the other side, our server or time can do ends it: a join, a dropped connection, the 5-minute limit, the fifth attempt, a lost file or a link replaced after a refused email.
3. **Where it stands.** On the card, on a line of its own over the status, so the cause comes before what happens now: "The safety number was marked as different. A digit may have been misheard, or someone may have been in between." The words claim no more than the page knows, since a single side can have said it, and they stay the same through later attempts, so a live region announces them once. The line that takes focus when the dialog closes is described by the warning, because a warning that is set while the dialog is open can go unheard. When five attempts are used up, the status leaves out that someone may be in between, which the warning says already.
4. **A new number.** Its dialog says over the number, "The number was marked as different before. Someone may be in between, so check every digit." It describes the dialog's title, which takes focus, so a screen reader reads it before the number.
5. **The CLI.** The menu shows the card's sentence under the recipient's row, says in the notice for a new number what the dialog says, and repeats the sentence in the summary after it closes. `fidant receive` and `fidant request --check` end the run on a number that differs, so nothing can take their last line away. `fidant receive` now says to run it again with the same link, since the link still works; it said to ask for a new one.
6. **The recipient's page** stays as it is.
7. **A check that is cut off** (FID-1043). When a connection ends while its number is open and not confirmed, whatever ended it, the card says in the warning's place, "An earlier connection ended before the safety number was confirmed." The menu, its summary and the request page say the same. It doesn't say that nothing was sent: an earlier try on the link may have arrived without its receipt (0223). For the same reason the status after a number that differs, or that nobody confirmed in time, leaves that out once such a try has been lost. It says "earlier" because it also stands beside a connection that is live. While it or the warning stands, the card and the menu wait for the link to be opened "again". An ordinary lost connection looks the same to the page, so the line has no red, no icon and no word about anyone in between, and the dialog for the next number says nothing of it. It stays and ends as the warning does (point 2). It is the same field as the warning with another value (`lastCheck`), so there is one line at most: a number marked as different replaces it, and it never replaces that. While the status itself says that the 5 minutes ran out or that five attempts failed, the line is left out. On the request page a typed key fingerprint that matches hides it too, since that lets an answer through without the number, and so does an answer that was taken.

### Replacements

| Record | Point        | Read it with                                                                                                                                                                              |
| ------ | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0017   | "Confirming" | Either side's CHECK 0 ends the attempt and the link still works, and the sender's side warns until a later number matches or the link is removed.                                         |
| 0120   | 7 and 9      | After "It differs" the card also warns, for later sender keys too, until the requester says "It matches" about a number or removes the link. The verdict itself still belongs to one key. |

## Consequences

- A sender who comes back to the screen sees that a number didn't match, whatever has happened to the link since.
- This record keeps a warning that somebody has caused. It doesn't make someone in the middle cause one. They know both numbers before either channel opens, so a careful one always ends the connection before anybody has compared. If that is once the number shows, the card now says that the connection ended before it was confirmed (point 7), and goes on saying it. It can't say why. The attempt counts toward the five (0017), and only the last one says that someone may be trying to get in between.
- Someone in the middle who hangs up before the channel opens leaves no such line, because no number was shown. The card says at most that it couldn't connect, until the next join.
- The recipient's page says that the connection was lost, until the recipient presses "Try again". When our server says that the sender's connection to it is gone (`host-gone`), that page connects again by itself (0186), and a new number then takes the old one's place without a word. So our server can cause that, at most 4 times per click. The sender's card has the line then, unless someone in between keeps the sender's connection open, which our server can be on a link it emailed.
- Someone who has the link can join and claim a newer version of Fidant. The card then asks the sender to reload the page, and a reload ends the links and the warning with them. So the other side can't take the warning away, but it can ask the sender to do something that does. The warning stands beside that request until the sender reloads.
- Someone in the middle can also hold back the recipient's CHECK 0. The sender's side then sees only a lost connection, and says that the number wasn't confirmed.
- Anyone who has the link can set the warning, by mistake or on purpose, by saying that the number differs. It then stands on the sender's card until a number is confirmed or the link is removed.
- A reload of the page ends its links, and the warning with them.
