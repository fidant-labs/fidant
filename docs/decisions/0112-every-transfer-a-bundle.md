# 0112: Every transfer is a bundle

- Status: Proposed
- Date: 2026-12-08
- Linear: FID-779

## Context

- 0111 makes every send to a recipient link (`/r/`) a bundle, one item included, and leaves request answers as they were: a one-field form is answered by a plain transfer, a form of several fields by a bundle (0111 point 5). Here a plain transfer, or a plain offer, is one whose META isn't a bundle's, so it carries one file or one text under its own name and type.
- 0111 point 5 lets the receive page refuse a plain offer on `/r/` only once `MINIMUM_CLI` is 0.10.0 or more and no older send page is still open, and asks the record that removes the plain path to say how long it waited.
- A one-field answer goes plain from the submit page, from a request link pasted into the send page (`plain()` in `apps/web/src/send/SendPage.tsx`) and from `fidant submit` (`plain` in `apps/cli/src/sender.ts`). A form of several fields is answered with `bundleOf` (`apps/web/src/send/form-fill.ts`).
- The requester's page checks a one-field offer's kind against its field when the offer arrives (`answersForm` in `apps/web/src/lib/receive-problem.ts`). A mismatch is declined. A file offer shows Download and streams to disk, through the save picker where the browser has one. A text offer shows Show. A form of several fields shows Receive, takes the bundle into memory (`BlobSink`) and checks it with `readBundle` before RECEIPT (0109 points 4 to 6). A group request takes a text answer at its offer, without a click, when `takesGroupOffer` passes.
- The receive page already reads a sent bundle as it streams (0111 point 1). `BundleSink` (`packages/transfer/src/bundle.ts`) checks the manifest once it is in, takes at most `maxItems` items and calls `open(entries)` for one sink per item. A `ReceiveError` that `open` throws ends the receive with its own reason.
- An offer of a bundle says nothing about what is inside. The manifest arrives in the first CHUNK, after ACCEPT. DECLINE answers only the offer (0111 point 6), so once a receiver has accepted it can't decline.
- `fidant request` takes only a plain file. It makes the file under META's name before it sends ACCEPT (`createFileSink` in `apps/cli/src/save-file.ts`), declines a text offer and exits 20 (0106, "Saving"). A bundle offered to it today is saved whole, header and manifest included, as a file named `bundle`.
- `receiveFile` (`packages/transfer/src/receive-file.ts`) ends as `peer-outdated` only when INIT names an older `FRAME_VERSION`. The page then says "The sender's Fidant is out of date" and asks the sender to reload or upgrade the CLI. `fidant request` says the sender's page or CLI is older and exits 21.
- `FRAME_VERSION` is 6, `MINIMUM_CLI` is 0.9.0 (`packages/transfer/src/cli-floor.ts`) and `apps/cli` is 0.10.0, which FID-773's merge releases. 0.10.0 still answers a one-field form plain. 0055 asks a pull request that breaks a form a released CLI uses to bump the CLI's version and raise the floor to it. A published release can't be replaced (0075).
- Several items into a picked folder (`showDirectoryPicker`) is FID-774's.

## Options considered

### Where the refusal of a plain offer lives

| Option                 | For                                                                                                        | Against                                                                                           |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| In `receiveFile`       | One check for the receive page, the request page and `fidant request`. The plain receive paths can all go. | The transfer core decides what an offer may be, so a test of `receiveFile` must send bundles too. |
| In each caller's offer | The core stays as it is.                                                                                   | Three places to keep the same rule, and each keeps code for an offer it only refuses.             |

### How a plain offer is refused

| Option          | For                                                                                                                          | Against                                                                                                                          |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| DECLINE         | The sender hears an answer at once.                                                                                          | The sender reads it as the recipient's choice, and a CLI sender without the menu exits 20. Nothing tells either side to upgrade. |
| `invalid`       | An existing failure.                                                                                                         | It says the sender sent broken data, when it only sent an older form.                                                            |
| `peer-outdated` | An existing failure, with text on the page and in the CLI that says what to do: reload the sender's page or upgrade the CLI. | The sender gets no ACCEPT or DECLINE and sees the connection end.                                                                |

### `FRAME_VERSION`

| Option       | For                                                                                                                          | Against                                                                                                                                                |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Bump it to 7 | INIT refuses an older sender before any offer, both ways, so a receive page loaded before the release is told to reload too. | No frame changes. Every page and CLI on 6 stops, the senders that already send bundles to `/r/` included. `cli-floor.test.ts` needs the pair recorded. |
| Keep it at 6 | The META check refuses exactly what changed. Senders that already send bundles keep working.                                 | A receiver loaded before the release still takes a plain offer, and reads a bundle where it expected a plain answer.                                   |

### A one-field form

| Option                                 | For                                                                                         | Against                                                                                                                  |
| -------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Stream the bundle, as a send does      | A large file still streams to disk under its own name, on the page and in `fidant request`. | The kind is known only after Receive, once the manifest is in, so a mismatch is found after ACCEPT, not at the offer.    |
| In memory, as a form of several fields | One path for every request answer, checked by `readBundle` before RECEIPT.                  | A large file fills the tab's memory, where it streams to disk today. `fidant request` would hold a whole file in memory. |

### A form of several fields and a group request

| Option                          | For                                                             | Against                                                                               |
| ------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| In memory, as 0109 point 6 says | No change: `readBundle` checks the whole bundle before RECEIPT. | A large bundle still fills the tab's memory.                                          |
| Stream the items to disk        | No memory limit.                                                | Needs the folder picker, which is FID-774's, and a check before each item is written. |

### A secret sent to `fidant request`

| Option              | For                                                                                                       | Against                                                                                                                               |
| ------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Exit 20, declined   | Scripts that read 20 keep their meaning.                                                                  | The CLI accepted the bundle before the manifest showed a text, and DECLINE answers only the offer. It would call a failure a decline. |
| Exit 21, a mismatch | It is what happened: the answer doesn't match the request, as the page says "doesn't match this request". | A script that handled 20 for a secret gets 21.                                                                                        |

### The CLI's version

| Option                            | For                                                                  | Against                                                                                                          |
| --------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Fold the change into 0.10.0       | One release and one floor raise.                                     | FID-773's merge releases 0.10.0, which answers one-field forms plain, and a published release can't be replaced. |
| 0.11.0, with `MINIMUM_CLI` 0.11.0 | Every CLI above the floor sends only bundles and takes only bundles. | Every 0.9.0 and 0.10.0 user must upgrade.                                                                        |
