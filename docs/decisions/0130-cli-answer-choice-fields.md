# 0130: `fidant submit` answers a choice field

- Status: Accepted
- Date: 2026-12-10
- Linear: FID-782
- Features: cli, request

This record amends 0001 (`0001-e2e-tests-and-leak-model.md`), 0041 (`0041-send-from-the-command-line.md`), 0046 (`0046-command-signaling-name-and-type.md`), 0057 (`0057-command-exit-codes.md`), 0080 (`0080-add-a-recipient-without-the-menu.md`), 0105 (`0105-request-and-submit.md`), 0107 (`0107-request-forms.md`), 0109 (`0109-request-bundles.md`), 0115 (`0115-request-choice-fields.md`), 0116 (`0116-group-links-collect-files.md`) and 0129 (`0129-cli-submit-several-fields.md`): read the points of theirs that "Replacements" below lists with those replacements, from FID-782's merge.

It changes what counts as a leak: a pick may appear on the sender's command line and terminal (see "Where a pick may appear"). So it adds an entry to "File content, names, metadata and keys" in `docs/invariant-exceptions.md` and joins the records that "What counts as a leak" there lists.

## Context

- A choice field has a label, 1 to 50 options and `multi`, which says whether several may be picked (0115 point 1). Its answer is a text: the picked options' own texts, one per line, in the form's order, which `isChoiceAnswer` in `packages/transfer/src/form.ts` checks (0115 points 5 and 6).
- `fidant submit` fills a form's file and text fields, and refuses a form with a choice field with exit 21 (0129 points 1 and 2).
- The CLI learns the fields and their options from FORM, once the requester's page has connected. 0129 has rules for a person who types after that: early keys, `--wait`, a dropped connection, signals and group links (points 4 and 7).
- A pick is what the sender sends, so it is content, 0001's class C, like a text field's answer. An option is the requester's own text, which 0115 point 10 holds to a label's rule (0107 point 13): on the CLI's stderr only when that is a terminal.
- A command line stays in the shell's history and, while the CLI runs, in the process list, where other users of the machine can read it. That is why 0054 takes no secret from an argument. 0041 allows content nowhere but in the CLI's memory and the encrypted transfer.

## Options considered

### What the flag takes

| Option                                             | For                                                                                     | Against                                                                                                                                |
| -------------------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| A. `--pick` with the option's exact text, in order | A pick that the form no longer has is refused. The same order rule as the files (0129). | Longer to type. Two fields with the same option can still be swapped.                                                                  |
| B. The option's number                             | Short.                                                                                  | Once the requester reorders the options, the number is a wrong but valid answer, and nothing notices. The command line still shows it. |
| C. `<label>=<option>`                              | Can't be swapped between fields.                                                        | Labels on the command line too, two fields may have the same label, and a label may hold a `=`. 0129 turned `<label>=<file>` down too. |

### When the CLI asks

| Option                                       | For                                                                            | Against                                                                                           |
| -------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| D. Whenever a person is there, with no flag  | The person needn't know the form, and a pick stays out of the shell's history. | A script that inherits a terminal can wait at the question.                                       |
| E. Only with a flag, as `--secret` for texts | The run says up front that a person answers.                                   | A run without the flag is refused once, only to be told to add it.                                |
| F. Never: `--pick` only                      | Nothing to build after FORM.                                                   | The person must open the link in a browser to read the options, and every pick is in the history. |

## Decision

Options A and D.

