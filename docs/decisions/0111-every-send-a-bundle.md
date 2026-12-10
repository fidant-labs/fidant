# 0111: Every send is a bundle

- Status: Accepted
- Date: 2026-12-08
- Linear: FID-773
- Features: send, cli, handoff, cli-release

This record amends 0110 (`0110-one-send-page.md`) and 0109 (`0109-request-bundles.md`): read the points of them that "Replacements" below lists with those replacements, from FID-773's merge. It changes nothing in what counts as a leak (see point 8).

## Context

- 0110 point 5 says the page and the CLI send every transfer as a bundle, one item included, and the receiver writes each item to disk as it arrives. It also says FID-773 raises `MINIMUM_CLI` and says when the plain path goes.
- A bundle (0109 point 2, `packages/transfer/src/bundle.ts`) is a plain transfer whose META has the name `BUNDLE_NAME` (`bundle`) and the type `BUNDLE_TYPE` (`application/x-fidant-bundle`). Its bytes are the manifest's length as a big-endian u32, the manifest, UTF-8 JSON `[[name, type, size], ...]`, then the items back to back. No frame change is needed to send one item this way.
- `readBundle` reads a bundle only once all of it is in a `Blob`, and checks it against a request's fields. Only a request form of two or more fields sends a bundle today, and the requester holds it in memory (0109 point 6).
- The receive page streams a plain file to disk through the save picker (`FileSystemSink`, `apps/web/src/lib/sink.ts`) where the browser has `showSaveFilePicker`, which is desktop Chromium. It calls the picker when the recipient presses Download, inside that click. Elsewhere it holds the file in memory (`BlobSink`) and warns above `BLOB_WARN_BYTES` (256 MB).
- META is encrypted and carries the name, type and size. The offer shows them before the recipient presses Download, Show or Receive. ACCEPT follows that press, and the first CHUNK only follows ACCEPT.
- A lone secret is `secret.txt` of type `TEXT_TYPE`, at most `MAX_TEXT_LENGTH` (10,000) UTF-16 code units, so at most 30,000 UTF-8 bytes. The sender sets `minChunkBytes: MAX_TEXT_BYTES` (32 KiB). The controller then refuses a connection on which `textFitsOneChunk` is false, judged by `MAX_TEXT_BYTES`, not by this secret's length (`packages/transfer/src/sender-controller.ts`). `paddedLength` rounds the size up with Padmé and then to a whole chunk, so a secret takes exactly one CHUNK. A secret offer shows Show and Decline, and Decline sends DECLINE, which ends a CLI sender without the menu with exit 20 (`apps/cli/src/exit-codes.ts`).
- `receiveFile` keeps a dropped part for "Try again" unless the META passes `isTextOffer`. A bundle's META never does.
- The send page and the receive page both show the SHA-256 of what was sent, in hex: the send page once it has hashed the payload, the receive page as "SHA-256, checked".
- `MINIMUM_CLI` is 0.9.0 (`packages/transfer/src/cli-floor.ts`), and `apps/cli` is 0.9.0. A released CLI receives only with `fidant request`, on a request link, never on a recipient link (`/r/`). Only the receive page opens `/r/`, and the CDN serves its current release.
- The send page takes a file from `fidant browser` as a `FileSource` that isn't a `Blob` (`HandedFile`, `apps/web/src/lib/local-file.ts`), so `bundleOf`, which builds a `File` from `File` items, can't take it.

## Options considered

### What the offer shows

| Option                                       | For                                                                                                              | Against                                                                                                                                                                      |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A hint in META's name, such as `bundle.text` | The offer can tell a secret from a file at once, as today.                                                       | A new META form that released receivers don't read. It says what is inside before the manifest does, and the two can disagree.                                               |
| Read the manifest before Receive             | The offer names each item.                                                                                       | The manifest is in the first CHUNK, which comes only after ACCEPT. For a lone secret, that CHUNK holds the secret too, so the page has it before the recipient said yes.     |
| A two-step offer                             | No format change. The offer shows the sender's name and the total size. The manifest arrives only after Receive. | The recipient presses Receive before knowing whether it is a file or a secret. A save picker must open after the manifest, with only what is left of the click's activation. |

