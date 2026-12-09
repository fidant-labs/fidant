# 0094: Stop hosting the links of a lost handed file

- Status: Accepted
- Date: 2026-12-04
- Linear: FID-701
- Features: handoff

This record amends 0085 (`0085-handoff-reads-the-file-in-ranges.md`), which stays Accepted, in its Decision point 11. Read it with the replacement under "What it amends" below. It changes nothing in what counts as a leak (0001 and the records that amend it): it sends nothing new to the server, and the page's `host` line lists fewer links.

## Context

- With `fidant --browser <file>`, the page holds a file the command handed over. When the command stops or sees the file change, the hold ends and every read of the file fails (0085, point 11).
- 0085 point 11 made the page show that the command stopped, fail a hash under way and fail a transfer under way as any unreadable file does, send nothing new to the recipient, and leave every link hosted.
- Hosted links stayed joinable. Each new recipient paired, got META and failed at the first chunk, and the safety-number check ran again for each of them without counting as a delivery.

## Options considered

- **Keep hosting the links (0085).** Nothing changes, but every recipient who opens a link pairs, sees the file's name and size and then fails.
- **Fail every link, active attempts included.** It is simple, but an attempt whose file is already offered or arriving may need no more reads, and it would lose a delivery that can still finish.
- **Fail every link that hasn't got the file and keep the attempts that can finish (chosen).** Nobody new pairs, and a delivery that needs no more reads still completes.

## Decision

- When the hold ends without the page closing it, the page lets go of the file, so a checksum under way stops and nobody can be added.
- The sender state's `file-lost` action fails and locks every link that is waiting, connecting, checking, declined or failed. It closes a connecting or checking attempt without a `refuse`, so the next `host` the page sends leaves the link out and the server sends `host-gone` to a recipient still joined.
- An attempt whose file is offered or receiving goes on. It is delivered if it needs no more reads (all chunks read, or the recipient already holds every byte). Otherwise it fails at its next read and ends as a drop: the page sends `refuse` with `drop`, so its recipient gets `refused` with `drop` (its usual lost-connection answer), not `host-gone`. The state keeps a `fileLost` flag that `file-lost` sets and `reset` clears, and while it is set every update locks a link that has left offered and receiving without a delivery, so the link is locked and no longer hosted as the attempt ends. Its card then says the file can't be sent any more, whatever error the attempt ended with, such as a checksum mismatch, so it offers no retry the server would refuse. Only a link the check already locked keeps its error.
- A delivered link stays hosted, and the page refuses a late join on it with `used` as before.
- A later open of a link that is no longer hosted gets `refused` with `unknown` from the server, so nothing pairs and the recipient sees no name, size or safety number.
- Before the first link, the page shows the `localLost` text as before. Once a link exists, it shows `localLostLinks` instead: the links that haven't got the file no longer work, and the person removes everyone and chooses the file, or runs the command again.
- The `fidant` command is never handed a file by another program, so the parity gap `capability:handoff` in `apps/cli/src/parity.ts` covers `file-lost`.

### What it amends

- 0085, under Decision, point 11, the last two sentences, "A hash under way shows as failed, and a transfer under way fails as any transfer does when its file can't be read. No new message goes to the recipient.": "The page also lets go of the file. A hash under way stops, and every link that hasn't got the file fails, is locked and is no longer hosted, except an attempt whose file is already offered or arriving, which goes on and is delivered if it needs no more reads, and otherwise fails at its next read and is locked then. Once a link exists, the page also says that links that haven't got the file no longer work. A recipient still joined gets `host-gone` from the server, and a later open of such a link gets `refused` with `unknown`."

## Consequences

- No recipient pairs on a link that can't deliver, and the safety-number check no longer runs for a file that can't be read.
- A recipient in the middle of a transfer can still finish when the page needs no more reads.
- The person who loses the file removes everyone and chooses it again, or runs the command again.
- `docs/how-fidant-works.md` describes the new behaviour, and the page's `/how/cli` text says it.
