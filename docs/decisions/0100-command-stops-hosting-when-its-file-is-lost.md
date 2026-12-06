# 0100: The command stops hosting the links when its file is lost

- Status: Accepted
- Date: 2026-12-06
- Linear: FID-714

This record amends 0094 (`0094-stop-hosting-a-lost-handed-files-links.md`), which stays Accepted, in its last Decision bullet. Read it with the replacement under "What it amends" below. It changes nothing in what counts as a leak (0001 and the records that amend it): it sends nothing new to the server, and the command's `host` line lists fewer links.

## Context

- 0094 made the send page stop hosting every link that hasn't got a handed file once the file can't be read any more. It said the `fidant` command is never handed a file by another program, so the parity gap `capability:handoff` covered `file-lost`.
- The command reads its own file where it lies. In Node, once the file changes or goes away, every later read of it fails, as the page's reads of a handed file do once the hold ends. So the command has the same problem: it went on hosting links that could never deliver, and each recipient who opened one paired, saw the file's name and size and then failed at the first chunk.

## Options considered

- **Keep the gap.** Nothing changes, and every later recipient pairs and fails.
- **Stop the whole run at the first failed read.** It is simple, but it ends a download that needs no more reads.
- **Apply 0094 in the command too (chosen).** The controller's `file-lost` already does what 0094 says; the command only has to call it.

## Decision

- The first failed read of the file, a chunk's or the checksum's, makes the command log one line, in the menu's messages or on stderr, and call the controller's `fileLost`. A read that stops because the command is closing is not a lost file.
- From there the links follow 0094: every link that hasn't got the file and has no attempt whose file is already offered or arriving fails, is locked and left out of the next `host`; an attempt whose file is offered or arriving is delivered if it needs no more reads, and otherwise fails at its next read and ends as a drop. A later open of such a link gets `refused` with `unknown`.
- Once the file is lost, the sender state adds nobody, in the page or the command, since there is no file to send. The menu and `+` say "No more links can be added." Without the menu the run ends once every link has ended, and a link that failed this way makes it exit 21.
- The capability `handoff` is gone from `ALL_CAPABILITIES`, and `file-lost` needs no capability, so the gap `capability:handoff` is gone from `apps/cli/src/parity.ts`.
- No message, field or frame changes, so the floor stays as it is. The command keeps its version, 0.3.0, which isn't published yet (FID-717), so the fix ships with the next published version.

### What it amends

- 0094, under Decision, the last bullet, "The `fidant` command is never handed a file by another program, so the parity gap `capability:handoff` in `apps/cli/src/parity.ts` covers `file-lost`.": "The `fidant` command's own file can't be read any more once it changes or goes away, and the command then does `file-lost` as the page does (0100)."

## Consequences

- No recipient pairs on a command's link that can't deliver.
- The sender sees why the links stopped working and runs the command again.
- `docs/how-fidant-works.md` describes it, and `/how/cli` says it.
- Checks: `apps/cli/src/sender.test.ts`, `apps/cli/src/send.test.ts`, `apps/cli/src/menu-view.test.ts` and `packages/transfer/src/sender-state.test.ts`.
