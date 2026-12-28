# 0232: `fidant request` asks for texts and choices

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-834
- Features: request, cli

This record amends 0001 (`0001-e2e-tests-and-leak-model.md`), 0041 (`0041-send-from-the-command-line.md`), 0106 (`0106-cli-request.md`), 0107 (`0107-request-forms.md`), 0109 (`0109-request-bundles.md`), 0115 (`0115-request-choice-fields.md`), 0128 (`0128-cli-group-request.md`), 0130 (`0130-cli-answer-choice-fields.md`), 0132 (`0132-cli-request-ask-before-saving.md`), 0134 (`0134-cli-request-file-fields.md`), 0136 (`0136-cli-request-size-and-quarantine.md`), 0143 (`0143-cli-request-secret.md`), 0147 (`0147-shared-receiver.md`), 0174 (`0174-stream-a-form-into-a-folder.md`), 0222 (`0222-cli-group-limits.md`), 0230 (`0230-names-on-the-sending-commands-line.md`) and 0235 (`0235-list-a-repeated-group-answer-once.md`): read the points of theirs that "Replacements" below lists with those replacements, from this record's merge. It changes what counts as a leak (point 9), so it widens the entry of `fidant request` in `docs/invariant-exceptions.md`. It merges as Proposed, with the code it describes, and a later pull request sets it to Accepted once a maintainer has agreed to it.

## Context

- A form can have files, texts and choices, each under a label, in any order (0107, 0109, 0115). The request page builds such a form. `fidant request` asks for one file, for files under labels (0134) or for one text labelled `Secret` (0143).
- `fidant submit` fills every kind of field (0129, 0130), and so does the submit page.
- The CLI writes a file to disk as it arrives. A pick can be checked against its options only when its text is in. `BundleSink` does that for the page, before RECEIPT (0174), and a text is at most 32 KiB.
- `fidant receive` shows secrets when stdout is a terminal and no folder is named, saves them otherwise, and leaves them out of every size it prints or compares (0146, 0219).
- A label is the requester's own text. What a sender types or picks is content, 0001's class C (0130).

## Options considered

### How a choice is written

| Option                                                           | For                                                                                           | Against                                                                             |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| A. One argument: the label, then an option per line              | An option may hold any character a label may. Several picks in `--pick` are written the same. | It needs quotes over several lines.                                                 |
| B. One argument with a separator, such as `Size: S, M`           | One line.                                                                                     | A label or option with the separator needs an escape.                               |
| C. A flag for each option after `--choice`, such as `--option S` | One line, no escape.                                                                          | An option's meaning depends on what stands before it, and 50 options take 50 flags. |

### Where a text or a pick goes

| Option                                                               | For                                                                                      | Against                                                                                 |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| D. As a secret: shown on a terminal with no folder named, else saved | The same rule for `--secret`, `fidant receive` and this. Content reaches no pipe or log. | A script reads a file for each text.                                                    |
| E. On stdout in every run, as `label<TAB>text`                       | A script reads the answers from one stream.                                              | Content lands in CI logs and agents' transcripts. A text can hold tabs and line breaks. |
| F. All of a submission in one file, such as JSON                     | One file to read.                                                                        | A new format to keep, and a file with a sender's text that nobody asked for.            |

### What a saved text is called

| Option                                  | For                                                               | Against                                                                                                     |
| --------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| G. `<label>.txt`, the label made safe   | The folder says what each file is. The words are the requester's. | The label is also a file name in the folder.                                                                |
| H. `text.txt`, `text (1).txt` and so on | No label on the disk.                                             | Only stdout tells the files apart, and a group's 100 submissions with two texts run out of names at `(99)`. |
| I. The name the sender gave the item    | None.                                                             | The sender chooses a file name that the requester didn't ask for.                                           |

## Decision

Options A, D and G.

```
fidant request --file "Menu receipt" --text "Allergies" --choice "Size
Small
Large" inbox
```

