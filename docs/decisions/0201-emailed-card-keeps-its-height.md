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

Two of FID-963's three causes were left: the link's row came only once the email had gone out, and "Verified with the code sent to a\*\*\*@example.se" took a second line. The third, the check's text, was fixed by 0168.

## Options considered

The link's row while the email goes out, when the link may not be passed on yet:

| Option                                                                         | For                                      | Against                                                       |
| ------------------------------------------------------------------------------ | ---------------------------------------- | ------------------------------------------------------------- |
| A. The link, dimmed                                                            | No gap                                   | The sender could copy a link that the email may still replace |
| B. A sentence that says when the link comes                                    | No gap                                   | One more text, on screen for about a second                   |
| C. The row and the share buttons hold their space, hidden, as in 0168 (chosen) | Right for every name, width and language | An empty line under the name until the email has gone out     |

The mail's status line, which changes four times:

| Option                                                              | For                                             | Against                                                                 |
| ------------------------------------------------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------- |
| A. Hold the space of the longest text                               | The texts stay                                  | An empty line on a phone for as long as the link waits                  |
| B. Hold the space of "Email sent to", and shorten the rest (chosen) | The line the card waits with is the longest one | "Code used:" says less than "Verified with the code sent to" on its own |

For the shortened text, "Confirmed: a\*\*\*@example.se" was tried and dropped: during the safety number's check it stood under "Waiting for them to confirm too", as if the number had been confirmed.

## Decision

1. **The link's row and the share buttons hold their space**, hidden from sight, from the keyboard and from screen readers, while the email goes out. The hidden row holds no link.
2. **The mail's line holds the space of "Email sent to a\*\*\*@example.se"**, the text it has while the link waits. The others on the way to delivered start shorter and end with the same address, with nothing after it, so they never wrap more: "Emailing", "Code sent to" and "Code used:", in Swedish "Mejlar", "Kod mejlad till" and "Kod använd:".
3. **A failed email may still make the card taller.** Its text says what to do next, and like a long error in 0168 it isn't on the way to delivered. The same goes for a refused email (too many) and for a link that stopped working with the server connection.

### Replacements

| Record | Where it says                                                                                                                | Read                                                                                                                                             |
| ------ | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0168   | Decision 3: "Three things may still make a card taller", and the third, "An emailed link's own lines"                        | Two things may: a long error, an email's included, and the relay's ask. An emailed link's own lines hold their space (0201)                      |
| 0168   | Consequences: "`apps/e2e/tests/delivery.spec.ts` checks a safety-number card on phones 320, 360 and 390 px wide, in English" | It does, and `apps/e2e/tests/safety-number.spec.ts` checks an emailed safety-number card at 320, 360, 768 and 1280 px, in English and in Swedish |

## Consequences

- Measured again after the change, the card above has one height from the first state to delivered at each of 12 widths from 320 to 1280 px in both languages, and so has one for Maximilian at a 57-character address.
- With text alone at 200 %, not page zoom, the emailed lines keep their height too, but on a page 640 px wide or less the connection's row, which every card has, still wraps and makes the card taller. Page zoom at 200 % on a 1280 or 640 px wide screen is a page 640 or 320 px wide, which the measurements cover.
- A new text on the mail's line on the way to delivered is no longer than "Email sent to" and ends with the address, or the cards jump. `apps/web/src/i18n/messages.test.ts` checks both.
