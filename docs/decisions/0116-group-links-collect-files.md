# 0116: Group links collect files

- Status: Accepted
- Date: 2026-12-08
- Linear: FID-778
- Features: request

This record amends 0084 (`0084-request-page.md`), 0107 (`0107-request-forms.md`), 0108 (`0108-group-requests.md`), 0112 (`0112-several-request-links.md`), 0114 (`0114-every-transfer-a-bundle.md`) and 0115 (`0115-request-choice-fields.md`): read the points of them that "Replacements" below lists with those replacements, from FID-778's merge. Every replacement is about group links only, so a one-person link keeps every rule it has. It changes nothing in what counts as a leak (see point 8).

## Context

- A group link (0108) lets anyone with it submit, as often as they like. It takes text fields, and choice fields since 0115. A form with a file field gets no group link (0112 point 1), and step 2 of the request page says why.
- 0108 point 2 kept files out because "a file submission would need a click to save, and the senders behind it would queue until the requester clicks". Some groups do send files that need end-to-end encryption, such as new hires' signed contracts or ID documents (0108, Option C). Today each of them needs a one-person link of its own, at most 8 waiting at a time (0112 point 4).
- How a group link takes its turns today:
  - Only one socket hosts a link ID. A second gets `already-hosted` and hosts again 5 s later (`REHOST_AFTER_MS`). A group's submit page lets go of the link once FORM arrives and hosts again only at Submit (0108 point 5).
  - The requester's card holds one parked `join`. After a submission it parks again at once, and after any other end it waits 5 s (`BUSY_RETRY_MS`, 0108 point 3).
  - So one sender's transfer holds the link, and every other sender waits for it to end.
- How a group link takes a submission today: the card takes the bundle at its offer, without a click, into memory (`BlobSink`), when `takesGroupOffer` passes, that is when its size is at most `maxTextBundleBytes` for its number of fields (0114 point 5). Before RECEIPT, `readBundle` checks it against the form, file items included, and `answersChoices` checks each choice. The card lists each answer as plain text under its field's label, with the sender's name marked as not verified. It stops at 100 submissions (`MAX_SUBMISSIONS`).
- A Blob from `BlobSink` always has the type `application/octet-stream` (`BLOB_TYPE`), whatever type the sender claims. The request page already saves an in-memory item of a several-field form with a Download button that makes an object URL and `<a download>` (`SaveLink`). Above 256 MiB (`BLOB_WARN_BYTES`), a page warns that a file held in memory costs about as much memory again (FID-7).
- `encodeFields` and `decodeFields` (`packages/transfer/src/form.ts`) throw for a group form with a file field. A released CLI of 0.12.0 or 0.13.0 that meets one reads it as an invalid form, and `fidant submit` ends its pairing and hosts again.
- `fidant request` makes only one-to-one requests: its group mode is FID-771. `fidant submit` answers a one-field form.

## Options considered

For each option: what the requester must do, how long a sender holds the link, and what changes on the wire.

### A. Take each submission's files into memory, without a click, with caps

A group link may ask for files. The card takes a submission at its offer into memory, as it takes texts today, when the bundle is at most a fixed size. It lists each file by name and size with a Download button, and nothing reaches the disk until its user presses it. The card stops collecting at 100 submissions or once its submissions hold a fixed total.

| For                                                                                                                                                           | Against                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No server, frame or signaling change. A sender holds the link only for its own transfer, as for a text, so the queue doesn't wait for the requester to click. | Files fill the tab's memory, so each submission and each link needs a cap, and larger files go to one-person links. Anyone with the link can fill the card with junk up to the cap, as they can with texts. |

### B. Let a file wait while others go ahead

A file submission waits for the requester's click while other senders submit beside it: several hosts or several parked joins on one link ID.

| For                                                       | Against                                                                                                                                                                                                        |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No size cap from memory: each file streams after a click. | A change to the server's one host and one parked `join` per link ID, so to the signaling messages, the server, the page and the CLI, and a raised `MINIMUM_CLI`. The requester must click once per submission. |

