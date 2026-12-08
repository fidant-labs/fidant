# 0116: Group links collect files

- Status: Proposed
- Date: 2026-12-08
- Linear: FID-778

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
