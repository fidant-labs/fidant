# 0134: `fidant request` asks for several files

- Status: Accepted
- Date: 2026-12-10
- Linear: FID-759
- Features: request, recovery, cli

This record amends 0001 (`0001-e2e-tests-and-leak-model.md`), 0106 (`0106-cli-request.md`), 0107 (`0107-request-forms.md`), 0108 (`0108-group-requests.md`), 0109 (`0109-request-bundles.md`), 0114 (`0114-every-transfer-a-bundle.md`), 0116 (`0116-group-links-collect-files.md`), 0119 (`0119-request-form-templates.md`), 0123 (`0123-template-link-group-mode.md`), 0128 (`0128-cli-group-request.md`), 0130 (`0130-cli-answer-choice-fields.md`), 0132 (`0132-cli-request-ask-before-saving.md`), 0133 (`0133-cli-request-continues-a-dropped-file.md`) and 0138 (`0138-group-link-submission-limit.md`): read the points of theirs that "Replacements" below lists with those replacements, from FID-759's merge.

It changes what counts as a leak: a field's label may appear on the requester's command line and in the CLI's own output there (point 9). So it widens the entry on `fidant request` under "File content, names, metadata and keys" in `docs/invariant-exceptions.md`, and joins the records that "What counts as a leak" there lists.

## Context

- The request page builds a form of up to 10 labelled fields, each a file, a text or a choice (0109, 0115). `fidant request` sends a fixed form of one file field labelled `File`, also with `--group` (0107, 0128).
- The answer to any form is one bundle, with one item per field in the form's order (0109, 0114). `BundleSink` (`packages/transfer/src/bundle.ts`) already writes each item to its own sink, and closes the sinks only once the checksum of the whole bundle has matched. The CLI allows it one item.
- The submit page fills any such form. `fidant submit` fills several file fields since 0.17.0 (0129).
- `fidant request` can't receive a text until FID-755.
- A label is 1 to 60 characters. `isLabel` (`packages/transfer/src/form.ts`) refuses control characters, so a label holds no tab and no line break.
- 0107 point 13 lets a label appear in the CLI's output only on stderr, and only when that is a terminal. It was written for `fidant submit`, where the label is another person's text.

## Options considered

### Which fields

| Option                                             | For                                                      | Against                                                      |
| -------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------ |
| A. File fields now, texts and choices later        | The CLI can already receive files. Useful alone.         | Two steps. A form with a text still needs the page.          |
| B. Wait for FID-755, then ship every kind of field | One change to the command line and to the documentation. | Holds back file fields for a text's output, not yet decided. |

### What stdout says

| Option                             | For                                                                                                                     | Against                                                                                            |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| C. `label<TAB>path` per file       | A script sees which file answers which field. The same idea as `name<TAB>link` for `--to` (0070). No label holds a tab. | The label also reaches whatever keeps stdout, such as a CI job's log.                              |
| D. Bare paths, in the form's order | The same lines as today. No label on stdout.                                                                            | A script must count lines. With `--group` it must also know how many lines belong to a submission. |

## Decision

Options A and C. `--file <label>` adds a file field to the form, and stdout says which file answers which field.

```
fidant request --file "Signed contract" --file "ID" inbox
```

1. **The option.** Each `--file` adds one file field, in the order given. The value is a label, not a path. Every field is required (0109). Two fields may have the same label, as on the page. Without `--file`, the form, stdout and stderr are byte for byte what they were. Text and choice fields are FID-834, and template links FID-835.
2. **Checks.** The CLI trims each label, as the page does, and checks it with `isLabel`. A bad label, or more than 10 fields (`MAX_FIELDS`), stops it with exit 2 before any request is made. The message names a bad label by its place, such as "--file 2", and never shows it. Every other command refuses `--file` with exit 2 and "--file is an option of fidant request."
3. **The answer.** The CLI sends the form on every attempt, and takes at most as many items as the form has fields. Once the manifest is in, it checks the number and the kind of the items before it makes any file:

   | The bundle holds                             | Ends as    |
   | -------------------------------------------- | ---------- |
   | At least one item, but fewer than the fields | `mismatch` |
   | One text in place of a file                  | `mismatch` |
   | More items than fields                       | `invalid`  |
   | More than one text (`BundleSink`)            | `invalid`  |

   Each ends with exit 21 and makes no file. With several fields, the message for `mismatch` doesn't say that the reply holds a secret, because an item may be missing instead.
