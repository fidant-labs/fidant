# 0079: Watching the command's `--to` names in the leak checks

- Status: Accepted
- Date: 2026-12-04
- Linear: FID-648
- Features: leaks

This record amends 0049 (`0049-record-the-commands-signaling.md`). Read the first bullet of 0049's "The command's stdout and stderr" in "Decision" with the replacement under "Replacement to 0049" below. Read 0049 with this one.

## Context

- 0070 (`0070-several-recipients-without-the-menu.md`) says a `--to` name never leaves the command: it reaches stdout, in its `name<TAB>link` line, and stderr, at the start of each status, progress and end line, and never a request or a signaling message. `docs/how-fidant-works.md` says the same.
- Only a unit test on a fake socket (`apps/cli/src/send.test.ts`) backed that. The spec that sends to two named recipients (`apps/e2e/tests/cli-send.spec.ts`) watched neither name, and its names ("Anna", "Build box") were shorter than the 8 bytes `leaks.watchText` needs.
- 0001 already puts the recipient labels a sender types in class M. 0041 counts only a link on stdout, the clipboard and the screen as the sender's own, and keeps keys and content out of the command's status lines on stderr. 0070 lets the `--to` names reach stdout and stderr. So the names may appear in those two places, and nowhere else.
- 0049 masks only the first copy of each link on stdout and says "stderr is never masked". A watched name would therefore be reported in the command's own output, where it belongs.

## Options considered

| Option                                                                                    | For                                                                                                                                                                                                   | Against                                                                                                                              |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Watch the names with `leaks.watchText` and mask them in the command's own output (chosen) | Every recorded request, frame and server log line is scanned for them, decoded copies included, and the run-level sweep searches `observations/` and the server logs for them, as for a page's names. | One more allowance in the masking of the command's output.                                                                           |
| Assert directly that no recorded frame or log line contains a name                        | No change to the masking.                                                                                                                                                                             | Finds only exact copies in the places the test names, not a percent-encoded or base64 copy, and the run-level sweep never sees them. |

## Decision

- The spec makes each `--to` name with `makeName` (`apps/e2e/src/fixtures.ts`), a name plus a random token from the run's seed, at least 8 bytes, and watched with `leaks.watchText`.
- `commandOutputCaptures` in `apps/e2e/src/leaks/captures.ts` takes the names too. After the link masking, it replaces every exact copy of each name with `<name>`, on stdout and on stderr. A name anywhere else, a request, a signaling frame, a server log line or the recipient's traffic, is a finding.
- The spec also asserts that no signaling frame the command sent or received contains a name, so a failure there names the frame's direction.

### Replacement to 0049

- In "Decision", under "The command's stdout and stderr", the first bullet reads: "`commandOutputCaptures` in `apps/e2e/src/leaks/captures.ts` turns them into one capture per line, at points such as `command stdout:1` and `command stderr:3`. On stdout the first exact copy of the link is replaced with `<link>` before the scan, so a second copy, or the link's secret on its own, is still found. Links are never masked on stderr. Then every exact copy of each `--to` name the test passes is replaced with `<name>`, on stdout and stderr, because 0070 lets the names reach both (0079)."

## Consequences

- 0070's rule that a name never leaves the command is checked end to end, in the leak checks of every run of `pnpm e2e`.
- What counts as a leak doesn't change: no class, allowance or exception in 0001, 0041 or 0070 changes, since the names were already class M and 0070 already let them reach stdout and stderr. Links and keys stay out of stderr, as 0041 and 0049 say. No app code changes, so `docs/how-fidant-works.md` and its paths and traces don't change.
