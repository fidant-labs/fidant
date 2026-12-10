# 0058: What the handoff holds in memory, and what it says when it stops

- Status: Accepted
- Date: 2026-12-02
- Linear: FID-581
- Features: handoff

This record amends 0042 (`0042-single-use-handoff-token.md`) and 0047 (`0047-handoff-review-fixes.md`). Read these parts of them with the replacements under Decision below:

- 0042, "The command's memory", in full.
- 0047, "The command's checks": which check each mode runs, the words it prints, the new refusal of a file that is too big, and the line for a port it can't listen on.
- 0047, "How the handoff ends": the lines for "refused", "changed", "failed" and no page in time.
- 0047, its last-but-one Consequence, on what nothing here changes.

0040 (`0040-hand-a-file-from-the-command-to-the-send-page.md`) is changed only through the parts of it that 0042 and 0047 already replace. 0048 (`0048-safari-cant-take-the-handoff.md`) and 0052 (`0052-tell-the-command-when-the-page-takes-another-file.md`) stand: the "reused" and "dropped" lines don't change.

## Context

- The reviews of FID-549's pull request (#305) found minor faults in the handoff of `fidant --browser <file>` that make 0042 and 0047 untrue as written, or leave them short.
- 0042 says the command holds the file's path, its name and the two tokens in memory. Since 0047 it also holds an open handle to the file, the size and modification time it measured at the start, and the pieces of the file it sends. The pieces now come from buffers that Node doesn't zero-fill, and the command reads the next piece while it writes the one before, so more than one piece can be in memory at once.
- 0047 says the command checks a handed file's name with the page's check, and `fidant <file>` ran a check of its own with other words. A file over 2^52 bytes (4 PiB), which no transfer can pad, was refused with the words for a name that can't be sent.
- 0047's lines for how the handoff ends said what went wrong but not what to do next, and printed a system error as its bare code, such as `EACCES`.
- The edge function gave `http://127.0.0.1:*` to any answer whose request carried `x-fidant-page: send`, which a visitor can send themselves. 0047 says every answer but the two send-a-file pages' has no `http://127.0.0.1:*`, and a visitor could only change their own answer that way. `apps/infra/edge/site.js` now adds the source only when the file it serves is one of those two pages' own, `/pages/send/file/index.html` or `/pages/sv/skicka/fil/index.html`. The header alone no longer gives it to any other file. A visitor who requests one of those two files' own paths and sends the header changes only their own answer, as 0047 says. That brings the edge function in line with 0047 and changes nothing this record amends.

## Options considered

These are fixes with one way each. One choice was open:

| Question                    | Chosen                                                                                                          | Not chosen                                                                                                                                                                                    |
| --------------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Buffers for the file pieces | A fresh buffer for each piece, outside Node's shared pool, not zero-filled; only the bytes each read reports go | Zero-filled buffers, as before: every piece is written over by the read anyway, so the fill only costs time. Buffers from the shared pool: a piece could share memory with unrelated buffers. |

## Decision

### The command's memory, replacing 0042's section

The command holds the file's path and name, the address token and the session token, an open handle to the file with the size and modification time it measured at the start, and, while it sends the file, pieces of it, the last held back until the file proved unchanged, in memory until it exits. It writes nothing to disk and logs nothing but what it prints.

Each piece is read into a fresh buffer outside Node's shared pool (`Buffer.allocUnsafeSlow` in `apps/cli/src/handoff.ts`), which isn't zero-filled, and only the bytes each read reports are sent. The next piece is read while the one before is written to the page, so the answer can hold more than one piece until it has sent them.

### The command's checks, replacing parts of 0047's section

- Both modes run one check, `fileRefusal` in `apps/cli/src/file-problem.ts`, over the page's own `fileProblem` in `packages/transfer/src/frames.ts`. `fidant <file>` passes the type it sends, `fileType(name)`. `fidant --browser <file>` passes no type, as the page gives a handed file.
- A refused file ends the command with `fidant: ` and the page's own words for it (`send.fileError` in `apps/web/src/i18n/site-en.ts`), which `apps/cli/src/file-problem.test.ts` checks stay equal. The name still isn't printed.
- A new refusal, "tooBig": a file over 2^52 bytes (4 PiB) gets `This file is too big to send. Fidant sends files up to 4 PiB.`, in both modes and on the page, which shows the same words when such a file is picked. `fileProblem` checks the name for characters it can't send first, then the size, then whether the name and type fit.
- `<reason>` in every line that names one, `cannot read <path>: <reason>` included, is the system's words with the code in brackets, such as `permission denied (EACCES)`, when the error's number is the system error its code names; otherwise the code alone, or else the error's message (`errorReason` in `apps/cli/src/printable.ts`).
- A port it can't listen on ends with `fidant: could not listen on 127.0.0.1: <reason>; stopped. Run the command again.`

### How the handoff ends, replacing 0047's lines

Each line is printed after `fidant: ` on stderr, and says what happened, `stopped.`, and what to do next:

- "refused": `too many wrong or missing tokens; stopped. Run the command again for a new address.`
- "changed": `the file changed while it was being handed over; stopped. Run the command again once it has stopped changing.`
- "failed" while reading the file: `could not read <path> while handing it over: <reason>; stopped. Run the command again.`
- "failed" in its server after it listened: `the handoff's server on 127.0.0.1 failed: <reason>; stopped. Run the command again.`
- no page in time (`--wait`): `no browser took the file in time; stopped. Run the command again, or, in Safari, which can't take it, run fidant without --browser to send it from here.`
- "reused" (0042) and "dropped" (0052) keep their lines.

### 0047's last-but-one Consequence, replacing it

Nothing here changes what counts as a leak (0001 and the records that amend it) or what reaches Fidant's servers. The handoff leaves on the sender's machine the traces 0042 and 0052 name, and in the command's memory those under "The command's memory" above.

## Consequences

- Nothing here changes what counts as a leak (0001 and the records that amend it) or what reaches Fidant's servers. The pieces of the file the command holds were in its memory before too; the record now says so, and says that they sit in buffers no one else's data shares.
- A buffer that isn't zero-filled holds old memory of the command's own process until the read fills it. Only the bytes the read reports are sent, so none of that old memory reaches the page.
- The command refuses the same files in both modes, with the page's words, and never blames a file's name for its size.
- Every line the handoff ends with says what to do next, and a system error reads in words beside its code.
- `docs/how-fidant-works.md` says, under "Handing a file from the command", that the command refuses a file by its size too, and, under "Every path and its traces", what it holds while it hands a file over, as the `/how/traces` text does.