### C. Stream each file into a folder picked once

The requester picks a folder when the link starts collecting, and each submission's files stream into it without a click.

| For                                                      | Against                                                                                                                                                                                              |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No size cap from memory, and no click per file once set. | `showDirectoryPicker` is only in Chromium-based browsers, so other browsers still need A or D. Files from anyone with the link land on the requester's disk unseen. It overlaps FID-783's streaming. |

### D. Keep group links text only

Files from a group go on one-person links, as today.

| For               | Against                                                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Nothing to build. | A group that sends files needs one link per person, at most 8 waiting at a time, and a link to hand out to each person. |

## Decision

Option A. A group link takes each submission's files into the tab's memory at its offer, without a click, up to 32 MiB of files per submission, and stops collecting at 100 submissions or 256 MiB. Nothing reaches the disk until the requester presses Download. Taking turns stays as 0108 says.

1. **File fields on a group link.** A group link may ask for file fields, beside text and choice fields. Step 2 offers A group for any form, and step 1's + offers File, Text and Choice for every form. `encodeFields` and `decodeFields` no longer refuse a group form with a file field.
2. **Taken at the offer, up to 32 MiB of files.** The card takes a submission at its offer, without a click, as 0108 point 2 says for texts, when the bundle's size is at most `maxGroupBundleBytes(fields)`: `maxTextBundleBytes(fields.length)`, plus `MAX_GROUP_FILES_BYTES` (32 MiB) when the form has a file field (`packages/transfer/src/bundle.ts`). A bigger offer is declined, as one over the text cap is today. `readBundle` and `answersChoices` still check the whole bundle before RECEIPT.
3. **Saved only on a click.** The files stay in the tab's memory. The card lists each file under its field's label by its name, as plain text, and its size, with a Download button (`SaveLink`, as for an item of a several-field form). Nothing is written to disk until its user presses it. Remove, or closing the tab, frees the card's files.
4. **When a link is full.** A group link stops collecting at 100 submissions, as today, or once its submissions hold 256 MiB or more (`MAX_GROUP_LINK_BYTES`, the same as `BLOB_WARN_BYTES`), and says why. It then closes its socket for good, as at 100 submissions. The last submission can take it past 256 MiB, so one link holds at most 256 MiB plus one submission's 32 MiB of files. The caps are per link, since nothing one card does reaches another (0112 point 2).
5. **Senders check first.** The submit page and `fidant submit` refuse, before they send, a group submission whose files total more than 32 MiB, and say that a group link takes at most 32 MiB and that a larger file needs a one-person link. The requester's check in point 2 stays the guard.
6. **What the requester can trust.** As 0108 says for a group: no pin across submissions, no fingerprint field, and the sender's name marked as not verified. A file's name and type come from the sender and are untrusted: the Blob always has `BLOB_TYPE`, and the browser cleans the name when it saves. Anyone with the link can send a file, so a requester who needs to know who sent one uses a one-person link. While the card waits, nobody holds the link. A sender holds it only for its own transfer, at most 32 MiB of files. A sender that pairs and stalls still holds it, as 0108 accepts (FID-790).
7. **The CLI.** FID-771's group mode for `fidant request` follows the same rules: it takes a submission without a prompt, up to the same caps, and saves its files into its folder. `fidant submit` answers a one-field group form with a file field, and refuses a file over 32 MiB as point 5 says. `apps/cli` goes to 0.14.0 and `MINIMUM_CLI` to 0.14.0, because a released 0.12.0 or 0.13.0 reads a group form with a file field as invalid, and `fidant submit` then hosts the link again and again, holding it from other senders. `FRAME_VERSION` stays 6. A submit page loaded before the release reads such a form as invalid, as those CLIs do, until it reloads. We accept that window, as 0114 point 9 does.
8. **The leak model.** No exception is added or widened. A file travels only inside the encrypted CHUNKs of its submission's bundle, and its name, type and size only in the bundle's manifest (0109 point 11), as for a one-person link. The server sees the same log lines as for a text submission (0108). The e2e spec watches each sent file with `leaks.watch`, which covers its bytes, name and size.

