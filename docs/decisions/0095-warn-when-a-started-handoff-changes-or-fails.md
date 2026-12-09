# 0095: The command warns of a theft when a started handoff changes or fails

- Status: Accepted
- Date: 2026-12-05
- Linear: FID-674
- Features: handoff

This record amends 0078 (`0078-warn-when-a-started-handoff-ends.md`), as 0085 (`0085-handoff-reads-the-file-in-ranges.md`) amends it, which stay Accepted. Read 0078's sentence "The lines for "handed", "reused", "changed" and "failed" don't change." as "The lines for "handed" and "reused" don't change.", and its Decision with the lines under "How the handoff ends, the lines that change" below. It changes nothing in what counts as a leak (0001 and the records that amend it): it sends nothing new anywhere and only adds a sentence to three of the command's lines on stderr.

## Context

- 0078 made `fidant --browser` warn that someone else on this computer may have taken part of the file when the handoff ends as "dropped" or "refused" after the file started to go out. Since 0085 the file starts to go out when the hold opens, and every range comes after it.
- Someone who read the handoff address in the process list can trade the token, open the hold and read the ranges slowly. If the person's file is still being written, such as a growing log, the command sees the change only when a range's last piece is held back for the check, ends as "changed" and said nothing about a theft. Most of the file may have left by then. This is most likely in Safari, where the page never trades the token, so "reused" never fires (0048).
- A read error while a range is served ends the handoff as "failed" in the same position: the hold had opened, and ranges may have gone out.
- The thief can't cause the change or the read error, so they can't use either on purpose to avoid the warning. The case is narrow, and the handed line, said when the hold opens, already warns that someone else may have taken the file if the browser doesn't show it. The last line is what a person reads first, though, and it should say the same as after "dropped" and "refused".

## Options considered

| Option                                                                                           | For                                                                                         | Against                                                                                                                      |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Add 0078's warning to the "changed" and "failed" lines after the file started to go out (chosen) | Every end after an open hold, other than "handed" and "reused", which say so already, warns | A person whose own page was reading the file when it changed gets the warning too. Their page then says the command stopped. |
| Name the gap in this record and change no line                                                   | No code change                                                                              | The last line still says nothing of a theft after most of the file may have left.                                            |

## Decision

### How the handoff ends, the lines that change

When the handoff ends as "changed" or "failed" and the file had started to go out (`fileStarted` in `apps/cli/src/handoff.ts`), the line keeps its first sentence, adds `The file had started to go out, so someone else on this computer may have taken part of it.` as "refused" does, and then its last sentence. Each line is printed after `fidant: ` on stderr:

- "changed": `the file changed while it was being handed over; stopped. The file had started to go out, so someone else on this computer may have taken part of it. Run the command again once it has stopped changing.`
- "failed", reading the file: `could not read <path> while handing it over: <reason>; stopped. The file had started to go out, so someone else on this computer may have taken part of it. Run the command again.`
- "failed", the server on 127.0.0.1: `the handoff's server on 127.0.0.1 failed: <reason>; stopped. The file had started to go out, so someone else on this computer may have taken part of it. Run the command again.`

When the file hadn't started to go out, the lines stay as they were. The exit code stays 1.

## Consequences

- Someone who reads a still-growing file slowly through the handoff can no longer leave the command's last line silent about it.
- A person whose own page held the file when it changed or a read failed gets the warning too, though nobody else took anything. Their page says the command stopped, so they know the transfer failed either way.
- `docs/how-fidant-works.md` ("Handing a file from the command") and the `/how/cli` text in `apps/web/src/i18n/cli-en.ts` and `cli-sv.ts` say that these ends warn too.