1. **The flags.** `--text <label>` adds a text field, `--choice <field>` a choice with one pick and `--multi-choice <field>` one with several. Each can be repeated. A choice's value has its label on the first line and one option on each line after it.
2. **The order.** The fields stand in the form in the order of the flags on the command line, across all four kinds, `--file` included. The form has at most 10 fields together.
3. **Shown or saved.** When stdout is a terminal and no folder is named, the CLI shows the texts and picks on stdout and saves only the files, in the current folder. In every other run it saves all of them, in the named folder or the current one. A form without a file needs no folder when it shows. stdin and stderr don't matter for this.
4. **On stdout**, after the link, each item in the form's order, once the checksum of the whole answer matched:
   - A saved one, file, text or pick, is `<label><TAB><absolute path>`, as 0134 point 5 says of a file.
   - A shown one is the label and a colon on one line, and the text or the picks from the next line on, one pick per line. 0143 point 5 says what replaces a character that a terminal could act on. No text and no pick is ever on stderr.
5. **The name of a saved text or pick** is its label made safe (`safeName`) and `.txt`, with ` (1)` to ` (99)` when that is taken, and mode `0600`. The name that the sender gave the item is never used or printed. The file holds the bytes as they arrived. With `--group`, when all those names are taken, the run ends as for a folder that takes no file, because every later submission would end the same way (0143 point 9). In a folder that starts empty, that takes labels that give the same name, such as two texts both labelled Note after 50 submissions, or senders' files with that name.
6. **The check of an answer.** Before the CLI makes a file, the manifest must name what each field asks for. Each pick must be one of its field's options, exactly as written, and a single choice takes one. The CLI checks it as soon as it has arrived, in memory and before RECEIPT. Anything else ends as `mismatch`: exit 21, or with `--group` only that submission. Nothing of the answer is kept or shown, the files that had arrived included. More items than fields is now a `mismatch` too, as on the page (0174). The messages no longer say what the item was: "it isn't one file", "it isn't one secret", or "it doesn't hold what each field asks for".
7. **Sizes.** Texts and picks never count towards `--max-size`, and the check at the offer leaves room for the longest ones the form allows, so a refusal doesn't tell a length. `--max-size` with no file in the form stops the CLI with exit 2. The CLI prints no size or progress of a text or a pick. In a terminal, the question before a form with a file and a text rounds the offer's size up to a whole MB, and before a form without a file it says "an answer", as 0143 point 7 does.
8. **Usage errors.** Every error comes before any request is made. An error about a field names its flag and its place, such as "--choice 2", and for a choice also the line. It never shows a label or an option. An error about the folder says to put each label in quotes, since the rest of a label without quotes stands where the folder goes. An option that the CLI doesn't have is told by its place, as with every command (0230 point 4), and beside a field's flag the error also says to use quotes, since a label without them is read as options too. Beside `--text`, `--choice` or `--multi-choice`, no error shows the folder either, only why it can't be used. `--secret` works with none of the four flags.
9. **The leak model.** On the machine the requester runs `fidant request` on, this record allows:
   - a label given with any of the four flags, and each choice's options, in the memory of the `fidant` process and on the command line, so in the shell's history, in the process list, where other users of that machine can read it, and in a CI job's definition or an agent's transcript;
   - a label on stdout and stderr, whether or not those are a terminal, and in the name of the file that a text or a pick is saved in. The CLI prints no option as such;
   - a received text or pick, on stdout when that is a terminal and the requester named no folder, and otherwise only in its file.

   A pick is one of the options, so whoever reads it reads that option. Beyond that machine nothing changes: labels and options travel in FORM, encrypted, to whoever pairs, and the server and a relay see what they saw.
