# 0244: The sender's page and the CLI's menu say that a send may have arrived

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-1045
- Features: send, cli, recovery

This record amends 0223 (`0223-keep-what-arrived-without-a-receipt.md`) and 0242 (`0242-keep-the-mismatch-warning.md`), both Proposed: read them with "Replacements" below, from this record's merge. It changes nothing in what counts as a leak, and no message, frame or log line.

## Context

- When a recipient has everything and the connection ends before RECEIPT reaches the sender, the recipient reads that the download is complete. The sender's card said only "The transfer through Anna's link was interrupted. The link can be opened again to retry." That happened every time in 6 tries with a lost receipt, 5 with a page as recipient and 1 with `fidant receive`.
- The next join took even that away. Someone who opened the link again and left put the card back to "Waiting for Anna's link to be opened", as if nothing had been sent (4 of 4).
- The CLI's menu did the same, and its summary after closing (2 of 2).
- `fidant send` without the menu, and `fidant submit`, said that it may have arrived only when `--wait` ended the run. When a later try ended it, they gave only that try's end: "The recipient declined the file.", "Run fidant submit again to retry.", or "Nothing was sent", which was false.
- So the sender could send everything again, or tell the recipient that it failed, without a hint that it may have arrived. The link still works too, so whoever has it can receive it once more.
- 0223 accepted "interrupted" on the send page as "right for what the sender knows". But the sender's side knows more: that everything had gone out (`endSent`). 0223 point 6 let the submit page and the CLI say so. In the CLI only the runs without the menu did. No later record, and not 0110 (one send page), weighed what the send page forgets at the next join.

## Options considered

| Option                                                                                                       | For                                                                             | Against                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Leave it (0223)                                                                                           | No change.                                                                      | The page knows that it may have arrived and doesn't say it.                                                                                  |
| B. Word the "interrupted" status differently                                                                 | No new line.                                                                    | The next join clears it.                                                                                                                     |
| C. A line of its own that stays until a receipt comes or the link is removed, as on the submit page (chosen) | The state is there already (`unconfirmed` and `retried`), and so are the words. | One more line on the card.                                                                                                                   |
| D. End the link when a receipt is lost                                                                       | Nobody can receive it twice.                                                    | A recipient who didn't get it all needs a new link, and a receipt that was lost on its way looks the same as a file that never was finished. |

## Decision

Option C, on the send page and in the CLI's menu.

1. **What it says.** "What you sent may have arrived, so ask Anna before you send it again." From the next try on, "An earlier try may have arrived, so ask Anna before you send it again." On a link for a Slack channel it says to ask in that channel once Slack took the post of that link, and before that to ask the person the link is for (0253). It doesn't say that everything was sent: END was handed to the browser, which may still have held the last part when the connection ended.
2. **What sets and ends it.** It is set when a connection is lost after END had gone out. A receipt or removing the link ends it. Another join, a decline, a lost server or five failed checks don't.
3. **Where it stands.** On the card on a line of its own over the status, plain, not red, because nothing may be wrong. In the menu under the recipient's row, and in the summary after it closes. The status beside it is "The transfer through Anna's link was interrupted at the end. If it didn't arrive, the link can be opened again.", and the menu's row "interrupted at the end; the link still works". Neither is red, and the step bar isn't either, so the two lines ask for the same thing: ask first. "Interrupted" is the word that the recipient's page tells them to expect (0223 point 2). A later try that is interrupted says so without "at the end", because the page keeps only that some try got that far. After a number that differed, the card says "If it didn't arrive, ask them to press Try again". Waiting then says that the link waits to be opened "again".
4. **One plain line.** 0242's line about a check that was cut off gives way to this one: this one asks the sender to do something, and the cut-off check is in the activity log on the page. The red warning that a number was marked as different stands above it and gives way to nothing, because it is about who is at the other end.
5. **The counts.** "0 of 1 delivered" counts receipts, so the page's bar and the menu's count add how many may have arrived: "0 of 1 delivered, 1 may have arrived". A screen reader hears the bar's count without the addition, because the card says it at the same moment. The progress of a try that was lost still goes back to nothing. The browser notification at a delivery still counts receipts alone ("1 of 2 links have delivered what you sent"): the system keeps it outside the page, so it gets no new word.
6. **Without the menu.** `fidant send` and `fidant submit` end every line but a delivery's and a closed link's with "An earlier try may have arrived, so ask them before you send it again." once a try was lost like that, whatever ended the run. The line then doesn't say that nothing was sent, or to run it again. A signal prints no end line, so "What you sent may have arrived, so ask them before you send it again." stands alone, also when the signal cut off a try that waited only for its receipt. The menu's summary counts such a try too. The line that a file changed leaves out its advice to run the CLI again when a try may have arrived. When `--wait` ran out, the line is 0223's. A closed link's line says already that nothing was confirmed (0227).
7. **Exit codes** don't change. The menu exits 1 when a recipient isn't delivered to. Without the menu the code is that of the last try, such as 20 for a decline and 21 for a failure, and 124 when `--wait` ran out. So a script that must not send twice reads stderr, as 0223 says for 124.

### Replacements

| Record | Where it says                                                                                                                                              | Read                                                                                                                                                                    |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0223   | Context: "On a send link, its page says that the transfer was interrupted and that the link can be opened again. That is right for what the sender knows." | When END had gone out, the page also says that what was sent may have arrived and to ask first, until a receipt comes (0244).                                           |
| 0223   | Point 6: "the CLI as sender says that it may have arrived and to ask first" when `--wait` runs out                                                         | The menu, which has no `--wait`, says it at once and in its summary. The runs without the menu say it at any other end too, but a delivery's or a closed link's (0244). |
| 0242   | Point 7, about the line on a check that is cut off: "It stays and ends as the warning does (point 2)."                                                     | It isn't shown while the card says that what was sent may have arrived (0244).                                                                                          |

## Consequences

- The sender knows to ask before sending again, also after coming back to the screen later.
- The line can be about a delivery that never arrived whole: only the recipient can say. That is common for a small file, which the page hands to the browser at once: any drop after the recipient accepts it then counts as lost at the end, also when the recipient presses Stop or their disk is full. So the recipient's page no longer says after Stop that the sender sees it, and asks them to let the sender know.
- Whoever has the link can bring about the line by taking everything and sending no receipt. That was so on the submit page before, and it claims no more than "may".
- Someone who took everything and then ends a later check early can replace the line about that check with this one. The sender confirmed a number before anything was sent, and the activity log has both.
- After Remove, or once the page is closed, nothing says it any more.
- Checks: `sender-state.test.ts` in `packages/transfer/src`, `menu-view.test.ts` in `apps/cli/src`, `send-command.test.ts` there, `count-text.test.ts` in `apps/web/src/pages/send`, `submit-status.test.ts` in `apps/web/src/pages/submit`, and `interruptions.spec.ts` ("a send whose receipt was lost says that it may have arrived, through later tries until a receipt comes").
