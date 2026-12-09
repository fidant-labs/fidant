# 0078: The command warns of a theft when a started handoff ends

- Status: Accepted
- Date: 2026-12-04
- Linear: FID-597
- Features: handoff

This record amends 0052 (`0052-tell-the-command-when-the-page-takes-another-file.md`) and 0058 (`0058-handoff-memory-and-messages.md`). Read these parts of them with the additions and replacements under Decision below:

- 0052, "How the handoff ends, added to 0047's list": the line for "dropped".
- 0052, Consequences: a new Consequence.
- 0058, "How the handoff ends, replacing 0047's lines": the lines for "refused" and for no page in time.

0040 (`0040-hand-a-file-from-the-command-to-the-send-page.md`), 0042 (`0042-single-use-handoff-token.md`) and 0047 (`0047-handoff-review-fixes.md`) are changed only through the parts of them that 0052 and 0058 already replace. 0048 (`0048-safari-cant-take-the-handoff.md`) stands. The lines for "handed", "reused", "changed" and "failed" don't change.

## Context

- Other users of the same computer can read the address of `fidant --browser <file>`, token included, in the process list (0042 accepts this). Until the page has traded the token, they can trade it first and read the file from `GET /file` with the session token.
- They can then end the handoff before the page's trade comes: with a `GET /drop` with the session token (0052), or with 5 wrong or missing tokens (0047). Once the handoff has ended, every request gets an empty 403 before its token is read, and the server closes, so the page's trade never makes the command say the address was used twice ("reused").
- The command then said only `fidant: the send page moved on without the file; stopped.` or `fidant: too many wrong or missing tokens; stopped. Run the command again for a new address.` Neither says that the file may be gone.
- The review of FID-569 showed it: with a 300 KiB file, a second process traded the token, read 262,144 bytes from `GET /file` and sent the drop. The command printed only the "dropped" line.
- In WebKit browsers such as Safari the page never trades the token (0048), so no "reused" comes either. Someone who trades it, reads part of the file and stops reading leaves the command waiting until `--wait` runs out, and it then says only that no browser took the file in time.

## Options considered

| Option                                                                                               | For                                                                                                                                                    | Against                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Warn when the handoff ends as "dropped", "refused" or late after a `GET /file` answer began (chosen) | The 200's headers already carry the file's name and size, so a begun answer is the point from which something left. Only the ends that follow it warn. | A person who picks another file on the page while the file is on its way gets the warning too. The line allows for that.                                                                                            |
| Warn only once some bytes were sent                                                                  | Fewer false alarms                                                                                                                                     | The name and size have gone by then anyway. `res.write()` only queues bytes, so the command can't tell how many reached the other end.                                                                              |
| Warn on every "dropped", "refused" and late end                                                      | Nothing to track                                                                                                                                       | Most of these ends come before any file went out, for example a person who picks another file before the page fetched this one, or a stray program's wrong tokens. A warning on each of them would soon be ignored. |
| Keep the server up after a drop or refusal, to catch the page's late trade and say "reused"          | Names the theft for sure when the page's trade comes                                                                                                   | The page may never trade, as in WebKit, or may have traded already. The command would have to wait for an unknown time after the handoff ended, and someone else could keep using the open server meanwhile.        |

## Decision

### When the file started to go out

The command marks the handoff as started when it begins a 200 answer to a `GET /file` with the session token, and never clears the mark (`fileStarted` in `apps/cli/src/handoff.ts`). The answer's headers carry the file's name and size, and bytes may follow. A `GET /file` that never reached the command, for example one the page held or aborted first, starts nothing.

### How the handoff ends, the lines that change

When the handoff ends as "dropped" or "refused", or no page took the file in time, and the file had started to go out, the line keeps its first sentence and adds a warning. Each line is printed after `fidant: ` on stderr:

- "dropped": `the send page moved on without the file; stopped. The file had started to go out, so if you didn't choose something else on the page, someone else on this computer may have taken part of it.`
- "refused": `too many wrong or missing tokens; stopped. The file had started to go out, so someone else on this computer may have taken part of it. Run the command again for a new address.`
- no page in time (`--wait`): `no browser took the file in time; stopped. The file had started to go out, so if your page didn't show it, someone else on this computer may have taken part of it. Run the command again, or, in Safari, which can't take it, run fidant without --browser to send it from here.`

When the file hadn't started to go out, the lines stay as 0052 and 0058 give them. The exit codes don't change: 1 after "dropped" and "refused", 124 when no page took the file in time.

### 0052's Consequences, the addition

- A drop after the file started to go out may come from someone else who read the address in the process list, so the command's line says that someone else may have taken part of the file.

## Consequences

- Someone who trades the token first, reads part of the file and then ends the handoff can no longer do so with no warning: the command's last line says that someone else on this computer may have taken part of the file.
- A person who picks another file, adds a link or starts a new send on the page while the file is on its way gets the warning too, though nobody else took anything. The "dropped" line says "if you didn't choose something else on the page" for that reason. When the page's own `GET /file` never reached the command, for example because the page dropped it first, the line stays without the warning.
- In WebKit browsers such as Safari the page never fetches the file, so a started file there is always someone else's fetch, and the late line's "if your page didn't show it" always holds.
- The warning can't say how much was taken. The command knows only that the answer began.
- Nothing new reaches Fidant's servers, and nothing on the sender's machine or in the command's memory changes, beyond one mark of whether the file started to go out. Nothing here changes what counts as a leak (0001 and the records that amend it) or the traces under "Every path and its traces" in `docs/how-fidant-works.md`.
- `docs/how-fidant-works.md` ("Handing a file from the command") and the `/apps/cli` page's text say when the command warns.