4. **All or nothing.** The CLI makes one file per field, each with `createFileSink` (0106, "Saving"). So two files with the same name become `a.pdf` and `a (1).pdf`. The files count as saved only together, once the bundle's checksum matched. If one can't be made, written or closed, if the checksum is wrong, or on a signal, the CLI removes every file of that answer. With `--group`, a lost connection does the same at once. Without it, the answer continues after a lost connection, in whichever file it stopped, and its files stay in the folder meanwhile, the complete ones included (0133). They are removed once the CLI gives up on it, or when the same sender offers something else instead.
5. **stdout.** Line 1 is the link, as before. With `--file`, also with only one, each saved file then adds the line `<label><TAB><absolute path>`, in the form's order. The label is the trimmed one. No line comes before the checksum matched. The label ends at the first tab, since a folder's name can hold one.
6. **stderr.** With `--file`, the CLI prints one line per file once the manifest is in, `<label>: <name> (<size>)`, in place of "File:" and "Size:". The `from` line follows, once. Progress counts all the files together. After "Checksum matched." comes one "Saved" line per file. Labels go through `printable()`, as names do. When the form has several fields, the lines about a lost connection say "the files": "Trying to continue the files for 2 minutes…" and "The files continue."
7. **The question (0132), `-y` and `--check`.** Their rules don't change. One question covers the whole offer, with the size of the bundle. Before ACCEPT the CLI doesn't know the names or how many files there are, so the question shows neither, and it shows no label. When the form has several fields, the messages say "the files": "Press y to save the files, n to decline them."
8. **With `--group`.** 0128's rules hold for each submission:
   - The cap at the offer is `maxGroupBundleBytes` of the form: 32 MiB for all the submission's files together, and room for the manifest and the fields, about 48 KiB for one field and 344 KiB for ten.
   - Each submission's stdout lines are printed together, so no other submission's line comes between them.
   - The link takes 100 submissions and 512 MiB, as before. The last line, "Saved 4 files.", counts files. With `--file`, the message that the link is full says submissions, not files.
9. **Where a label may appear.** On the machine the requester runs `fidant request` on:
   - in the memory of the `fidant` process
   - on the command line, so in the shell's history, in the process list, where other users of that machine can read it, and in a CI job's definition or an agent's transcript
   - on stdout and stderr once the files are accepted and the manifest is in, whether or not those are a terminal, so also in a CI job's log.

   The label is the requester's own text, and they choose where the command runs. Beyond that machine a label travels only inside FORM, encrypted, to whoever pairs (0107). It never reaches signaling, the server, a relay or the request link. What `fidant submit` may print doesn't change.
10. **Versions.** `apps/cli` gets its next minor version. `MINIMUM_CLI` and `FRAME_VERSION` stay, because no frame, message or link changes.

### Replacements

From FID-759's merge, read these points with these replacements. They are about a run with `--file`. The rows for 0109, 0119 and 0123 hold for every run.

