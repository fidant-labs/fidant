# 0109: Request bundles

- Status: Accepted
- Date: 2026-12-07
- Linear: FID-758
- Features: request

This record amends 0107 (`0107-request-forms.md`): read the points of it that "Replacements" below lists with those replacements, from FID-758's merge. It changes nothing in what counts as a leak (see point 11).

0108 (`0108-group-requests.md`, Proposed) adds group requests and also amends 0107 points 8 and 11; read both records' replacements together. Everything here is about a one-to-one request. How a group request whose form has several text fields takes its answer, as a bundle or otherwise, is FID-770's to settle with 0108.

## Context

- A request carries a form, the requester's labelled fields, each a file or a text (0107). The requester's page sends it in FORM, a frame padded to `FORM_PADDED_BYTES` (2048), on every attempt. `MAX_FIELDS` is 1 (`packages/transfer/src/form.ts`), and 0107 left several fields, their order and how they travel back together to FID-758.
- A one-field form is answered by a plain transfer: one META, CHUNKs, END, then the requester's RECEIPT (0107 point 7). A file streams to disk under its own name, through the save picker where the browser has one, and a text arrives with `TEXT_TYPE`. The requester checks the offer's kind against its field and refuses a mismatch.
- META's body is padded to 1024 bytes and holds one name, one type and one size. A file's name and type must fit it (`fileProblem` in `packages/transfer/src/frames.ts`).
- `receiveFile` (`packages/transfer/src/receive-file.ts`) sends RECEIPT once the bytes match END's checksum. The sender's page shows the transfer as delivered when RECEIPT arrives.
- Without a save picker the receive page holds a file in memory (`BlobSink`) and warns above `BLOB_WARN_BYTES` (256 MB, `apps/web/src/lib/sink.ts`).
- The requester's page pins the sender's key at its first ACCEPT, when its user presses Download, Show or Receive (0107 point 11). From then on another key is refused until "Wait for a new sender".
- A label is 1 to 60 UTF-16 code units that `hasForbiddenCharacters` doesn't refuse. A well-formed character takes at most 3 UTF-8 bytes per code unit, so 10 such labels of 60 fit FORM's 2048 bytes with the JSON around them. A lone surrogate is escaped by `JSON.stringify` as `\udxxx`, 6 bytes, so 10 labels of lone surrogates don't fit, and `encodeFields` throws.
- `fidant submit` refuses a form of more than one field and points to a browser (0107 point 12, gap FID-760). `fidant request` sends a fixed one-field form (gap FID-759). Both are in `OTHER_GAPS` in `apps/cli/src/parity.ts`.

## Options considered

### How several items travel

| Option                                                    | For                                                                                                                                                                                | Against                                                                                                                                                                                        |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Several plain transfers in a row, one per field           | Each file keeps its own META and can stream to disk.                                                                                                                               | A new protocol: several METAs and RECEIPTs per attempt, a resume rule for a half-sent set, and a frame change that raises the CLI floor. The sender sees "delivered" per item, not per answer. |
| A zip or tar file                                         | A known format.                                                                                                                                                                    | A parser or a dependency on both sides, with its own limits to check. It has room for paths, dates and modes the form never asked for.                                                         |
| The list of items in META                                 | The requester sees every name before it accepts.                                                                                                                                   | META's 1024 bytes hold one name. A larger META, or a second one, is a frame change and a floor bump.                                                                                           |
| One plain transfer of a bundle file with a manifest first | No frame change: META, CHUNKs, END and RECEIPT stay. Resume, the checksum and the relay path work as for any file. The format is a length, a small JSON list and the items' bytes. | The items can't stream to disk one by one. The requester reads the manifest only after the whole bundle arrives.                                                                               |

### Where the requester keeps a bundle

| Option                                   | For                                                                        | Against                                                                                                                                                                 |
| ---------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| On disk, through the save picker         | No memory limit.                                                           | The picker saves one file, so the user gets an opaque bundle, and the page can't read it back to split it without asking again. One picker per item needs a click each. |
| In memory, with the warning above 256 MB | The page can split the bundle and offer each item under its label at once. | A large bundle fills the tab's memory, as a large file does today without a save picker.                                                                                |

### When the requester checks a bundle

| Option                                          | For                                                                                     | Against                                                                                                          |
| ----------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| After RECEIPT                                   | No change to `receiveFile`.                                                             | The sender gets a receipt and shows "delivered" for an answer the requester then refuses.                        |
| While it streams, as soon as the manifest is in | Refuses a wrong count or kind early.                                                    | A streaming parser in the receive loop. The sizes can still only be checked against the whole bundle at the end. |
| After END, before RECEIPT                       | A refused bundle gets no receipt. One small hook in `receiveFile` that checks the blob. | The whole bundle is received before it is refused.                                                               |