### Replacements

From FID-778's merge, read these points with these replacements.

| Record | Where it says                                                                                                                                                                  | Read                                                                                                                                                                                                |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0084   | Point 2, as 0108 amends it: "A group request accepts each text submission at its offer without a click"                                                                        | A group link accepts each submission at its offer without a click, files included, up to `maxGroupBundleBytes`. Its files reach the disk only when its user presses Download (0116 points 2 and 3). |
| 0084   | Point 9, as 0108 amends it: a group request "closes its socket for good at Stop, at 100 submissions or when the tab closes"                                                    | Also once its submissions hold 256 MiB or more (0116 point 4).                                                                                                                                      |
| 0107   | Point 8, as 0108 amends it: "For a group, + offers only Text"                                                                                                                  | + offers File, Text and Choice for every form, and any form may get a group link (0116 point 1).                                                                                                    |
| 0107   | Point 11, as 0108 amends it: "A group request accepts each text submission at its offer without a click"                                                                       | Each submission, files included, up to `maxGroupBundleBytes` (0116 point 2).                                                                                                                        |
| 0108   | Point 2: "Text only, for now", and "File fields in a group request are left to a later issue"                                                                                  | A group request takes file, text and choice fields. It takes each submission at its offer without a click, keeps its files in memory and saves each only on a click (0116 points 1 to 3).           |
| 0108   | Point 3: "The page stops collecting when its user presses Stop, at 100 submissions, or when the tab closes"                                                                    | Also once its submissions hold 256 MiB or more (0116 point 4).                                                                                                                                      |
| 0108   | "Consequences": "A slow transfer holds up the queue, which text-only submissions keep short"                                                                                   | A transfer of up to 32 MiB of files holds up the queue, so a slow sender keeps the others waiting longer than a text does (0116 point 6).                                                           |
| 0112   | Point 1: "A form with a file field gets no group link, and step 2 says why (0108 point 2)"; and its replacement of 0108 point 1: "A form with a file field gets no group link" | Any form may get a group link (0116 point 1).                                                                                                                                                       |
| 0114   | Point 5: a group request takes a bundle at its offer "only when its size is at most `maxTextBundleBytes` for its number of fields"                                             | Only when its size is at most `maxGroupBundleBytes(fields)` (0116 point 2).                                                                                                                         |
| 0115   | Point 7: "Its + offers Text and Choice, and only a file field keeps Add link for a group off"; and its replacement of 0108 point 2                                             | + offers File, Text and Choice, and no field keeps Add link for a group off (0116 point 1).                                                                                                         |
| 0115   | Point 8: "`MINIMUM_CLI` stays 0.12.0"                                                                                                                                          | `MINIMUM_CLI` is 0.14.0, and `apps/cli` 0.14.0 (0116 point 7).                                                                                                                                      |

## Consequences

- One group link can collect files, such as signed contracts from a class of new hires, with one link for all and no click per submission.
- A submission's files are capped at 32 MiB, and a link at about 256 MiB. A larger file goes on a one-person link, which streams it to disk. Eight waiting group links can hold about 2.3 GiB in memory, and a full link no longer counts toward the 8 (0112 point 4), so a page that keeps adding group links can hold more. Remove frees a link's files.
- Anyone with a group link can fill it with junk files up to its caps, as they can fill it with texts today. The files sit in memory unopened until the requester saves one, and a saved file is as untrusted as any download.
- Each file costs a sender's turn up to 32 MiB of transfer, so senders wait longer behind one another than behind texts. Several senders at once is FID-789, and a time limit on each turn is FID-790.
- Every 0.12.0 and 0.13.0 CLI must upgrade to 0.14.0.
- Streaming a group's files into a picked folder, past the memory caps, is left to FID-783 (Option C).
- FID-778's pull request updates `docs/how-fidant-works.md`, the `technical` text, the traces explorer's text and `/how/cli` for files on a group link.