1. **The flag.** `fidant submit` takes `--pick <answer>`, once per choice field, in the form's order. The value is the exact text of an option. Several picks in one field go in one `--pick`, one option per line, in any order, and the CLI sends them in the form's order. `--pick` with `fidant send` (bare `fidant` too), `fidant browser` or `fidant request` exits 2.
2. **What fits.** A form is sent when its files and texts fit as 0129 point 1 says and its choice fields get either one fitting `--pick` each, or, with no `--pick` at all, an answer to each question (point 4). With `--pick`, no pick is ever asked for. The answers are one bundle in the form's order. A lone choice goes in one padded CHUNK, so its size doesn't tell the pick (0115 point 5).
3. **What doesn't.** A wrong number of `--pick`s, an empty, unknown or repeated option, or two options where one may be picked sends nothing and exits 21, before anything is asked. The message gives kinds, counts, which `--pick` it is by its position, and the reason. It gives no label, no option and no part of the value. A form with a choice field, no `--pick` and nobody to ask exits 21 too, and the message names `--pick`.
4. **The question.** With no `--pick`, the CLI asks when stdin and stderr are terminals, it runs in the terminal's foreground (0080) and `-y` isn't given. It shows the field's label and its options as a numbered list, through `printable`, and takes the number of one option, or several numbers where several may be picked. It echoes digits, spaces and commas and takes no other character. An entry that doesn't fit is explained and asked for again. Questions and text prompts come after FORM, after any refusal, in the form's order.
5. **Why it asks with no flag, when 0129 turned that down for texts.** 0129 kept `--secret` for two reasons. The rule that no error names a file beside `--secret` hangs on the flag, and a script that inherits a terminal would hang at the prompt. A pick has no such rule without `--pick`, where nothing on the command line can be one. A form with a choice field was always refused before, so no script that works today starts to wait. `-y`, a background job, and a run without a terminal on stdin and stderr are never asked. What is left is a script in the foreground of a terminal: it waits, since `--wait` is off while the question is open, and `-y` is how it says that nobody answers.
6. **0129's rules hold for a question as for a text prompt.** Its points 4 and 7 cover early keys, status lines, `--wait`, a dropped connection, a changed form, Ctrl-C, Ctrl-D, signals and a group link, which is let go while anything is asked and held when nothing is. A question that is drawn again shows the digits typed so far.
7. **No file, no `--secret` and no `--pick`.** The run goes on when the CLI could ask (point 4), and otherwise exits 2 before any request, as today.
8. **`--secret` doesn't change.** Text fields still need it, with `--pick` or a question beside it. A pipe still fills one text. It holds stdin, so the picks then need `--pick`. `-y` turns off the questions about picks only.
9. **Nothing on the command line is repeated beside `--pick`.** `--pick Soup and salad`, without quotes, makes files of `and` and `salad`. So, as with `--secret`, no error names a file given beside `--pick`, and none shows a flag or a flag's value that the CLI doesn't understand there.
10. **Progress.** The CLI shows no progress and no size when the answer holds a text or a pick, since the size would narrow the pick down. A form of files only keeps its progress.
11. **The version.** `apps/cli` goes to 0.18.0, since 0.17.0 is on `main`. No frame, signaling message or link format changes, so `FRAME_VERSION` stays 6 and `MINIMUM_CLI` doesn't move.
12. **The gap.** FID-782 leaves `OTHER_GAPS` in `apps/cli/src/parity.ts`. That `fidant request` can't ask for a choice moves to FID-759's entry.

### Where a pick may appear

Nothing new goes to our servers, a relay or the CDN. A pick may appear in two new places, both by what the sender does:

- **On the command line, with `--pick`.** The pick is in the shell's history and, while the CLI runs, in the process list. When a CI job or an AI agent runs the command, it is also where that keeps the command: the job's definition, input or variable, the agent's transcript, and any log that prints the command. The CI provider or the agent's host can read it there.
- **On the terminal, with a question.** The options and the numbers typed are on the screen, in the scrollback and in any recording of the terminal, and together they show the pick.

The CLI itself writes a pick, an option or a label to no log, and to stderr only when that is a terminal. There it writes the options and the typed numbers, and never the value of a `--pick`. That a `--pick` didn't fit, its position and the reason may go to any stderr (point 3), and the exit code says as much.

### Replacements

