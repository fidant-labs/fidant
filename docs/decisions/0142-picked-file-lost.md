# 0142: Stop hosting the links when a picked file can't be read

- Status: Accepted
- Date: 2026-12-10
- Linear: FID-726
- Features: send, handoff

This record amends 0094 (`0094-stop-hosting-a-lost-handed-files-links.md`), which stays Accepted, in what the page does when a handed file is lost before the first link. Read it with the replacement under "What it amends" below. It changes nothing in what counts as a leak (0001 and the records that amend it): it sends nothing new to the server, and the page's `host` line lists fewer links.

## Context

- A file picked on the send page stays on disk, and the browser reads it when the checksum or a transfer needs it. If the file is changed, moved or deleted, the browser can refuse those reads.
- The page then only marked its checksum as failed, if that was what was reading, and went on hosting the links. Each recipient who opened one paired, saw the offer with the total size and the sender's typed name, and then failed at a chunk.
- 0094 fixed this for a file the CLI hands to the page, and 0101 for the CLI's own file.
- We measured what each browser does, to see whether a failed read can be a passing fault. Playwright 1.65.2 picked a 9 MB file on a local disk in macOS, read its first and last 64 KiB, changed the file, then read both again twice:

| What happened to the file                     | Chromium 159                                                              | WebKit 27.2                                                                 | Firefox 159                                                           |
| --------------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Bytes appended, or rewritten at the same size | `NotReadableError`, also after the old bytes and their time were put back | `NotFoundError`, readable again once the old bytes and their time were back | Not noticed: no error, and a rewritten file was read as its new bytes |
| Only its modification time changed            | `NotReadableError`                                                        | `NotFoundError`                                                             | Not noticed, no error                                                 |
| Deleted, or renamed                           | `NotFoundError`, readable again once a renamed file was back              | `NotFoundError`, readable again once a renamed file was back                | `AbortError`, readable again once a renamed file was back             |
| Read permission taken away                    | `NotReadableError`, readable again once it was given back                 | `NotReadableError`, readable again once it was given back                   | `AbortError`, readable again once it was given back                   |

- In every case where a read failed, the same read repeated at once failed again. We didn't measure other systems, network or removable disks, or the released Safari.

## Options considered

- **Keep hosting the links.** Nothing changes, and every later recipient pairs and fails.
- **Retry a failed read, or wait for the file to come back.** It helps someone who puts the very same file back. But an immediate retry never worked in the measurements, the links would stay up for a file that most likely stays gone, and in Chromium a changed file stayed unreadable even after it was put back as it was.
- **Decide by the error's name.** The names differ between browsers for the same cause, and one name covers several causes, so they can't tell a passing fault from a lost file.
- **Treat the first failed read as the loss of the file, as 0101 does in the CLI (chosen).** It is one rule for every browser. The person who loses a file that could have come back chooses it again.

## Decision

1. **The first failed read is final.** The send page watches the reads of each picked file, through `watchReads` in `packages/transfer/src/send-file.ts`, which the CLI uses too. The first one that fails, for the checksum or for a chunk, means the file is lost, whatever the error. There is no retry. A read that fails after the page replaced what it sends, let go of it or closed says nothing.
2. **With at least one link,** the page calls the controller's `fileLost`, and the links follow 0094: every link that hasn't got the file and has no attempt whose file is already offered or arriving fails, is locked and is left out of the next `host`. `watchReads` only reports the failure, so an attempt whose file is offered or arriving can still read the send's other picked files. It is delivered if it needs no more of the lost file, or of a handed file in the same send, and the checksum was ready. It fails at a read of either, or at END when the checksum was still under way, since the page aborts that, and ends as a drop. A later open of such a link gets `refused` with `unknown`, and the recipient's page says the link isn't active. The page lets go of everything it was sending, so nobody can be added, and says why (`pickedLostLinks`). That includes a file the CLI handed over in the same send: the hold ends and `fidant browser` stops as when the page lets go ("The send page let go of the file; stopped.", exit 0). Without a link the handed file stays held.
3. **Without a link,** the page takes only the lost file off its list. The other files and the secret stay and are hashed again. The page says why (`pickedLost`) and goes back to step 1, so nobody goes on to make links for fewer files than they think they send.
4. **A handed file does the same without a link.** The page also goes back to step 1 when the CLI stops.
5. **A handed file's reads aren't watched.** When a read of the file fails in the CLI, the CLI stops and the hold ends, so the handed file's `onLost` already tells the page (0085, 0094). It keeps its own texts, `localLost` and `localLostLinks`, which name the CLI.
6. **The submit page stays as it was.** On a request link (`/s/`) the page shows `readFailed` when the checksum's read fails, and the failure doesn't change whether it hosts the link. Its form, its one recipient and its retries need their own answer, which is left to an issue of its own.

### What it amends

- 0094, under Decision, "Before the first link, the page shows the `localLost` text as before.": "Before the first link, the page shows the `localLost` text, takes only the handed file off its list and goes back to step 1 (0142)."

## Consequences

- Nothing watches the disk. The page learns that a file is lost only when it reads it, so the recipient whose transfer makes the first failed read still pairs, sees the offer with the total size and the sender's typed name, and fails. It has seen the files' names only if the first chunk had already arrived. The links stop after that.
- The same holds for a file lost before the first link but after its checksum was ready, unless the page hashes its items again, as it does when the sender adds or removes one.
- Firefox didn't notice a changed file in the measurements, so nothing here stops the links there. A file rewritten before the page reads it for the checksum is sent with its new bytes. One rewritten after that no longer matches the checksum, so the recipient's page discards it, as for any checksum mismatch.
- A file that is put back as it was doesn't bring the links back. The person removes everyone and chooses what to send again.
- `docs/how-fidant-works.md` describes it, and the technical text on `/how` says it.
- Checks: `packages/transfer/src/send-file.test.ts`, and `apps/e2e/tests/interruptions.spec.ts` ("a picked file that is deleted leaves the send, or stops the links once there are some"), which deletes the files, because Firefox doesn't notice a rewrite.