### A one-field form

| Option                       | For                                                                                            | Against                                        |
| ---------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| A bundle of one              | One shape for every form.                                                                      | A one-field file loses streaming to disk.      |
| A plain transfer, as in 0107 | A large file still streams to disk under its own name. The CLI's one-field forms keep working. | Two shapes: the requester checks which it got. |

### The form's size

| Option                                           | For                                                     | Against                                                                      |
| ------------------------------------------------ | ------------------------------------------------------- | ---------------------------------------------------------------------------- |
| A larger FORM                                    | Room for more or longer labels.                         | A frame change and a floor bump, for more fields than anyone has asked for.  |
| 10 fields, and labels must be well-formed UTF-16 | The worst form fits 0107's 2048 bytes. No frame change. | A label with a lone surrogate is refused, which a person typing never makes. |

### Ordering, removing and filling fields

| Option                        | For                                                        | Against                                                                               |
| ----------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Drag and drop                 | Familiar with a mouse.                                     | Needs a keyboard and screen reader path anyway, and more code.                        |
| Move up and Move down buttons | Work with a keyboard and a screen reader as plain buttons. | A field moves one place per press.                                                    |
| Optional fields               | The requester can ask for "anything else".                 | A bundle with gaps, a way to mark them and a check for them. Nobody has asked for it. |
| Every field required          | One rule: the bundle has one item per field, in order.     | A submitter who lacks one item can't submit the rest.                                 |

### A refused bundle and the pin

| Option                     | For                                                          | Against                                                                                                     |
| -------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Keep the pin               | The same sender can try again.                               | A sender whose answer was refused holds the link, and the requester must press "Wait for a new sender".     |
| Clear the pin on a refusal | The link serves the next sender, as before the first ACCEPT. | A refused sender may pair again and offer again, which the requester again sees and chooses to take or not. |

### The CLI

| Option                                                  | For                                                                 | Against                                                                            |
| ------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `fidant submit` and `fidant request` handle bundles now | Parity in one pull request.                                         | A larger change: argument syntax for several fields, a bundle written to a folder. |
| Keep FID-759 and FID-760 as gaps                        | The web pages ship; no frame change, so released CLIs keep working. | `fidant submit` still refuses a form of several fields and points to a browser.    |

## Decision

A form has up to 10 fields, all required. A one-field form is answered by a plain transfer, as in 0107. A form of two or more is answered by one plain transfer of a bundle file: a manifest, then the items. The requester holds it in memory, checks it against its own form before it sends RECEIPT, and lists each item under its label. No frame changes.

1. **Fields.** `MAX_FIELDS` is 10. `isLabel` also requires `label.isWellFormed()`, so a label has no lone surrogate. The worst form, 10 labels of 60 code units of 3 UTF-8 bytes each, fits `FORM_PADDED_BYTES` (2048), and a test in `packages/transfer/src/form.test.ts` checks it. FORM's layout doesn't change.
2. **The bundle format** (`packages/transfer/src/bundle.ts`). A bundle is a plain transfer whose META has the name `BUNDLE_NAME` (`bundle`) and the type `BUNDLE_TYPE` (`application/x-fidant-bundle`). Its bytes are:
   - the manifest's byte length, a big-endian u32;
   - the manifest, UTF-8 JSON `[[name, type, size], ...]`, one entry per field in the form's order. A text item is `[TEXT_NAME, TEXT_TYPE, bytes]`, so `isTextOffer` tells a text from a file;
   - the items' bytes, back to back, in the same order.

   `bundleOf(items)` builds it as a `File` from the header and the items, by reference, with no copy.

