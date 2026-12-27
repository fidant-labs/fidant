# 0223: Keep and show what arrived when the receipt can't go out

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-768
- Features: send, request, recovery

This record amends 0174 (`0174-stream-a-form-into-a-folder.md`), which stays Accepted. Read it with the row under "Replacements". It merges as Proposed, with the code it describes, and a later pull request sets it to Accepted once the owner has agreed to it.

## Context

- The recipient checks END's checksum over the whole bundle, finishes the files (`sink.close()`) and only then sends RECEIPT, so a sender never hears "delivered" of a file that couldn't be saved (`packages/transfer/src/receive-file.ts`).
- The connection can be lost in between, also while the browser is still finishing a file. Then everything has arrived, checked, but RECEIPT can't go out. How often that happens, and how long browsers take to finish a large file, isn't measured.
- What the receive page does then, before this record, in each place it puts what arrives:

| Where it goes                                                                             | What is left                                     | What the page says                                                                                     |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| The save dialog's file (Chromium)                                                         | The complete file, where the recipient chose     | "The connection to the sender was lost. Try again. The download continues where it stopped if it can." |
| A picked folder (Chromium)                                                                | Every file, complete (0174)                      | The same                                                                                               |
| Memory: a file in other browsers, and every reply the request page takes by itself (0121) | Nothing: the page drops it, complete and checked | The same                                                                                               |
| Memory: a secret                                                                          | Nothing                                          | "The secret wasn't shown. Try again to make sure you get it."                                          |
| A group request's submission                                                              | Nothing. The card goes on collecting             | Nothing                                                                                                |

- So the page offers a retry beside a complete file, and its text is wrong: nothing is kept to continue. The retry sends everything again, and into the same folder it makes `name (1).ext`.
- The sender's page says that the transfer was interrupted, and its link can be opened again. That is right for what the sender knows.
- `fidant request` and `fidant receive` remove the files instead. Their exit code tells a script whether the files are there, and they promise to leave nothing behind on any end but saved.
- A RECEIPT that did go out can be lost on its way as well. The recipient's page can't see that, and shows the file as received. So "received here, unknown to the sender" is already possible.

## Options considered

| Option                                                                      | For                                                                                             | Against                                                                                                                                                                            |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Leave it                                                                 | No change.                                                                                      | The page asks a person who has the whole file to fetch it again, and throws away a whole file it holds in memory.                                                                  |
| B. Remove the file, as the CLI does                                         | One rule for both. The two sides agree that nothing was delivered.                              | Deletes a checked file from where a person chose to save it, just because a message to someone else failed. Browsers without `remove()` can't do it.                               |
| C. Keep it, and show it as received with a line that the sender wasn't told | True on both sides. Nothing is sent twice.                                                      | The sender's page still says it was interrupted, and its link stays usable until the sender removes it. The recipient has to tell them.                                            |
| D. C, and the page connects again only to send RECEIPT                      | The sender hears it too. The frames allow it: ACCEPT with an offset at the end brings only END. | A new kind of attempt that keeps a finished verifier, for a short window, and it works only while the sender's page is still there. C's line is needed anyway until it has worked. |
| E. Send RECEIPT before finishing the files                                  | The window closes.                                                                              | The sender hears "delivered" of a file that a full disk can still lose.                                                                                                            |

## Decision

Option C.

1. **What counts as received.** Once END's checksum has matched and the files are finished, the receive page and a one-person request show what arrived as received, whether or not RECEIPT went out. That holds for a file in the save dialog's place, files in a folder, files in memory with their Download, and secrets.
2. **What the page says.** When RECEIPT couldn't go out, a line under what arrived says that the sender hasn't been told, that their page may say that the transfer was interrupted, and that the recipient should let them know. There is no Try again.
3. **While a file is being finished.** A connection that is lost in that time ends nothing. The page goes on showing the transfer until the file is finished, and only then says how it went. A file that can't be finished then ends as a lost connection with Try again, as before.
4. **A group request doesn't change.** A submission whose RECEIPT couldn't go out isn't listed. Its sender is asked to submit again, so listing it could show the same answer twice, and it would count towards the link's limit (0138). It loses no file that anyone chose to save.
5. **The CLI doesn't change.** It removes the files and says so with its exit code. A person at the page can read a line and call the sender. A script reads an exit code, and "saved" there means that the sender was told too.
6. **Not now: D.** Connecting again only for RECEIPT is worth an issue if people meet this line in practice.

### Replacements

| Record | Where it says                                                                                                                                                                                                                                                  | Read                                                                                                                   |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 0174   | Consequences: "When the connection drops after the files are finished but before RECEIPT is sent, the files stay in the folder and the sender hears that the transfer was interrupted, as on `/r/` before. A new try into the same folder saves "(1)" copies." | The files stay, the page shows them as received and says that the sender wasn't told, and it offers no new try (0223). |

## Consequences

- The recipient has what was sent while the sender's page says that it was interrupted. The sender's link stays usable until they remove it or close their page, so anyone else with the link could still open it. That was so before, and the new line asks the recipient to tell them.
- A modified recipient's page could always take a file and send no RECEIPT, so the sender's side promises nothing new and nothing less.
- When RECEIPT went out but was lost on its way, the page can't know, and shows no line.
- A person who wants the file once more, such as after closing the tab, can open the link again while the sender's page is there.
- Nothing new is sent, stored or logged, so the leak model doesn't change.
