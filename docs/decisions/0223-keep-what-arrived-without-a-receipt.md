# 0223: Keep and show what arrived when the receipt can't go out

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-768
- Features: send, request, recovery

This record amends 0050 (`0050-command-recovers-on-a-new-attempt.md`), 0063 (`0063-send-from-ci.md`) and 0174 (`0174-stream-a-form-into-a-folder.md`), which stay Accepted. Read them with the rows under "Replacements". It merges as Proposed, with the code it describes, and a later pull request sets it to Accepted once the owner has agreed to it.

## Context

- The recipient checks END's checksum over the whole bundle, finishes the files (`sink.close()`) and only then sends RECEIPT, so a sender never hears "delivered" of a file that couldn't be saved (`packages/transfer/src/receive-file.ts`).
- The connection can be lost in between, also while the browser is still finishing a file. Then everything has arrived, checked, but RECEIPT can't go out. How often that happens, and how long browsers take to finish a large file, isn't measured.
- What the receive page does then, before this record, in each place it puts what arrives, with a page as sender. With the CLI as sender and no safety number, the CLI refuses with `turn`, and the page joins again by itself and takes everything once more (0050):

| Where it goes                                                                             | What is left                                     | What the page says                                                                                     |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| The save dialog's file (Chromium)                                                         | The complete file, where the recipient chose     | "The connection to the sender was lost. Try again. The download continues where it stopped if it can." |
| A picked folder (Chromium)                                                                | Every file, complete (0174)                      | The same                                                                                               |
| Memory: a file in other browsers, and every reply the request page takes by itself (0121) | Nothing: the page drops it, complete and checked | The same                                                                                               |
| Memory: a secret                                                                          | Nothing                                          | "The secret wasn't shown. Try again to make sure you get it."                                          |
| A group request's submission                                                              | Nothing. The card goes on collecting             | Nothing                                                                                                |

- So the page offers a retry beside a complete file, and its text is wrong: nothing is kept to continue. The retry sends everything again, and into the same folder it makes `name (1).ext`.
- What the sender sees, before this record:
  - On a send link, its page says that the transfer was interrupted and that the link can be opened again. That is right for what the sender knows.
  - On a one-person request, the submit page says that it is tried again when the requester's page reconnects, and keeps hosting the link. That happened when the requester pressed Try again.
  - `fidant submit`, and `fidant send` without the menu, print nothing at the drop and wait for `--wait`, 2 minutes for a submission and 10 for a send link by default. Then they say "Nobody took the file in time." and exit 124.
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
2. **What the page says.** When RECEIPT couldn't go out, a line under what arrived says that the sender hasn't been told, that their page may say that the transfer was interrupted, and that the recipient should let them know. There is no Try again. A screen reader hears the line with the heading, and on a request in the card's status. A lone secret that the browser then can't read is the exception: its link still works, so it ends with Try again.
3. **While a file is being finished.** A connection that is lost in that time ends nothing. The page goes on showing the transfer until the file is finished, and only then says how it went. A file that can't be finished then ends as a lost connection with Try again, or joins again after a `turn`, as before.
4. **A group request doesn't change.** A submission whose RECEIPT couldn't go out isn't listed. Its sender is asked to submit again, so listing it could show the same answer twice, and it would count towards the link's limit (0138). It loses no file that anyone chose to save.
5. **The CLI as recipient doesn't change.** It removes the files and says so with its exit code. A person at the page can read a line and call the sender. A script reads an exit code, and "saved" there means that the sender was told too.
6. **What the sender is told.** A one-person request's page is done after point 1, so nothing on its side connects again. The submit page says that the transfer was interrupted, that it may have arrived, to ask before sending it again, and that it is tried again if the requester's page connects again. It goes on hosting until its user removes the submission or closes the page. When `--wait` runs out after a connection was lost while the file was on its way, the CLI as sender says that it may have arrived and to ask first. The exit code stays 124, and this comes before the taken rule of 0063, whose text says that nothing was sent.
7. **Not now: D.** Connecting again only for RECEIPT is worth an issue if people meet this line in practice.

### Replacements

| Record | Where it says                                                                                                                                                                                                                                                  | Read                                                                                                                                                                 |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0050   | The recipient's page: "On `refused` with `turn` once its channel is open, without the safety number, and while fewer than `MAX_TURN_RESTARTS` (4) attempts were started this way since the last click, the page joins again."                                  | The same until END's checksum has matched. After that the page finishes the files and shows them as received, and joins again only if they can't be finished (0223). |
| 0063   | The taken rule: "When `--wait` runs out and the server refused the host within the last 2 × `REHOST_AFTER_MS`, the run ends as taken", and "Otherwise it ends with exit 124, 'Nobody took the file in time.'"                                                  | The same unless a connection was lost while the file was on its way. Then the run ends with exit 124 and says that it may have arrived (0223).                       |
| 0174   | Consequences: "When the connection drops after the files are finished but before RECEIPT is sent, the files stay in the folder and the sender hears that the transfer was interrupted, as on `/r/` before. A new try into the same folder saves "(1)" copies." | The files stay, the page shows them as received and says that the sender wasn't told, and it offers no new try (0223).                                               |

## Consequences

- The recipient has what was sent while the sender's page says that it was interrupted. A send link stays usable until its sender removes it or closes their page, so anyone else with the link could still open it. That was so before, and the new line asks the recipient to tell them. A one-person request is done, and its link takes nothing more.
- A modified recipient's page could always take a file and send no RECEIPT, so the sender's side promises nothing new and nothing less.
- When RECEIPT went out but was lost on its way, the page can't know, and shows no line.
- A person who wants the file once more, such as after closing the tab, can open a send link again while the sender's page is there, or make a new request.
- A file whose finishing never ends, such as on a network disk that is gone, leaves the page with a full bar, also when the connection is lost meanwhile. Only closing the tab ends it. Before this record the lost connection ended it. A time limit could call a slow disk a failure, so there is none.
- Nothing new leaves the device, and nothing new is logged, so the leak model doesn't change. A whole file that the page used to drop from its memory now stays there until the tab closes, as after any delivery.
