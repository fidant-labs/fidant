# 0115: Request choice fields

- Status: Accepted
- Date: 2026-12-08
- Linear: FID-749
- Features: request

This record amends 0107, 0108, 0109 and 0114 (`0114-every-transfer-a-bundle.md`): read the points of them that "Replacements" below lists with those replacements. It builds on 0114, which makes every request answer a bundle.

## Context

- A request carries a form, the requester's labelled fields, each a file or a text (0107 point 1). A label is 1 to 60 characters and passes `isLabel` (`packages/transfer/src/form.ts`), so it holds no newline.
- The form travels in FORM, a frame from the requester to the submitter, encrypted like every frame after INIT, with a body of exactly 2048 bytes (`FORM_PADDED_BYTES`, 0107 point 3). Its JSON is `{"group": bool, "fields": [[kind, label], ...]}`. A form has up to 10 fields (`MAX_FIELDS`), and the worst one fits 2048 bytes (0109 point 1).
- A kind is a string. 0107 point 1 named FID-749's choice field as the next one. A page or CLI that meets a kind it doesn't know throws `UnknownFieldKindError` and says it needs a newer version: the page says to reload, the CLI to upgrade (`SENDER_OUTDATED` in `packages/transfer/src/sender-controller.ts`).
- Every field is required (0109). Every request answer is a bundle, a one-field form's a bundle of one item, and a text item has `TEXT_TYPE` (0114 point 1). A one-to-one request of one field streams its bundle and checks the lone item's kind against its field once the manifest arrives (0114 point 4). A form of two or more, and a group request, take the bundle into memory, and the requester checks it with `readBundle` before it sends RECEIPT (0114 point 5). Either refuses a reply that doesn't fit with "The sender's reply doesn't match this request", with no RECEIPT and the pin cleared (0109 points 3 to 7).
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

## Decision

A plain list of options per field, set to take one pick or several. FORM keeps 2048 bytes, and the builder checks that the form fits. The answer is the picked options' texts. The CLI refuses a choice form until FID-782.

1. **The field.** A choice field is `{ kind: "choice", label, multi, options }` (`packages/transfer/src/form.ts`). `multi` says whether the sender may pick several. `options` is a plain list of 1 to `MAX_OPTIONS` (50) options, no headings, each one passing `isLabel`, as a label does, and no two the same within the field. File and text fields don't change.
2. **In FORM.** A choice field is the tuple `["choice", label, multi, [option, ...]]`; a file or text field stays `[kind, label]`. FORM keeps its object and its 2048 bytes, so `FRAME_VERSION` stays 6. A form within every limit can still be too long, so `formFits` checks the whole form, encoded for one person, the longer FORM by one byte, since one form can make both kinds of link, and the requester's page keeps Continue and Add link off, and says why, while it doesn't fit (`formWhy` in `apps/web/src/request/form-why.ts`). `decodeFields` refuses a choice tuple that breaks a limit as an invalid form.
3. **The builder.** Step 1 adds + Choice beside + File and + Text. A choice field has a label, a "Let them pick several" box, off by default, and one input per option, two empty ones to start, with Add option, off at 50, and Move up, Move down and Remove for each option, named with its place in the field. Continue and Add link stay off, with a reason, while a choice has no options, an empty or invalid option, or two options that are the same.
4. **The submit page.** A choice field is a fieldset with the label as its legend: radio buttons, one required, for one pick, or checkboxes, at least one, for several (`FormFill.tsx`). Every form with a choice field is filled there, even a one-field form.
5. **The answer.** A text, like a text field's answer, with `TEXT_TYPE`: the picked options' own texts joined by `\n`, in the form's order. In the bundle every answer is (0114), a choice is a text item. A one-field choice form is answered by a bundle of one text item that keeps `minChunkBytes: MAX_TEXT_BYTES`, as a lone text's does (0114 point 1), so it goes in one padded CHUNK and its size doesn't tell which option was picked. A bundle of several fields stays unpadded, so a pick changes its size as a text's length does.
6. **The check.** On a one-to-one request of one choice field, the kind check at the manifest (0114 point 4) takes a text item, as for a text field, and the item goes to memory. The requester's page checks every choice answer before RECEIPT, that lone item, an item of a bundle of several fields or of a group's submission, with `isChoiceAnswer(field, text)` through `receiveFile`'s `check` (`answersChoices` in `apps/web/src/lib/receive-problem.ts`): each line one of the field's options, none twice, in the form's order, exactly one line for one pick and at least one for several. An answer that fails ends as 0109 point 5's mismatch: "The sender's reply doesn't match this request", no RECEIPT, nothing kept, and the pin cleared as 0109 point 7 says. The page shows a choice answer as it shows a text.
7. **Group requests.** A group request may hold choice fields. Its + offers Text and Choice, and only a file field keeps Add link for a group off. Its page lists each submission's picks under the field's label, as it lists texts.
8. **The CLI.** `fidant submit` refuses a form with a choice field, sends nothing, says to open the request link in a browser and exits 21, and `fidant request` can't ask for one. `apps/cli/src/parity.ts` lists both in `OTHER_GAPS`, closed by FID-782. `apps/cli` goes to 0.13.0, since 0.12.0 shipped without choice fields, so that a CLI told to upgrade by an older release's "unknown field kind" then says to open the link in a browser. `MINIMUM_CLI` stays 0.12.0, where 0114 put it: no form a released CLI uses changes, and a released CLI that meets a choice field already says it needs a newer version (`SENDER_OUTDATED`).
9. **Template links.** FID-750's template link describes a form with the same field tuple, so it can hold a choice field with no new format.
10. **The leak model.** No exception is added or widened. An option is the requester's own text, like a label, and travels only where 0107 point 13 puts labels: inside the encrypted FORM frame and in the two sides' memory. The picks travel as a text inside the encrypted CHUNKs, like a text field's answer. The e2e spec watches each label and option it types with `leaks.watchText`, and each answer's picks with `leaks.watchContent`.

