# 0112: Every transfer is a bundle

- Status: Accepted
- Date: 2026-12-08
- Linear: FID-779

This record amends 0111 (`0111-every-send-a-bundle.md`), 0109 (`0109-request-bundles.md`), 0107 (`0107-request-forms.md`) and 0106 (`0106-cli-request.md`): read the points of them that "Replacements" below lists with those replacements, from FID-779's merge. It changes nothing in what counts as a leak (see point 10).

## Context

- 0111 makes every send to a recipient link (`/r/`) a bundle, one item included, and leaves request answers as they were: a one-field form is answered by a plain transfer, a form of several fields by a bundle (0111 point 5). Here a plain transfer, or a plain offer, is one whose META isn't a bundle's, so it carries one file or one text under its own name and type.
- 0111 point 5 lets the receive page refuse a plain offer on `/r/` only once `MINIMUM_CLI` is 0.10.0 or more and no older send page is still open, and asks the record that removes the plain path to say how long it waited.
- A one-field answer goes plain from the submit page (`plain()` in `apps/web/src/send/SendPage.tsx`) and from `fidant submit` (`plain` in `apps/cli/src/sender.ts`). A form of several fields is answered with `bundleOf` (`apps/web/src/send/form-fill.ts`).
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

## Decision

Every transfer is a bundle: a send to a recipient link, as 0111 made it, and every answer to a request, a one-field form's included. `receiveFile` refuses any other offer as `peer-outdated`, and the plain receive paths go. No frame changes.

1. **The senders.** The send page, the submit page, `fidant send` and `fidant submit`, `--secret` included, send only bundles, built with `bundleOf` or `bundleSource`. A one-field answer is a bundle of one item. A text's bundle keeps `minChunkBytes: MAX_TEXT_BYTES`, so a lone text still goes in exactly one CHUNK (0111 point 3). The plain payloads go.
2. **The refusal.** `receiveFile` refuses a META whose name isn't `BUNDLE_NAME` or whose type isn't `BUNDLE_TYPE`, and ends as `peer-outdated`. It does so before `onOffer`: it sends neither ACCEPT nor DECLINE and writes nothing. The sender sees the connection end. The page shows "The sender's Fidant is out of date", and `fidant request` says the sender's page or CLI is older and exits 21. The plain receive paths go from the receive page, the request page and `fidant request`.
3. **`FRAME_VERSION` stays at 6.** The META check refuses exactly the plain offer, and the floor (point 8) stops every CLI that sends one.
4. **A one-to-one request of one field** streams, as a send does (0111 point 1). The offer shows the sender's name, the total size, the form's labels, Receive and Decline. Receive pins the sender (0107 point 11). Once the manifest is in, the page checks that the lone item's kind is its field's: a text for a text field, a file for a file field. A mismatch fails as `mismatch` before anything is written: no RECEIPT, the pin clears (0109 point 7) and the page says "The sender's reply doesn't match this request". When the kinds match, a text goes to memory, and a file to the save picker or to memory, as 0111 point 1 says for a send.
5. **A form of several fields, and a group request,** stay in memory, as 0109 point 6 and 0108 point 2 say, until FID-774's folder picker: the bundle goes to `BlobSink`, and `readBundle` checks it before RECEIPT. A group request takes a bundle at its offer, without a click, only when its size is at most `maxTextBundleBytes` for its number of fields.
6. **The checksum.** The pages on both sides of a request show the bundle's SHA-256, the one END carries and the receiver checks, as 0111 point 2 says for a send. It no longer equals `shasum -a 256` of a saved file.
7. **`fidant request`** accepts a bundle offer and reads it with `BundleSink`, `maxItems` 1. It makes the file when the manifest arrives, after ACCEPT, under the item's name made safe by `safeName`, and writes each CHUNK to it as it arrives. stderr shows the item's name and size. A text item ends as `mismatch` before any file is made: no RECEIPT, exit 21. A bundle of more than one item fails as invalid, exit 21. `fidant request` no longer exits 20. `--wait` stops at the accept.
8. **The CLI's version.** `apps/cli` goes to 0.11.0, and `MINIMUM_CLI` to 0.11.0, because 0.10.0 still answers a one-field form plain. Older CLIs stop at start and are told to upgrade (0055).
9. **The wait that 0111 point 5 asked for.** None beyond the floor raise. A page loaded before this release still answers a one-field request plain, and a send page loaded before FID-773's release still sends plain to `/r/`. Either transfer now ends as `peer-outdated`, which tells the sender to reload. A CLI started before the release keeps running until its run ends, since it reads the floor only at start. We accept that window.
10. **The leak model.** No exception is added or widened. A request answer's manifest holds its items' names, types and sizes, and travels only inside the bundle's encrypted CHUNKs (0109 point 11). META carries the fixed name and type of a bundle, encrypted as before.

### Replacements