3. **Reading a bundle.** `readBundle(blob, fields)` returns each item with its field's label and kind, its name, type, size and a slice of the blob, or nothing unless all of these hold: the manifest length is at most 16 KiB; the manifest parses to a list of `[string, string, number]`; it has one entry per field; each entry's kind matches its field in order, a text field's entry passes `isTextOffer` and is at most `MAX_TEXT_BYTES`, and a file field's entry is not a text and passes `fileProblem`; every size is a safe integer of 0 or more; and the header and the sizes add up to the blob's size exactly.
4. **The check before RECEIPT.** `receiveFile` takes an optional `check(blob)`. After END matches the checksum and the sink closes, it calls `check`. When `check` refuses, it sends no RECEIPT and ends as a mismatch failure. The requester's page passes `async (blob) => (await readBundle(blob, fields)) !== undefined` for a bundle. The sender never sees "delivered" for a refused bundle.
5. **What the requester accepts.** A one-field form accepts a plain offer of its kind and refuses a bundle (0107 point 7). A form of two or more accepts only an offer of `BUNDLE_TYPE`. Anything else, and a bundle that `readBundle` refuses, ends with "The sender's reply doesn't match this request". The text says nothing was kept, in English and Swedish.
6. **The requester's page.** The offer lists the form's own labels above Receive. Receive takes the bundle into memory (`BlobSink`), with or without a save picker, and shows the memory warning when the bundle is over 256 MB (`BLOB_WARN_BYTES`). When it is done, the page lists each item under its label: a file with its name, its size and a Download button, which doesn't click itself; a text in the shown-text box with Copy. A one-field form streams to disk as before.
7. **A refused bundle unpins.** When the requester's page refuses a bundle, it clears the pin that its Receive set, so the link serves the next sender, as before the first ACCEPT.
8. **The submit page.** A form of 2 to `MAX_FIELDS` fields shows one input per field, labelled with the field's label: a file input, or a text box with the secret box's settings (spellcheck, autocomplete, autocorrect, writing suggestions and translation off). Every field is required. Once every file passes `fileProblem` and every text fits, the page builds the bundle with `bundleOf` and hands it to `onForm`, built and hashed once as in 0107 point 9. A bundle that `fileProblem` calls too big is refused like a file. A form of more than `MAX_FIELDS` fields, or with a kind the page doesn't know, says to reload.
9. **The requester's form builder.** Each field has a stable ID, used as its key and in its element IDs, and Move up and Move down buttons, off at the ends. After a move, focus stays on the moved field's button, or on its other move button when the first turns off. + is off at 10 fields.
10. **The CLI.** No change. `fidant submit` still refuses a form of more than one field and points to a browser (gap FID-760), and `fidant request` still sends a fixed one-field form (gap FID-759). No frame and no META field changes, so `FRAME_VERSION` and `MINIMUM_CLI` stay, and released CLIs keep working.
11. **The leak model.** No exception is added or widened. The manifest holds the items' names, types and sizes, which are class M; it travels only inside the bundle's encrypted CHUNKs, like a file's bytes. The META of a bundle carries the fixed name `bundle` and type, inside the encrypted META as before. Labels stay where 0107 point 13 puts them. The e2e spec watches every label it types with `leaks.watchText`, and the file names and contents as the other specs do.

### Replacements

| Record | Where it says                                                                                                                        | Read                                                                                                                                                                                     |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0107   | Point 1: "`MAX_FIELDS` is 1 until FID-758 raises it", and a label is 1 to 60 characters that `hasForbiddenCharacters` doesn't refuse | `MAX_FIELDS` is 10. A label is also well-formed UTF-16, with no lone surrogate (this record's point 1).                                                                                  |
| 0107   | Point 7: "How several fields travel together is FID-758's"                                                                           | A form of two or more fields is answered by one plain transfer of a bundle (this record's points 2 to 6). The requester checks it before RECEIPT and refuses a mismatch with no RECEIPT. |
| 0107   | Point 8: step 1 has a + that offers File and Text, and each item a label and a Remove button                                         | Each item also has Move up and Move down. + is off at 10 items (this record's point 9).                                                                                                  |
| 0107   | Point 9: the submit page "shows each field under its label", "a file field takes one file", and Submit hands the payload to `onForm` | A form of several fields shows one input per field under its label, all required, and Submit hands `onForm` the bundle of them, built once (this record's point 8).                      |
| 0107   | Point 11: the page pins the sender's key at its first ACCEPT, and "Wait for a new sender" clears the pin                             | The same, and a bundle the page refuses also clears the pin (this record's point 7).                                                                                                     |

## Consequences

- A requester can ask for up to 10 files and texts in one link, and gets them in one transfer under its own labels.
- A form of several fields holds the whole answer in the requester's tab memory. A large bundle can fill it. The page warns above 256 MB, but doesn't refuse. A one-field form still streams to disk.
- A bundle is received in full before it is checked, so a hostile or broken sender can make the requester download a bundle it then refuses. It gets no RECEIPT, the pin clears, and nothing is kept.
- A refused sender can pair again and offer again. The requester sees each offer and chooses whether to take it, as before its first ACCEPT.
- The bundle's total size travels in the encrypted META as any file's does, and the network sees about as many bytes as for one file of that size. The number of items and their sizes are inside the encrypted CHUNKs.
- A submitter who lacks one item can't submit the others. A requester who wants something optional makes a second request.
- No CLI floor bump. `fidant submit` can't answer a form of several fields until FID-760, and `fidant request` can't ask for one until FID-759. `apps/cli/src/parity.ts` keeps both gaps, worded for this record.
- `docs/how-fidant-works.md` describes the bundle under "Requesting a file" and its traces under "Every path and its traces": the form of up to 10 fields, the bundle in memory, the check before RECEIPT and the cleared pin. The `technical` text, the traces explorer's text, `/how/cli` and, wherever they describe requests, `/privacy` and `/security` say the same.