### Replacements

| Record | Where it says                                                                                    | Read                                                                                                                                                                              |
| ------ | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0107   | Point 1: a field is `{ kind: "file" \| "text", label }`                                          | A field is also `{ kind: "choice", label, multi, options }`, with 1 to 50 options (this record's point 1).                                                                        |
| 0107   | Point 3: FORM's JSON is `[[kind, label], ...]`, and "A one-field form always fits"               | A choice field is `["choice", label, multi, [option, ...]]` in it. A form with choice fields may not fit, so the page checks it with `formFits` before it makes a link (point 2). |
| 0107   | Point 12: `fidant submit` sends a one-field form whose kind matches what it was given            | The same, but never a choice field, which it refuses with exit 21 and a pointer to a browser, a gap closed by FID-782 (point 8).                                                  |
| 0108   | Point 2: "A group request takes only text fields, and choice fields once FID-749 adds them"      | A group request takes text and choice fields, and checks each choice answer before RECEIPT (points 6 and 7).                                                                      |
| 0109   | Point 1: "The worst form ... fits `FORM_PADDED_BYTES`"                                           | The worst form of file and text fields fits. A form with choice fields fits only if `formFits` says so (point 2).                                                                 |
| 0114   | Point 4: the lone item's kind is its field's, "a text for a text field, a file for a file field" | A text for a text or choice field, and a choice field's text is then checked with `isChoiceAnswer` before RECEIPT (points 5 and 6).                                               |
| 0109   | Point 3: a text field's entry passes `isTextOffer`                                               | A choice field's entry does too, and is a text item; the page then checks its picks with `isChoiceAnswer` before RECEIPT (points 5 and 6).                                        |

## Consequences

- A requester can ask for picks from a list, one or several per field, in a one-to-one or a group request, such as a lunch order or a poll.
- A long list has no headings. A requester who wants groups of options uses several choice fields.
- A form with many or long options can be refused as too long even within every limit; the builder says so and which change helps.
- The answer holds the option texts, so it is longer than an index would be, and the requester checks it against its own options, so a sender can't answer with an option it wasn't offered.
- In a bundle, the network sees a size that depends on the picks, as it already depends on a text's length; a lone choice answer's size shows nothing.
- A released CLI of 0.12.0 or below that meets a choice field says to upgrade, and 0.13.0 says to open the link in a browser, until FID-782.
- `docs/how-fidant-works.md` describes the choice field under "Requesting a file", its tuple under "Frames" and its options under "Every path and its traces". The `technical` text, the traces explorer's text, `/how/cli`, `/privacy` and `/security` say the same.