| Record | Where it says                                                                                                                                            | Read                                                                                                                                                                                                                        |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0001   | Class M, as 0106 and 0132 read it: except a file's name and exact size, and the sender's `from`, "in a file that `fidant request` receives"              | The same for each file of the answer. And except the labels given with `--file`, in the places that 0134 point 9 lists.                                                                                                     |
| 0106   | Decision: `fidant request` "receives one file"                                                                                                           | It receives one file per `--file` (0134 point 1).                                                                                                                                                                           |
| 0106   | "stdout": "Two lines at most", and "Line 2, only after a checked file is saved, is the saved file's absolute path", as 0128 reads them for a group       | Line 1 is the link. Each saved file adds one line, its label, a tab and its absolute path (0134 point 5).                                                                                                                   |
| 0106   | "stderr": the offer's name and its size, as 0114 reads them, and `Saved <path>`                                                                          | One line per file with its label, name and size, and one `Saved` line per file (0134 point 6).                                                                                                                              |
| 0106   | "No partial file", as 0114 and 0133 read it: a failure, or giving up after a lost connection, closes the file and removes it                             | It closes and removes every file of that answer, the complete ones included (0134 point 4).                                                                                                                                 |
| 0106   | "Security review", point 9, and "The requester's machine": what stdout and stderr hold                                                                   | They also hold the labels (0134 point 9).                                                                                                                                                                                   |
| 0107   | Point 13: a label is "on the CLI's stderr only when that is a terminal", and "never reaches signaling, the server, a relay, a log or the request link"   | The same for `fidant submit`. A label given to `fidant request --file` may also be where 0134 point 9 says, a CI job's log included. It still never reaches signaling, the server, a relay, their logs or the request link. |
| 0107   | "Consequences": "the CLI prints the label only on a terminal, so it never lands in a CI job's log"                                                       | The same for `fidant submit`. `fidant request --file` prints its own labels anywhere (0134 point 9).                                                                                                                        |
| 0107   | "Consequences": `fidant request` sends "a fixed form of one file field labelled `File`, until FID-759 lets its user compose one"                         | It sends that form without `--file`, and with it one file field per `--file` (0134 point 1).                                                                                                                                |
| 0108   | Point 7, as 0128 reads it: the CLI's group requests "They ask for one file"                                                                              | They ask for one file per `--file` (0134 points 1 and 8). A text is still refused until FID-755.                                                                                                                            |
| 0109   | Point 10: "`fidant request` still sends a fixed one-field form (gap FID-759)", and "Consequences": it "can't ask for one until FID-759"                  | It can ask for several files (0134 point 1). Texts are FID-834.                                                                                                                                                             |
| 0114   | Point 7: "`maxItems` 1", "A text item ends as `mismatch`", and "A bundle of more than one item fails as invalid, exit 21"                                | `maxItems` is the number of fields, and 0134 point 3's table says how a bundle that doesn't fit ends.                                                                                                                       |
| 0116   | Point 7, as 0128 reads it: "with one file per submission until FID-759"                                                                                  | One file per `--file` in each submission (0134 point 8).                                                                                                                                                                    |
| 0119   | Point 11: FID-759 "can take the same JSON later", and "Consequences": "`fidant request` takes no template link until FID-759"                            | FID-835, in both places (0134 point 1).                                                                                                                                                                                     |
| 0123   | "Consequences": "`fidant request` still takes no template link (FID-759)"                                                                                | The same, and the issue is FID-835.                                                                                                                                                                                         |
| 0128   | Point 3: "The form stays one file field", and "composing the form is still FID-759"                                                                      | The form has one file field per `--file` (0134 point 1).                                                                                                                                                                    |
| 0128   | Point 8: "one line per saved file, its absolute path"                                                                                                    | One line per saved file, its label, a tab and its absolute path, with each submission's lines together (0134 points 5 and 8).                                                                                               |
| 0128   | Point 12: an offer over `maxGroupBundleBytes(REQUEST_FORM)`, with "about 48 KiB" of room                                                                 | `maxGroupBundleBytes` of the form made with `--file`, with up to about 344 KiB of room (0134 point 8).                                                                                                                      |
| 0128   | Point 12: "Nothing parks while the saved files and the pairings in flight number 100."                                                                   | Nothing parks while the saved submissions and the pairings in flight number 100, however many files each submission holds (0134 point 8).                                                                                   |
| 0128   | "Consequences": about 512 MiB "in up to 100 files"                                                                                                       | In up to 100 submissions, so up to 1,000 files with ten fields.                                                                                                                                                             |
| 0130   | "Where a pick may appear": "The CLI itself writes a pick, an option or a label to no log, and to stderr only when that is a terminal."                   | The same, except for a label given to `fidant request --file`, which may be where 0134 point 9 says.                                                                                                                        |
| 0132   | Points 3, 4 and 6: "Press y to save the file, n to decline it.", "nobody can accept the file" and "You declined the file"                                | With several fields, the same about "the files" (0134 point 7).                                                                                                                                                             |
| 0132   | Point 5: after `y` it prints "the file's name, its exact size and `from`", then the progress and the path                                                | It prints what 0134 points 5 and 6 say.                                                                                                                                                                                     |
| 0133   | Points 1 and 4: after a lost connection the CLI "keeps the part" and the file continues, or it "removes the part and takes the new offer from the start" | The same for the whole answer: the part is all its files so far, and all of them continue or go together (0134 point 4).                                                                                                    |
| 0133   | Points 3 and 5: the run ends with "no file", and "Every such end removes the file"                                                                       | It removes every file of the answer (0134 point 4).                                                                                                                                                                         |
| 0133   | Point 6: stderr says "once that the file continues", and "the file's name" isn't repeated                                                                | With several fields it says that the files continue. No label or name is repeated (0134 point 6).                                                                                                                           |
| 0133   | Point 9: with `--group`, "the part is removed"                                                                                                           | Every file of that submission is (0134 points 4 and 8).                                                                                                                                                                     |
| 0138   | "Consequences": "`fidant request --group` still takes up to 100 files (FID-843)"                                                                         | It still takes up to 100 submissions, each with one file per `--file`, so up to 1,000 files (0134 point 8).                                                                                                                 |

## Consequences

- One command asks one person, or a group, for several files, and a script reads which file answers which field.
- A label says what was asked for, not what the file holds. The submitter chooses which file goes in which field, and nothing checks it.
- With two equal labels, only the order of the lines tells the files apart.
- A requester who wants no label in a CI log or in another user's process list keeps private details out of the labels, or makes the request on the page.
- A file grows in the folder before it is checked, as before. Only its line on stdout and exit 0 say that all the files are.
- Accepted limit: a CLI killed with SIGKILL, or a machine that loses power, can leave the files of an unfinished answer, as with one file.
- Accepted limit: after a lost connection, the CLI can't tell an answer with the same files swapped between fields from the one that dropped, because both have the same META. It continues it, and the run ends with exit 21 on the checksum, with nothing saved. FID-848 tracks it.
- Accepted limit: a name is free up to `(99)` (0106), so a folder takes 100 files with the same name. With several fields, fewer submissions use them up, whether phones that name every photo `image.jpg` or one hostile sender. Each later submission with that name fails alone (0128 points 5 and 6).
- A `fidant submit` from 0.14.0 to 0.16.x refuses a form of several fields, as it does from the page (0129).
- FID-759's pull request removes its gap from `apps/cli/src/parity.ts` and adds the gap of FID-835. The gap of FID-834 is already there (0130 point 12). It updates `docs/features.md`, `docs/how-fidant-works.md` and the `/how/cli` text. `apps/e2e/tests/request.spec.ts` watches the labels with `leaks.watchText` everywhere but in this CLI's own output.
