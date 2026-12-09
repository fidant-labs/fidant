# 0129: `fidant submit` fills several fields

- Status: Accepted
- Date: 2026-12-09
- Linear: FID-760
- Features: cli, request

This record amends 0054 (`0054-send-a-secret-from-the-command.md`), 0057 (`0057-command-exit-codes.md`), 0062 (`0062-typed-secret-after-the-version-floor.md`), 0063 (`0063-send-from-ci.md`), 0105 (`0105-request-and-submit.md`), 0107 (`0107-request-forms.md`), 0108 (`0108-group-requests.md`), 0109 (`0109-request-bundles.md`) and 0116 (`0116-group-links-collect-files.md`): read the points of theirs that "Replacements" below lists with those replacements, from FID-760's merge. It changes nothing in what counts as a leak (point 9).

## Context

- A request's form has up to 10 required fields, each a file, a text or a choice (0109, 0115). The submit page fills all of them and answers with one bundle, its items in the form's order. `fidant submit` fills one file or one text field and refuses any other form with exit 21 (0107 point 12), a gap in `apps/cli/src/parity.ts`.
- The fields arrive in FORM, after the connection opens (0107 point 4). So the CLI can't name a field until it has hosted the link and the requester's page has paired with it.
- `--secret` reads a pipe to its end, or asks once at a hidden prompt, before it connects (0054, 0062). With a file beside it, `fidant submit` exits 2, since the extra argument could be the secret itself.
- `--wait`, 2 minutes by default for a request (0063), times a sender that is `waiting` or `offered`. An open channel counts as `offered` until the requester accepts, so someone typing at a prompt after FORM would be cut off.
- A group link's card has 4 pairings (0118). The submit page lets go of a group link while its user fills in the form, with `remove` on the sender controller, and hosts it again at Submit (0108 point 5).
- A CI job's stderr is a stored log, so labels are printed only when stderr is a terminal (0107 point 12).

## Options considered

### How the texts are given

| Option                                                                   | For                                                                                                                | Against                                                                                            |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| A. Prompt for every text field on a terminal, with no flag               | Nothing to remember.                                                                                               | A script that inherits a terminal hangs at a prompt nobody expects.                                |
| B. Keep `--secret`: one hidden prompt per text field, or one pipe        | The run says up front that it types texts. The rule that no error names a file beside `--secret` stays tied to it. | A run without the flag is refused once, with a message that names it.                              |
| C. Several texts in one pipe, split by a separator, or a file of answers | A script could fill several texts.                                                                                 | A format to define, and a text that holds the separator is split wrongly. Nobody has asked for it. |

### When the prompts come

| Option                                   | For                                                                                            | Against                                                                                           |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| D. Before the connection, as 0062 has it | No connection waits for a person.                                                              | The CLI knows neither the labels nor how many texts to ask for.                                   |
| E. After FORM, one prompt per text field | Each prompt shows its field's label. A form the run can't fill is refused before anyone types. | The connection waits while someone types, so `--wait`, drops, signals and group links need rules. |

### Which file goes in which field

| Option                        | For                                                                        | Against                                                            |
| ----------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| F. In order                   | No new syntax. A script that knows the form writes the files in its order. | Two files in the wrong order go under each other's labels.         |
| G. `<label>=<file>` arguments | Can't be swapped.                                                          | Labels on the command line and in a job's definition, and quoting. |

### A group link while someone types

| Option                                      | For                                                        | Against                                           |
| ------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------- |
| H. Hold it                                  | Nothing to build.                                          | A typist holds one of the card's 4 pairings.      |
| I. Let go, and host again once all is typed | What the submit page does, with the same controller calls. | A second pairing, and FORM must be checked again. |

## Decision

Options B, E, F and I.

1. **What fits.** `fidant submit <request link> [<file>...] [--secret]` fills the form's file fields with the files, in the order given, and, with `--secret`, its text fields. It sends when the number of files is the number of file fields, and the texts match: none without `--secret`, one for a pipe, one or more for prompts. The answer is one bundle in the form's order (0109 point 2), whatever the order of the arguments. A lone text keeps its one padded CHUNK (0114 point 1).
2. **What doesn't.** Any other form, any form with a choice field until FID-782 and any form of more than 10 fields (`MAX_FIELDS`, which a newer page may exceed) sends nothing and exits 21, with no label printed for the last. The message gives the kinds and how many of each, or for more than 10 fields their number and the limit, and the command that fits or a browser. It names no label and no file. A group submission over 32 MiB of files in total is refused the same way (0116 point 5).
3. **A pipe fills one text.** It is read and checked before any request, as 0062 has it. A form with two or more texts needs a terminal, or a browser.
4. **The prompts.** When stdin is a terminal, the CLI asks after FORM, once per text field in the form's order. The prompt is 0054's, with the field's label through `printable` in place of "Secret". It echoes nothing and shows no length. Keys typed before a prompt, while the CLI waited for FORM, are read and dropped until 100 ms (`QUIET_MS`) pass without any, and the prompt is drawn then, so they are never an answer. Ctrl-C and a signal still end the run meanwhile. META goes out only after the last answer. A status line printed meanwhile goes above the prompt, which is drawn again.
5. **stderr must be a terminal too.** With `--secret` and a terminal on stdin, `fidant submit` stops with exit 2 before any request when stderr is not a terminal. The prompt and its label would go to a file or a log, and the person would type blind.
6. **The labels.** When stderr is a terminal, the CLI prints each field's label and kind once, before it refuses a form too, unless it has more than 10 fields (point 2), so the person sees which file goes where. Otherwise it prints none.
7. **While a prompt is open.**
   - `--wait` stops, and a full window starts when the prompt closes.
   - A dropped connection keeps the prompt and the answers already typed, and the next attempt with the same form asks for nothing twice. Another form, a change of the group flag too, sends nothing and exits 21.
   - Ctrl-C and SIGINT exit 130, SIGTERM 143 and SIGHUP 129. Ctrl-D on an empty prompt exits 1. Each gives the terminal back and closes the socket.
   - A one-person link stays hosted, as on the submit page: a new connection would change a safety number already read out (0120).
   - A group link is let go once FORM has arrived, and hosted again with the same key pair when all is typed, so typing never uses up the 120 s a group's sender has for its offer (0125 point 1). The CLI sends only if the new FORM is the same. With nothing to type it sends at once, as today.