10. **With `--group`** all of this holds for each submission. A submission's lines on stdout come together. The last line counts submissions, "Saved 3 submissions." or "Received 3 submissions.", when the form has a text or a choice. An answer that comes again after a lost RECEIPT (0235) isn't saved, shown or counted a second time: its files are removed, and the texts and picks held in memory are dropped.
11. **Older senders.** FORM, the frames and the bundle don't change. Every CLI that the floor lets start, 0.28.0 or later, fills such a form already, and so does the submit page. So `MINIMUM_CLI` and `FRAME_VERSION` stay. The flags reach users with the next release of the CLI, and `/llms.txt` names them only from then on (0222 point 8).
12. **The form is built in one place.** `form-flags.ts` turns the flags into the form's fields, and everything after it works on the fields, so a template link (FID-835) can bring them instead.

### Replacements

From this record's merge, read these points with these replacements. A run with none of the three new flags stays as it was, but for point 6's last three sentences and the usage errors that go with `--file`: the ones for more than 10 fields and for `--secret` beside it have new words, and those about the folder also say to put each label in quotes.

| Record | Where it says                                                                                                                                                                    | Read                                                                                                                                                                       |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0001   | Class C, as 0032, 0041, 0043, 0130 and 0143 read it: "Allowed nowhere outside the sender's and recipients' browsers."                                                            | The same, with 0041's class C read as the next row says.                                                                                                                   |
| 0001   | Class M, as 0106, 0132, 0134 and 0145 read it: except the labels given with `--file`, in the places that 0134 point 9 lists                                                      | Except the labels given with `--file`, `--text`, `--choice` and `--multi-choice` and the options of each choice, in the places that 0232 point 9 lists.                    |
| 0041   | **C, content**, as 0106, 0130 and 0143 read it: also on the stdout of `fidant request --secret`, only when stdout is a terminal and the requester named no folder                | The same for each text and pick that answers `--text`, `--choice` or `--multi-choice` (0232 points 3 and 9).                                                               |
| 0106   | "The name", as 0114 and 0143 read it: the manifest's item name, made safe by `safeName`, and with `--secret` `secret.txt`                                                        | A text or a pick under a label is saved as that label, made safe, and `.txt` (0232 point 5).                                                                               |
| 0107   | Point 13: a label is "on the CLI's stderr only when that is a terminal", and "never reaches signaling, the server, a relay, a log or the request link", as 0134 reads it         | What 0134 says of a label given with `--file` holds for all four flags, in the places that 0232 point 9 lists.                                                             |
| 0109   | Point 10, as 0134 and 0143 read it: "One text, labelled `Secret`, is taken with `--secret`", and "The rest is FID-834."                                                          | A text under a label of its own is taken with `--text` (0232 point 1).                                                                                                     |
| 0115   | Point 8, as 0130 reads it: "The other gap, that `fidant request` can't ask for one, is FID-834's"                                                                                | It asks for one with `--choice` or `--multi-choice` (0232 point 1).                                                                                                        |
| 0115   | Point 10: "An option is the requester's own text, like a label, and travels only where 0107 point 13 puts labels: inside the encrypted FORM frame and in the two sides' memory." | The same, and an option given to `fidant request` may also be on its command line (0232 point 9). The picks may be where that point puts them.                             |
| 0128   | Point 8, as 0134 reads it: "One line per saved file, its label, a tab and its absolute path"                                                                                     | The same for a saved text or pick, and a shown one as 0232 point 4 says.                                                                                                   |
| 0130   | "Where a pick may appear": "The CLI itself writes a pick, an option or a label to no log, and to stderr only when that is a terminal.", as 0134 reads it                         | The same for `fidant submit`. `fidant request` writes a pick to stdout only when that is a terminal and no folder is named, and otherwise to a file (0232 points 3 and 4). |
| 0132   | Point 3: "Offered: at most 300 kB from Anna (not verified)"                                                                                                                      | With a text or a choice in the form, no size, or one rounded up (0232 point 7).                                                                                            |
| 0134   | Point 1: "Text and choice fields are FID-834"                                                                                                                                    | They are `--text`, `--choice` and `--multi-choice` (0232 point 1).                                                                                                         |
| 0134   | Point 3: more items than fields, or more than one text, ends as `invalid`, and one text in place of a file as `mismatch`                                                         | Every bundle that doesn't hold what each field asks for ends as `mismatch` (0232 point 6).                                                                                 |
| 0134   | Point 6: "one line per file once the manifest is in, `<label>: <name> (<size>)`"                                                                                                 | The same for each file. A text or a pick gets no such line.                                                                                                                |
| 0134   | Point 8: "The last line, "Saved 4 files.", counts files."                                                                                                                        | With a text or a choice in the form, it counts submissions (0232 point 10).                                                                                                |
| 0134   | Point 9: where a label may appear                                                                                                                                                | The same places for the labels of all four flags, and the options and the file names that 0232 point 9 adds.                                                               |
| 0136   | Point 4, as 0222 reads it: the check at the offer leaves room for the largest header                                                                                             | It leaves room for each text and choice of the form too, at most about 304 KiB with nine beside a file (0232 point 7).                                                     |
| 0143   | Point 1: "`--file` (0134) doesn't: the two together stop the CLI with exit 2", and "A text under a label of its own, or beside files, is FID-834."                               | `--text`, `--choice` and `--multi-choice` don't work with `--secret` either. Such a text is `--text` (0232 points 1 and 8).                                                |
| 0143   | Point 8: "The message says which of the two the CLI asked for."                                                                                                                  | It says "it isn't one file" or "it isn't one secret" (0232 point 6).                                                                                                       |
| 0147   | "What differs on purpose": "a request's choice fields (FID-834)" under "Only the page."                                                                                          | The CLI takes them too (0232 point 1).                                                                                                                                     |
| 0174   | "Options considered": an answer with more items than the form has fields, or with a list that can't be read, "is `invalid` there and a `mismatch` on the page"                   | It is a `mismatch` in both (0232 point 6).                                                                                                                                 |
| 0222   | Point 6: "A request asks for files or for a secret, never both, so `fidant request --secret` refuses the option, with `--group` too."                                            | A request can ask for both. Its texts and picks don't count, and `--max-size` is refused only when the form has no file (0232 point 7).                                    |
| 0230   | Point 4: a secret text that someone writes as an argument is, "without `--secret` or `--pick`", on the stderr of `fidant request` too, when the CLI looks for it as a folder     | Also not beside `--text`, `--choice` or `--multi-choice` (0232 point 8).                                                                                                   |
| 0235   | Point 4: `fidant request --group` "writes the repeat to files of its own while it arrives", and "For an answer that is shown, it says shown."                                    | What is only shown is held in memory instead. When files are saved and texts shown, stderr says received (0232 point 10).                                                  |

## Consequences

- A script or an agent can ask a person for a form of any kind, such as an order with a size, a comment and a receipt, and reads one line per field.
- A script reads a text or a pick from its file. That is one more step than reading it from stdout, and it keeps the answer out of the job's log.
- Accepted limit: labels and options are in the shell's history and the process list. A form whose questions are private belongs on the request page.
- Accepted limit: what 0143's "Consequences" says of a shown secret holds for a shown text: it stays in the terminal's scrollback and in any recording or log of that terminal, and its sender can write lines that look like the CLI's own, a label included.
- Accepted limit: with `--group`, in a terminal and with no folder named, shown texts and picks are kept nowhere else, though their senders got a RECEIPT. One sender's answer of many line breaks can push the others' out of the terminal. So `--help` and `/how/cli` say to name a folder with `--group` when the answers matter.
- Accepted limit: a saved pick's size can tell which option was picked to whoever can list the folder, and the file is named after the question.
- Accepted limit: at the question, a size that is rounded up can still show that a text pushed the offer over a whole MB.
- A pick that isn't an option is refused after the files before it have arrived. An honest sender's page or CLI doesn't send one.
- `fidant request` still has no template link (FID-835), so a form that is used often is written in a script.
