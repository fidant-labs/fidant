# 0108: Request bundles

- Status: Proposed
- Date: 2026-12-07
- Linear: FID-758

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
