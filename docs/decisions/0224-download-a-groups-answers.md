# 0224: Download a group's answers as one CSV file

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-824
- Features: request

This record amends 0116 (`0116-group-links-collect-files.md`), which stays Accepted. Read it with the row under "Replacements". It merges as Proposed, with the code it describes, and a later pull request sets it to Accepted once the owner has agreed to it.

## Context

- A group request lists each submission on its card: the typed name, marked as not verified, each text and pick under its label, and each file with a Download button (0108, 0116). Texts and picks have no Copy or Download. In the lunch order demo the requester had to print the page to a PDF (`docs/lunch-order-demo.md`).
- Anyone with a group link chooses the names, answers and file names, and some fields are free text. A spreadsheet runs a cell that starts with `=`, `+`, `-` or `@` as a formula, which can send what other cells hold to an address in it.
- Excel splits a CSV file on the list separator of the computer's region: a semicolon in Sweden and a comma in the United States. It reads a file without a byte order mark in an old encoding, which breaks å, ä and ö.
- `fidant request --group` already gives an agent the answers. This is for people on the page.

## Options considered

1. **A CSV file.** Spreadsheets open it and keep an answer with several lines in one cell. It lands on the disk unencrypted.
2. **A table on the clipboard.** One paste into an open sheet, and no file. But clipboard history and sync can keep every answer, and a pasted cell runs as a formula in the same way.
3. **Both.** Two buttons with two formats to keep right, on a card that already has several.
4. **An Excel file (.xlsx).** No separator or formula problem, since each cell has a type. It needs a library or a zip writer in the page.

## Decision

Option 1.

1. **One control.** Under Submissions, on a row of its own with its line under it, the card shows Download answers (CSV) from the first submission on, also after the collecting ended. Stop collecting keeps its room when it goes, so a second click on it never lands on the download. The file is made when the button is pressed.
2. **The rows.** A heading row, then a row per submission in the order they came: the typed name, then a column per field. A file is its name only, and several picks are one cell with a line for each. A submission without a name has an empty cell.
3. **The names are not verified.** The first column's heading says so in the file, and a line under the button says that nobody checked the names, that files are there by name only and that the file isn't encrypted.
4. **Formulas.** A cell that starts with `=`, `+`, `-`, `@` or one of their full-width forms, also after spaces, a quote or characters that don't show, gets an apostrophe before it. So does a cell that starts with a tab or a line break. The same goes after a comma, a semicolon, a tab or a line break inside a cell, because a spreadsheet that expects the other separator splits there. The name, the labels and the file names are treated the same.
5. **The format.** UTF-8 with a byte order mark, every cell quoted, and CRLF after each row. The separator is a semicolon on the Swedish page and where the browser writes numbers with a decimal comma, and a comma otherwise.

### Replacements

| Record | What it says                                                                                                                                                 | Read it as                                                                            |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| 0116   | The Decision's opening: "Nothing reaches the disk until the requester presses Download", and point 3: "Nothing is written to disk until its user presses it" | The same, and Download answers also writes the group's answers to disk, as a CSV file |

## Consequences

- Nothing new leaves the browser: the file is made in the page, and no server, frame or log line changes.
- The answers can now be in a file that outlives the tab. The page says that it isn't encrypted, and can't delete it.
- An answer such as `-5` or `+46 70 123 45 67` shows an apostrophe before it in the spreadsheet. The page shows the answer as it was typed.
- A spreadsheet can change an ordinary answer when it opens the file: 0701234567 loses its first zero, and 1-2 can become a date. The file and the page have it as it was typed, and an import that takes the columns as text keeps it.
- The separator is a guess from the page's language and the browser's number format. Where it is wrong, a spreadsheet shows each row in one column, or splits an answer, until its user picks the separator in the import. No formula runs then either, whether the separator is a comma, a semicolon or a tab.
- Closing the tab with answers that were never downloaded asks no more than before (0216), since the page shows them.