### Which checksum the pages show

| Option              | For                                                                       | Against                                                                                                                                       |
| ------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| The item's checksum | It equals `shasum -a 256` of the saved file.                              | A second hash of every item on both sides, which the transfer doesn't check. A file sent alone is hashed twice, a large file at a large cost. |
| The bundle's        | The one END carries and the receiver checks. One hash per send, as today. | It no longer equals `shasum -a 256` of the saved file.                                                                                        |

### The CLI floor

| Option                        | For                                                                                                                                                                     | Against                                                                                                    |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Raise `MINIMUM_CLI` to 0.10.0 | 0110 point 5 asks for it.                                                                                                                                               | Every 0.9.0 user must upgrade for a change that breaks nothing they do.                                    |
| Bump the version only         | No released CLI receives the new form: request answers stay plain, and bundles go only to `/r/`, which only the current receive page opens. `FRAME_VERSION` stays at 6. | The receive page keeps the plain path for recipient links while 0.9.0 and older send pages can still send. |

### Several files into a folder

| Option     | For                                                                                           | Against                                                                                 |
| ---------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| In FID-773 | The streaming reader and the folder picker land together.                                     | Nothing sends more than one item until FID-774, so the folder path would ship untested. |
| In FID-774 | It lands with the sends that need it and their tests. The reader is built for many items now. | FID-773 refuses a sent bundle of more than one item, until FID-774 raises the limit.    |

## Decision

Every send to a recipient link is a bundle, one item included. The receive page reads the bundle's manifest as it streams, after Receive, and streams a lone file to disk where it can. Request answers stay as they are. No frame changes.

1. **The offer.** A bundle offer shows the sender's name, the total size, Receive and Decline, and nothing about what is inside. Decline sends DECLINE, as today. After Receive the manifest arrives in the first CHUNK, and then:
   - a secret goes to memory (`BlobSink`) and shows as a secret does today. It never opens a save picker, and a dropped secret keeps no part for "Try again";
   - a file, where the browser has `showSaveFilePicker`, opens the picker at once, inside what is left of Receive's activation. When the picker throws `SecurityError` or `NotAllowedError`, the activation has lapsed. Then, and when the recipient cancels the picker, the page shows "Save <name>", whose click opens it, and Stop;
   - a file elsewhere goes to memory (`BlobSink`), with the warning above 256 MB.

   Credit stops while the page waits for the picker, so at most `CREDIT_WINDOW_CHUNKS` (128) CHUNKs wait in memory meanwhile. Stop and every other end of the attempt also end the wait.

2. **The checksum.** The send page and the receive page show the bundle's SHA-256, the one END carries and the receiver checks. It no longer equals `shasum -a 256` of the saved file.
3. **The sender.** The send page and `fidant send` send a file or a secret to a recipient link as a bundle of one item. `bundleSource` in `bundle.ts` builds a bundle from any `FileSource`, the handed file of `fidant browser` included, reading each item's slices only when sent. A secret's bundle keeps `minChunkBytes: MAX_TEXT_BYTES`. Its header and manifest take about 55 bytes, so the longest secret's bundle is about 30,060 bytes, which Padmé rounds to 30,720, within `MAX_TEXT_BYTES`: it still goes in exactly one CHUNK, and its length doesn't show.
4. **The receiver.** The receive page reads a bundle as it streams. Before it writes an item, it checks the manifest: at most 16 KiB, a list of `[name, type, size]`, at most one item for now (point 7), a text item that passes `isTextOffer`, a file item that is not a text and passes `fileProblem`, and a header and sizes that add up to META's size exactly. A bundle that fails the check, or ends before its items do, fails as invalid, sends no RECEIPT, aborts the item's sink and removes the file the picker made, where the browser can.
5. **Request answers stay plain.** The submit page, `fidant submit` and a request link pasted into the send page answer a one-field form with a plain transfer, as 0107 point 7 and 0109 point 5 say, and a form of several fields with a bundle, held in memory, as 0109 point 6 says. The receive page keeps taking a plain offer on `/r/` from released CLIs and from send pages loaded before this change. It may refuse a plain offer on `/r/` only once `MINIMUM_CLI` is 0.10.0 or more, and the pages have sent bundles long enough that no older send page is still open. The record that removes the plain path says how long it waited.
6. **Stop after Receive.** Stop, on the page after Receive, ends the attempt the way a dropped connection does, not as a decline, because DECLINE answers only the offer. The sender sees the transfer interrupted, the link stays usable, and the recipient can press Try again. A CLI sender waits for the recipient again, as after any drop.
7. **The CLI's version.** `apps/cli` goes to 0.10.0. `MINIMUM_CLI` stays at 0.9.0 and `FRAME_VERSION` at 6. Several files into a folder (`showDirectoryPicker`) is FID-774's. The reader takes any number of items, and FID-773 lets a sent bundle hold one.
8. **The leak model.** No exception is added or widened. The manifest holds the item's name, type and size, and travels only inside the bundle's encrypted CHUNKs (0109 point 11). META carries the fixed name and type of a bundle, encrypted as before.