| Record | Where it says                                                                                                                                                                                                       | Read                                                                                                                                                                                           |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0001   | Class C: "the plaintext bytes. Allowed nowhere outside the sender's and recipients' browsers."                                                                                                                      | As 0032, 0041 and 0043 read it, and also except the picks that answer a request's choice fields with `fidant submit`, in the places that "Where a pick may appear" lists (0130). Nowhere else. |
| 0041   | **C, content**, as 0063 replaced it and 0106 widened it: "Also in the memory of the `fidant` process on the machine the sender runs it on, which reads the file from disk"                                          | The same, and a pick may also appear where 0130's "Where a pick may appear" lists.                                                                                                             |
| 0041   | "Neither may appear anywhere else", as 0043 reads it: "except where the class C and K rows above allow them: never in the server, a relay, a log, the command's own status lines on stderr"                         | The same, and also except a pick where 0130's "Where a pick may appear" lists.                                                                                                                 |
| 0046   | "the command line in shell history and, while it runs, in the process list, which other users of the machine can read, holds the file's path, every `--to` name, the `--from` name and the `--signaling` server"    | With `fidant submit`, also each `--pick` and its value (point 1).                                                                                                                              |
| 0057   | The table's row for 2, as 0129 reads it for `fidant submit`: "no file and no `--secret` still exits 2"                                                                                                              | No file, no `--secret` and no `--pick` exits 2 only when the CLI can't ask (point 7). `--pick` with any other command exits 2 (point 1).                                                       |
| 0080   | Decision: "In every other run it never touches stdin beyond reading a secret, as before."                                                                                                                           | `fidant submit` also reads the answers to its questions there, under the same terminal and foreground rules (point 4).                                                                         |
| 0105   | "The CLI", as 0129 reads it: "`fidant submit <request link> [<file>...] [--secret]`, with at least one of the two"                                                                                                  | `fidant submit <request link> [<file>...] [--secret] [--pick <answer>]...`, with at least one of the three unless the CLI can ask (point 7).                                                   |
| 0107   | Point 12, as 0115 and 0129 read it: "A form of file and text fields that matches the files and texts given is sent"                                                                                                 | A form of file, text and choice fields that matches the files, texts and picks given or asked for is sent (points 2 and 4).                                                                    |
| 0109   | Point 10, as 0129 reads it: "It answers a form of several file and text fields"                                                                                                                                     | It answers a form of several fields of any kind (point 2).                                                                                                                                     |
| 0115   | Point 8: "`fidant submit` refuses a form with a choice field, sends nothing, says to open the request link in a browser and exits 21", and "`apps/cli/src/parity.ts` lists both in `OTHER_GAPS`, closed by FID-782" | It answers a choice field, and refuses only what doesn't fit (points 2 and 3). The other gap, that `fidant request` can't ask for one, is FID-759's (point 12).                                |
| 0115   | Point 10: an option "travels only where 0107 point 13 puts labels"                                                                                                                                                  | The same, and an option that is picked also where a pick may appear (0130).                                                                                                                    |
| 0116   | Point 7, as 0129 reads it: "It answers a group form of several file and text fields"                                                                                                                                | It answers a group form of several fields of any kind, with the same cap on its files (point 2).                                                                                               |
| 0129   | Point 1: "the texts match: none without `--secret`, one for a pipe, one or more for prompts"                                                                                                                        | The same, and the picks match (point 2).                                                                                                                                                       |
| 0129   | Point 2: "any form with a choice field until FID-782"                                                                                                                                                               | That condition is gone. A form whose picks don't fit is refused as point 3 says.                                                                                                               |
| 0129   | Point 4: "When stdin is a terminal, the CLI asks after FORM, once per text field in the form's order"                                                                                                               | The same, with the questions about choice fields in their places in that order (point 4).                                                                                                      |
| 0129   | Point 6: the CLI prints "each field's label and kind once"                                                                                                                                                          | The same, and a question also shows its field's options (point 4).                                                                                                                             |
| 0129   | Point 7: "While a prompt is open", and "With nothing to type it sends at once"                                                                                                                                      | A question counts as a prompt, and its answer as something to type (point 6).                                                                                                                  |

## Consequences

- One command can answer any form the submit page can, up to 10 fields. A script can answer one with any number of files and picks and at most one text.
- A pick can be private, such as a diet or a diagnosis. Someone who wants no pick in the shell's history or the process list leaves `--pick` out and answers the question, and someone who wants none in the scrollback uses the submit page. `--help` and `/how/cli` say where `--pick` leaves the pick.
- A script must know the options' exact texts. It breaks when the requester changes the wording, with exit 21 and nothing sent.
- Two choice fields with the same option, such as two yes or no questions, can be answered in the wrong order, and the CLI can't tell. The same goes for two files (0129).
- `fidant submit <request link>` with a forgotten file exited 2 at once. On a terminal it now connects first, and exits 21 if the form asks for more than picks.
- A refused `--pick` isn't explained beyond its position and the reason, even on a terminal. Running again without `--pick` shows the options there.
- Beside other items, a pick changes the total size that the network sees, as from the submit page (0115 point 5).
- Released CLIs keep working, and still refuse a form with a choice field.
- Not measured: how a question looks in terminals other than the pseudo-terminal the end-to-end test uses, how a list of 50 options reads in a short window, and whether a connection stays open through a NAT or the relay while someone decides. 0129 left that last one open too, and point 6 keeps the answers if the connection drops.
- FID-782's pull request updates `docs/how-fidant-works.md`, `/how/cli`, the `technical` text, `docs/features.md` and the submit page, which names `fidant submit` for any form with at most one text.
- Follow-up: FID-759 lets `fidant request` ask for a choice.