| Record | Where it says                                                                                                                                                                                   | Read                                                                                                                                                                                   |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0111   | Point 5: "Request answers stay plain", a one-field form is answered "with a plain transfer", and "The receive page keeps taking a plain offer on `/r/`"                                         | Every request answer is a bundle, and `receiveFile` refuses a plain offer everywhere as `peer-outdated` (this record's points 1 and 2). This record's point 9 says how long it waited. |
| 0111   | Point 7: "`MINIMUM_CLI` stays at 0.9.0"                                                                                                                                                         | `MINIMUM_CLI` is 0.11.0, and `apps/cli` 0.11.0 (this record's point 8).                                                                                                                |
| 0111   | "Replacements", on 0110 point 5: "Request answers stay plain for one field" and "Request answers stay plain. `/r/` keeps accepting a plain offer until the rule in this record's point 5 holds" | Every send and every request answer is a bundle, and no receiver accepts a plain offer (this record's points 1 and 2).                                                                 |
| 0111   | "Replacements", on 0110 point 5: FID-773 "leaves `MINIMUM_CLI` at 0.9.0"                                                                                                                        | FID-779 raises it to 0.11.0 (this record's point 8).                                                                                                                                   |
| 0111   | "Replacements", on 0110's "Consequences": "The receive page holds both for good, because request answers stay plain"                                                                            | The receive code holds only the bundle path (this record's point 2).                                                                                                                   |
| 0111   | "Consequences": "The receive page holds the plain path and the bundle path. The plain path on `/r/` goes only as point 5 says."                                                                 | The plain path is gone (this record's point 2).                                                                                                                                        |
| 0109   | Point 2, as 0111 replaced it: one entry per field in the form's order, "The same for a request answer"                                                                                          | The same for every request answer, a one-field form's included (this record's point 1).                                                                                                |
| 0109   | Point 4: "The requester's page passes `async (blob) => (await readBundle(blob, fields)) !== undefined` for a bundle"                                                                            | For a form of several fields and for a group request. A one-to-one request of one field checks its item's kind as the manifest arrives (this record's points 4 and 5).                 |
| 0109   | Point 5: "A one-field form accepts a plain offer of its kind and refuses a bundle (0107 point 7). A form of two or more accepts only an offer of `BUNDLE_TYPE`."                                | Every form accepts only a bundle, and a plain offer ends as `peer-outdated`. A one-field form's bundle holds one item of its field's kind (this record's points 2 and 4).              |
| 0109   | Point 6: "The offer lists the form's own labels above Receive", for a form of several fields, and "A one-field form streams to disk as before"                                                  | Every request's offer lists the labels. A one-to-one request of one field streams as a send does, after Receive (this record's point 4).                                               |
| 0107   | Point 7: "A one-field form is answered by a plain transfer", and "The requester checks the offer's kind against its field before it shows it"                                                   | By a bundle of one item. The requester checks the item's kind once the manifest arrives, after Receive, and fails a mismatch with no RECEIPT (this record's points 1 and 4).           |
| 0107   | Point 11, as 0108 amends it: the page pins the sender's key "at its first ACCEPT, when its user presses Download, Show or Receive"                                                              | At its first ACCEPT, when its user presses Receive, the only button an offer has besides Decline (this record's point 4).                                                              |
| 0106   | "Decision": `fidant request` "declines a shared secret"                                                                                                                                         | It fails a reply that holds a text, with exit 21 (this record's point 7).                                                                                                              |
| 0106   | "stderr": "the offer's name, its size"                                                                                                                                                          | The item's name and size from the manifest, once it arrives (this record's point 7).                                                                                                   |
| 0106   | "Saving", "The name": "META's name is untrusted"                                                                                                                                                | The manifest's item name is untrusted, and `safeName` makes it safe as before. META's name is always `bundle` (this record's point 7).                                                 |
| 0106   | "Saving", "No partial file": "The file is made when the offer arrives, before the CLI accepts it"                                                                                               | The file is made when the manifest arrives, after the CLI accepts. Every failure still closes and removes it (this record's point 7).                                                  |
| 0106   | "Saving": "A shared secret is declined: the CLI sends DECLINE, prints a line saying it can't receive a secret yet, and exits 20"                                                                | A reply that holds a text ends as a mismatch before any file is made: no RECEIPT, exit 21. Receiving a secret is still FID-755 (this record's point 7).                                |
| 0106   | "Exit codes": "20: Declined: the sender offered a shared secret", and 21 for "a checksum that doesn't match, invalid frames, or a version that is too old on either side"                       | No 20. 21 also covers a reply that doesn't match the request, and a plain offer from an older sender (this record's points 2 and 7).                                                   |

## Consequences

- Every transfer has one shape on the wire, and every receiver has one path: a bundle, read as it streams or, for a form of several fields and a group request, in memory.
- A large file answering a one-field request still streams to disk, on the page where the browser has a save picker and in `fidant request`.
- The request page no longer knows at the offer whether a file or a text is coming. A sender that answers with the wrong kind is refused after Receive, not at the offer, and gets no RECEIPT. Only a broken or hostile sender does that: the submit page and `fidant submit` send what the form asks for.
- Every 0.9.0 and 0.10.0 CLI must upgrade to 0.11.0. A script that read exit 20 from `fidant request` for a secret gets 21.
- For a while after the release, a tab loaded before it can meet a newer peer. An older page that sends plain ends as `peer-outdated`, and reloading fixes it. An older request page, which can stay open for hours, refuses a one-field bundle as "doesn't match this request". A `fidant request` of 0.9.0 or 0.10.0 that is already running saves a one-field bundle whole as a file named `bundle`, header and manifest included. We accept these windows.
- The checksum both sides of a request show is the bundle's. Someone who checks a saved file with `shasum -a 256` gets another value.
- FID-774 adds the folder picker, which lets a form of several fields stream too.
- FID-779's pull request updates `docs/how-fidant-works.md`, the `technical`, traces and `/how/cli` text and `docs/features.md` for a bundle on every transfer.