### Replacements

| Record | Where it says                                                                                                                                 | Read                                                                                                                                                                                                           |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0110   | Point 5: "The page and the CLI send every transfer as a bundle (0109's format), one item included"                                            | Every send to a recipient link. Request answers stay plain for one field (this record's point 5).                                                                                                              |
| 0110   | Point 5: one file through the save picker, "several into a picked folder where the browser has a folder picker (Chromium)"                    | One file through the save picker, opened after Receive once the manifest is in (this record's point 1). Several into a folder is FID-774's, and FID-773 refuses a sent bundle of more than one item (point 7). |
| 0110   | Point 5: "The receiver keeps accepting a plain transfer of one item, from released CLIs, until `MINIMUM_CLI` passes every CLI that sends one" | Request answers stay plain. `/r/` keeps accepting a plain offer until the rule in this record's point 5 holds.                                                                                                 |
| 0110   | Point 5: "FID-773 bumps the CLI's version, raises `MINIMUM_CLI` as `cli-floor.ts` requires, and says when the plain path goes"                | FID-773 bumps `apps/cli` to 0.10.0 and leaves `MINIMUM_CLI` at 0.9.0 (this record's point 7). This record's point 5 says when the plain path on `/r/` may go.                                                  |
| 0110   | "Consequences": "The receive code holds two paths, bundle and plain, until the floor passes the CLIs that send plain transfers"               | The receive page holds both for good, because request answers stay plain, and on `/r/` until this record's point 5 holds.                                                                                      |
| 0109   | Point 2: the manifest has "one entry per field in the form's order", and `bundleOf(items)` builds the bundle                                  | The same for a request answer. A send to a recipient link has one entry per item, and `bundleSource` builds it from any `FileSource` (this record's point 3).                                                  |

## Consequences

- A file sent alone still streams to disk where the browser has a save picker, now as a bundle of one. A secret sent alone still takes exactly one CHUNK.
- The offer no longer says whether a file or a secret is waiting. The recipient learns it after Receive.
- Where Receive's activation lapses before the manifest arrives, the recipient clicks once more, on "Save <name>".
- A recipient who presses Stop in the save view interrupts the transfer for the sender, where Decline before Receive declines it. Only Decline ends a CLI sender without the menu, with exit 20.
- The checksum on both pages is the bundle's. Someone who checks the saved file with `shasum -a 256` gets another value.
- For the minutes between a release and the end of the CDN's invalidation, a receive page loaded before the release can get a bundle from a newer sender. It saves it as a file named `bundle`, header and manifest included. We accept that window.
- The receive page holds the plain path and the bundle path. The plain path on `/r/` goes only as point 5 says.
- FID-774 builds the folder picker and raises the item limit for sent bundles, with `fidant send <file>... [--secret]`.
- FID-773's pull request updates `docs/how-fidant-works.md`, the `technical`, traces and `/how/cli` text and `docs/features.md` for the bundle on every send.
