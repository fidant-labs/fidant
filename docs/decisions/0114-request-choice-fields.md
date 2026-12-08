# 0114: Request choice fields

- Status: Proposed
- Date: 2026-12-08
- Linear: FID-749

## Context

- A request carries a form, the requester's labelled fields, each a file or a text (0107 point 1). A label is 1 to 60 characters and passes `isLabel` (`packages/transfer/src/form.ts`), so it holds no newline.
- The form travels in FORM, a frame from the requester to the submitter, encrypted like every frame after INIT, with a body of exactly 2048 bytes (`FORM_PADDED_BYTES`, 0107 point 3). Its JSON is `{"group": bool, "fields": [[kind, label], ...]}`. A form has up to 10 fields (`MAX_FIELDS`), and the worst one fits 2048 bytes (0109 point 1).
- A kind is a string. 0107 point 1 named FID-749's choice field as the next one. A page or CLI that meets a kind it doesn't know throws `UnknownFieldKindError` and says it needs a newer version: the page says to reload, the CLI to upgrade (`SENDER_OUTDATED` in `packages/transfer/src/sender-controller.ts`).
- Every field is required (0109). A one-field form is answered by a plain transfer, a text with `TEXT_TYPE` (0107 point 7). A form of two or more is answered by a bundle, which the requester checks with `readBundle` before it sends RECEIPT, and refuses with "The sender's reply doesn't match this request", with no RECEIPT and the pin cleared (0109 points 3 to 7).
- A group request takes text fields only, and choice fields once FID-749 adds them (0108 point 2). Its page lists each submission as plain text.
- `fidant submit` answers only a one-field form of the kind it was given, and says to open any other form in a browser (0107 point 12, gap FID-760). `fidant request` sends a fixed one-field form (gap FID-759).
- FID-749 asks for a field where the submitter picks from options the requester wrote, such as a lunch order or a poll. The issue asked for options grouped under headings.
- Options take room in FORM. 50 options of 60 characters don't fit 2048 bytes, even in ASCII.

## Options considered

### The form's size

| Option                                                  | For                                                                                              | Against                                                                                                                                                       |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A larger FORM                                           | Every form within the limits fits.                                                               | A frame change: `FRAME_VERSION`, the CLI's version and `MINIMUM_CLI` go up, and every released CLI must upgrade, though none of them can fill a choice field. |
| Keep 2048 bytes, and check the fit when building a form | No frame change. A released CLI that meets a choice field says to upgrade, as 0107 point 1 says. | A form can be within each limit and still not fit, so the builder checks the whole form and says why Create link is off.                                      |

### What the answer holds

| Option                      | For                                                                                                                                                             | Against                                                                                                                                                            |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The chosen option texts     | A text, like a text field's answer: the bundle, the group page and the shown-text box take it as it is. The requester checks each line against its own options. | The answer is longer than a number.                                                                                                                                |
| The chosen options' indices | Short.                                                                                                                                                          | A new answer kind that the bundle, the group page and the display must each turn back into text. A sender who saw another form sends a valid-looking wrong answer. |

### How options are laid out

| Option                         | For                                                                                       | Against                                                                                                                    |
| ------------------------------ | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| A plain list                   | One list per field: one input per option in the builder, one fieldset on the submit page. | A long list has no headings.                                                                                               |
| Options grouped under headings | What the issue asked for. Easier to scan a long list.                                     | Headings to write, move and check in the builder, and more bytes in FORM. Several choice fields already split a long list. |

### How many picks

| Option                        | For                                                                                        | Against                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| One pick only                 | Radio buttons, one line in the answer.                                                     | A poll of "which days suit you" needs one field per day. |
| Several picks only            | One kind of field, which also takes one pick.                                              | Nothing stops a sender from picking two lunches.         |
| One or several, set per field | Radio buttons or checkboxes, as the requester asks. The answer is still one line per pick. | One more setting in the builder and in FORM.             |

### The CLI

| Option                                     | For                                                                                                            | Against                                                                                                             |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `fidant submit` fills a choice field now   | Parity with the page.                                                                                          | A way to pick options from a terminal and from a script, before the CLI fills any form of several fields (FID-760). |
| A gap in `apps/cli/src/parity.ts`, FID-782 | The CLI refuses a choice form and says to open the link in a browser, as it does for a form of several fields. | The CLI lags the page until FID-782.                                                                                |