8. **The version.** `apps/cli` goes to 0.17.0, since 0.16.0 is on `main` (0125 point 8). This is not a floor move: no frame, signaling message or link format changes, so `FRAME_VERSION` stays 6 and `MINIMUM_CLI` stays 0.14.0.
9. **The leak model.** No exception is added or widened. Texts and labels stay where 0054 and 0107 point 13 allow them: the CLI's memory, encrypted frames, and, for labels, a terminal on stderr.

### Replacements

| Record | Where it says                                                                                                                                                                 | Read                                                                                                                                                                                   |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0054   | Decision: "`--secret` with a value (`--secret=…`) or with any argument that isn't an option stops", with exit 2 since 0057                                                    | The same for `--secret=…`. `fidant submit` takes files beside `--secret` (point 1).                                                                                                    |
| 0054   | Decision: "When stdin is a terminal, the command asks on stderr, before the menu", with "Secret (not shown; Enter sends it, paste keeps line breaks):"                        | `fidant submit` has no menu. It asks after FORM, once per text field, under the field's label, and only when stderr is a terminal (points 4 and 5).                                    |
| 0057   | The table's row for 2: "no file or more than one", and "`--secret` with a file"                                                                                               | Not for `fidant submit`, except that no file and no `--secret` still exits 2. `fidant submit --secret` with a terminal on stdin and none on stderr exits 2 (point 5).                  |
| 0062   | Decision, steps 4 and 5: the prompt opens and checks a typed secret, "then" the CLI looks up `/signals.json` and connects to signaling                                        | `fidant submit` does step 5 first, and asks once FORM has arrived (point 4). It checks a typed text before anything of it is sent. A piped secret keeps its order.                     |
| 0063   | "One request takes one file. Several files go as one archive, which the job makes with `tar`"                                                                                 | A request takes as many files as its form has file fields (point 1).                                                                                                                   |
| 0063   | "The wait": "it times only a page that hasn't connected or a file not yet taken"                                                                                              | The same, but not while a prompt is open (point 7).                                                                                                                                    |
| 0105   | "The CLI": "`fidant submit <request link> <file>`, or `--secret`"                                                                                                             | `fidant submit <request link> [<file>...] [--secret]`, with at least one of the two (point 1).                                                                                         |
| 0107   | Point 12, as 0115 amends it: "A one-field form whose kind matches what it was given" is sent, the CLI prints "the field's label", and "Any other form ends with an error"     | A form of file and text fields that matches the files and texts given is sent, and the CLI prints every field's label, on a terminal only (points 1, 2 and 6). The FID-760 gap closes. |
| 0108   | Point 5: "`fidant submit` sends as soon as FORM arrives and ends its run once the submission is delivered, so it holds the link only for its transfer and doesn't change"     | The same when there is nothing to type. With prompts it lets go of the link once FORM has arrived and hosts it again when all is typed (point 7).                                      |
| 0109   | Point 10: "`fidant submit` still refuses a form of more than one field and points to a browser", and "Consequences": it "can't answer a form of several fields until FID-760" | It answers a form of several file and text fields (point 1).                                                                                                                           |
| 0116   | Point 7: "`fidant submit` answers a one-field group form with a file field, and refuses a file over 32 MiB"                                                                   | It answers a group form of several file and text fields, and refuses files over 32 MiB in total (points 1 and 2).                                                                      |

## Consequences

- One command answers a form of several files and texts from a terminal. A script or a CI job can fill any number of files and one text. A form with more texts needs a person.
- `fidant submit --secret 2>log` run from a terminal worked before, with the prompt hidden in the log. It now exits 2. A script that pipes the secret in is not affected.
- A typed text is asked for after the connection opens, so the server has seen the link ID, and the requester's side the connection, before anything is typed. Neither learns anything of the text from that.
- A wrong file order isn't caught by the CLI when the counts match. On a terminal the labels are printed, but nothing asks for a confirmation.
- Beside other items, a text's length shows roughly in the total size, as from the submit page (0115 point 5).
- A group submission with prompts costs two pairings instead of one, as the submit page's does.
- Released CLIs keep working, and still refuse a form of several fields.
- A secret typed as an argument beside `fidant submit --secret` is now taken for a file, as `fidant send` does: the CLI says that a file given with `--secret` can't be read, names none, and exits 1 instead of 2.
- Measured while this was built:
  - With headless Chromium as the requester, connected directly over loopback, a prompt stayed open for 5 minutes and the text was then delivered on the same connection.
  - A raw-mode prompt works while the native peer runs, and status lines start at the left edge then: the pseudo-terminal test in `apps/e2e/tests/request.spec.ts` shows both, on macOS, and on Linux in CI.
- Not measured: that a connection with nothing sent for minutes stays open through a NAT, whose mapping can time out, or over the relay. The submit page relies on the same wait in browsers (0107 point 9). If the connection does drop, point 7 keeps what was typed.
- `docs/how-fidant-works.md`, the `technical` text and `/how/cli` say so in the same pull request, and the submit page names `fidant submit` for any form a script can fill: no choice field and at most one text.
- Follow-up: FID-782 lets the CLI fill choice fields.
