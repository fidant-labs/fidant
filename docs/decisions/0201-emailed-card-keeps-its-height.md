# 0201: An emailed link's card keeps one height

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-963
- Features: send, email

This record amends 0168 (`0168-send-page-in-two-steps.md`): read the parts of it that "Replacements" below lists with those replacements, from FID-963's merge. Layout and wording only: nothing changes in how a link is emailed, in what the server sees or in what counts as a leak.

## Context

A link's card on the send page is as tall as while its link waits, in every state on the way to delivered (0168). An emailed link's card was left out, because mail is off, and was to be settled before mail is turned on.

Measured on 2026-12-26 in Chromium with Mailpit, for Anna at a\*\*\*@example.se with a safety number, in px:

| State                             | English, 360 px wide | English, 1280 px | Swedish, 320 px | Swedish, 360 px |
| --------------------------------- | -------------------- | ---------------- | --------------- | --------------- |
| The email goes out                | 186                  | 186              | 207             | 186             |
| The email is sent, a code is sent | 204                  | 204              | 225             | 204             |
| The code is entered, to delivered | 225                  | 204              | 245             | 225             |

A card whose page lost its connection to our server during a transfer also lost the link's row, 18 px, unless the page took its attempt back (0033): the transfer runs on, but the link no longer works, so it may not be passed on.

Two of FID-963's three causes were left: the link's row came only once the email had gone out, and "Verified with the code sent to a\*\*\*@example.se" took a second line. The third, the check's text, was fixed by 0168.

## Options considered

The link's row while the email goes out, when the link may not be passed on yet:

| Option                                                                         | For                                      | Against                                                       |
| ------------------------------------------------------------------------------ | ---------------------------------------- | ------------------------------------------------------------- |
| A. The link, dimmed                                                            | No gap                                   | The sender could copy a link that the email may still replace |
| B. A sentence that says when the link comes                                    | No gap                                   | One more text, on screen for about a second                   |
| C. The row and the share buttons hold their space, hidden, as in 0168 (chosen) | Right for every name, width and language | An empty line under the name until the email has gone out     |

The mail's status line, which has four texts and changes three times:

| Option                                                                                      | For                                                                                                         | Against                                                                    |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| A. Hold the space of the old texts' longest                                                 | The texts stay                                                                                              | An empty line on a phone for as long as the link waits                     |
| B. Shorten the texts, and hold the space of "Email sent to" and of "Code entered:" (chosen) | The two are within 8 px of each other in English and 14 px in Swedish, so few addresses leave an empty line | "Code entered:" says less than "Verified with the code sent to" on its own |

For the shortened text, "Confirmed: a\*\*\*@example.se" was tried and dropped: during the safety number's check it stood under "Waiting for them to confirm too", as if the number had been confirmed. "Code used:" was dropped too: it can be read as a code that is spent.

A line wraps by its width, not by its number of characters. Measured in the page's font at the line's size, in px, the space before the address included, the same within 0.1 in Chromium, Firefox and WebKit:

| English       | Width | Swedish           | Width |
| ------------- | ----- | ----------------- | ----- |
| Emailing      | 60.0  | Mejlar            | 44.8  |
| Email sent to | 89.4  | Mejl skickat till | 101.9 |
| Code sent to  | 87.8  | Kod mejlad till   | 96.6  |
| Code entered: | 96.6  | Kod angiven:      | 88.1  |

"Kod skickad till" is 102.9, wider than "Mejl skickat till" with one character less, so it became "Kod mejlad till". "Code entered:" is as long as "Email sent to" but wider, so an address can fit after the one and wrap after the other. The card therefore holds the space of both.

## Decision

1. **The link's row and the share buttons hold their space**, hidden from sight, from the keyboard and from screen readers, while the email goes out. They also do while a transfer runs on after our server dropped the link, to delivered. The hidden row holds no link, and the hidden buttons are disabled. A waiting link that our server dropped keeps no space: its card says to remove it.
2. **The mail's line holds the space of "Email sent to a\*\*\*@example.se" and of "Code entered: a\*\*\*@example.se"**, the text it has while the link waits and the one it ends with. The other two start narrower than the first and end with the same address, with nothing after it, so they never wrap more: "Emailing" and "Code sent to". In Swedish the four are "Mejlar", "Mejl skickat till", "Kod mejlad till" and "Kod angiven:".
3. **A failed email may still make the card taller.** Its text says what to do next, and like a long error in 0168 it isn't on the way to delivered. The same goes for a refused email (too many) and for a waiting link that stopped working with the server connection.
4. **On a page opened from Slack, a card keeps its height from the moment its link is opened.** The note over the post button, if the card had one then, holds its space, hidden. A note that comes later, such as "Slack takes no more posts from this command. Copy the link instead." after the fifth post or 30 minutes, takes no space on a card whose link has been opened. While the link waits, that note, or the one that says a post failed, may still make the card taller when it first shows: on a phone it can be taller than the button.

### Replacements

| Record | Where it says                                                                                                                | Read                                                                                                                                                                                                                                             |
| ------ | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0168   | Decision 3: "Three things may still make a card taller", and the third, "An emailed link's own lines"                        | Three things may: a long error, an email's included; the relay's ask; and, on a page opened from Slack, a note over the post button that first shows while the link waits. An emailed link's own lines hold their space (0201)                   |
| 0168   | Consequences: "`apps/e2e/tests/delivery.spec.ts` checks a safety-number card on phones 320, 360 and 390 px wide, in English" | It does, and `apps/e2e/tests/safety-number.spec.ts` checks an emailed safety-number card at 320, 360, 768 and 1280 px, in English and in Swedish, and `apps/e2e/tests/sent-by-email.spec.ts` one whose link our server drops during the transfer |

## Consequences

- Measured again after the change, the card above has one height from the first state to delivered at each of 12 widths from 320 to 1280 px in both languages, and so has one for Maximilian at a 57-character address.
- With text alone at 200 %, not page zoom, the emailed lines keep their height too, but on a page 640 px wide or less the connection's row, which every card has, still wraps and makes the card taller. Page zoom at 200 % on a 1280 or 640 px wide screen is a page 640 or 320 px wide, which the measurements cover.
- In English, for some addresses on some widths, the waiting card has an empty line under the mail's line, because "Code entered:" wraps there and "Email sent to" doesn't.
- `apps/e2e/tests/slack-post.spec.ts` checks at 320 px, in Swedish, that a card whose link is opened, and one that is delivered, keep the height they waited with when the fifth post or the 30 minutes end the posts. A card whose link goes back to waiting shows the note that is true then.
- A new text on the mail's line on the way to delivered is no wider than "Email sent to" in the page's font and ends with the address, or the card holds its space too, or the cards jump. `apps/web/src/i18n/messages.test.ts` checks the end and the number of characters, which only approximates the width.
