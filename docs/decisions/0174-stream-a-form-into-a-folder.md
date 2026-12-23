# 0174: Stream a form of several fields into a picked folder

- Status: Accepted
- Date: 2026-12-23
- Linear: FID-783
- Features: request, send

This record amends 0109 (`0109-request-bundles.md`), 0111 (`0111-every-send-a-bundle.md`), 0114 (`0114-every-transfer-a-bundle.md`), 0115 (`0115-request-choice-fields.md`) and 0121 (`0121-take-one-person-answers-unasked.md`): read the points of them that "Replacements" below lists with those replacements, from FID-783's merge. It is about one-person request links. A group link keeps every rule it has. No frame, message, link or log field changes, and nothing in what counts as a leak.

## Context

- The page takes an answer of at most `maxGroupBundleBytes(fields)`, 32 MiB of files and room for texts, into memory without a click (0121). A larger one waits for Receive.
- A larger answer to one field streams to disk (0114 point 4). One to several fields went whole into the tab's memory, where the page checked it once all of it had arrived (0109 points 4 and 6). A large file could crash the tab, and a wrong answer was refused only after its last byte.
- On `/r/`, two or more files go into a folder the recipient picks, a lone file to the save dialog and a secret to memory. `BundleSink` checks the bundle's list of items before it opens any file.
- `fidant request` already streams several fields into a folder, checks the list first, and keeps all the files or none (0134).
- A browser opens a folder picker only on a click, and the requester can be away when an answer arrives.
- A choice's answer is a text in the bundle, at its field's place. Whether the pick is one of the options shows only when that text arrives, which can be after a file.

## Options considered

When the folder is picked:

| Option                                                 | For                                                                  | Against                                                                                           |
| ------------------------------------------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| A. On Receive, as `/r/` does (chosen)                  | One mechanism. The click exists, and only a large answer asks at all | A sender with a large answer waits until the requester is back, as before                         |
| B. When the link is made                               | A large answer needs no click later                                  | Asks everyone for a folder, for answers that mostly fit in memory, before anyone knows the sender |
| C. On Receive, with every file kept in memory until it | Nothing waits for the requester                                      | The memory problem this record is to solve                                                        |

Where the answer is checked against the form:

| Option                                                   | For                                                                     | Against                                         |
| -------------------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------- |
| A. In `BundleSink`, which gets the form (chosen)         | One check, in the shared core, before any file is made, with unit tests | `BundleSink` knows about forms                  |
| B. In the page, when `BundleSink` opens the items' sinks | `BundleSink` stays as it is                                             | It refuses two texts before the page sees them  |
| C. After the last byte, as before                        | No change                                                               | The files are closed by then, so they'd be kept |

A choice whose text arrives after a file:

| Option                                                                 | For                                        | Against                                                                          |
| ---------------------------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------- |
| A. Check it when it arrives, with every file still unfinished (chosen) | No change in what senders send             | The file's bytes were written to the browser's unfinished file, which is removed |
| B. Senders put the texts first                                         | Every pick is checked before a file's byte | Changes the bundle's order, which every released CLI and open page relies on     |

## Decision

1. **Where a larger answer goes.** On a one-person link, Receive streams an answer to a form of several fields as `/r/` does: two or more files into a folder the requester picks, a lone file to the save dialog, texts and choices to memory. The names, a closed picker, a name already in the folder, Stop and a lost connection work as on `/r/` (0111 point 1, FID-774). In a browser without these pickers the files go to memory, with the warning over 256 MiB and a Download button each, as before.
2. **The offer says so.** When a folder will be asked for, the offer says under Receive that the reply is large and that the browser asks for a folder.
3. **The check.** `BundleSink` takes the form (`fields`). It refuses a list of items that doesn't answer it (`entriesAnswer`, and sizes that don't add up) before the picker opens. It checks each choice as soon as its text is in, and closes no file before END's checksum matched. Either refusal is a `mismatch`: no RECEIPT, no file left where the browser can remove it, and the pin clears (0109 point 7). A form of one field gets the same check, so a list that can't be read is now a `mismatch` there too.
4. **All files or none.** If one file can't be finished, for example on a full disk, the page removes the others too, as `fidant request` does (0134 point 4). This holds on `/r/` as well.
5. **Texts** never go to the folder. They show on the page, under their labels.
6. **Answers the page takes by itself** (0121) still go to memory, and are checked the same way.
7. **Group links** still collect in memory (0116, 0122).

### Replacements

| Record | Where it says                                                                                                                                            | Read                                                                                                                                                             |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0109   | Point 4, as 0114 amends it: a form of several fields is checked with `readBundle` through `receiveFile`'s `check`                                        | Only a group's. A one-person answer is checked by `BundleSink` as it streams (points 3 and 6)                                                                    |
| 0109   | Point 6, as 0121 amends it: Receive takes a larger bundle "into memory (`BlobSink`), with or without a save picker"                                      | It streams as on `/r/` (point 1)                                                                                                                                 |
| 0109   | "Consequences": "A form of several fields holds the whole answer in the requester's tab memory", and "A bundle is received in full before it is checked" | Only an answer the page takes by itself, a group's, and one in a browser without the pickers. The list of items is checked before anything else (points 1 and 3) |
| 0111   | Point 4: `BundleSink` ends every bundle that breaks a rule as invalid                                                                                    | With a request's form, as a `mismatch` (point 3)                                                                                                                 |
| 0114   | Point 5: "A form of several fields, and a group request, stay in memory"                                                                                 | A group request does. A form of several fields streams (point 1)                                                                                                 |
| 0114   | "Consequences": "streaming it into a picked folder is FID-783"                                                                                           | Done here                                                                                                                                                        |
| 0121   | Point 1: "`readBundle` and `answersChoices` before RECEIPT"                                                                                              | `BundleSink`'s check, before RECEIPT too (points 3 and 6)                                                                                                        |
| 0121   | Point 5: Receive "streams a file to the save picker or to memory"                                                                                        | Also several files to a folder (point 1)                                                                                                                         |
| 0115   | Point 6: a one-person answer's choices are checked through `receiveFile`'s `check`                                                                       | By `BundleSink`, as each arrives (point 3). A group's are still checked through `check`                                                                          |

## Consequences

- A form of several fields can ask for files larger than the tab's memory in Chrome and Edge on a computer. Firefox and Safari still hold them in memory.
- A wrong answer is refused at its list of items, not after its last byte.
- A wrong pick that comes after a file is refused after that file's bytes. Only a broken or hostile sender sends one.
- The folder holds empty files while the answer arrives. If the tab closes meanwhile, what the browser does with them is not tested, as on `/r/` (FID-322).
- Nothing in the folder says which file answers which field. The page lists that until its card is removed.
- A group link could use a folder too, picked when the link is made: every submission after that arrives without a click. It needs that step, a limit on what strangers may write to the disk unseen, a way to tell the submissions' files apart, and new rules for the memory the link reserves (0122). That is a decision of its own.
