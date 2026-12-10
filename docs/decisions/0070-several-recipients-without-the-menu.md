# 0070: Several recipients without the menu

- Status: Accepted
- Date: 2026-12-03
- Linear: FID-612
- Features: cli

This record lets the `fidant` command send to several `--to` recipients without the menu, and decides when such a run ends and with which exit code. It amends these passages, which hold only for one recipient or refuse `--to` without the menu. Read them with the replacements under "What it amends" below:

- In 0057 (`0057-command-exit-codes.md`), under Decision, the table's rows for codes 0, 20, 21 and 124, which speak of "the recipient", and, in the row for code 2, "`--to` without the menu".
- In 0057, under Consequences, "Several `--to` recipients without the menu is FID-612, which also decides how the recipients' ends combine into one code."
- In 0061 (`0061-print-links-for-scripts.md`), under Decision, "Until FID-612 merges, the command refuses `--to` with `--print-links`.", and under "Help text and messages", "`--to` with `--print-links` is refused until FID-612." and the refusal "`--to` with `--print-links`" in its list for code 2.
- In 0061, under "Help text and messages", the introduction "With --print-links it opens no menu: it prints one link on stdout and sends to whoever opens it first."
- In 0061, under "Opt in", its replacements of 0041 and 0057: "exits with code 20 after a decline and 21 after a checksum mismatch (0057), which ends the link" and "stdout carries exactly one line, the link, only with `--print-links`". The 0041 sentence these replace is the only place in 0041 that says the command makes one link without the menu.

It doesn't amend 0001 (`0001-e2e-tests-and-leak-model.md`), 0041's class K or the invariants in `AGENTS.md`. Nothing here changes what counts as a leak (0001 and the records that amend it): every link still reaches only stdout, with `--print-links`, under 0061's rules, and a name never leaves the command.

## Context

- Without the menu, `fidant <file>` makes one link with `sender.add("")` and ends with the first final state of its one recipient (`apps/cli/src/send.ts`). One idle timer covers the whole run. The menu already hosts several named links on one sender, one per `--to` name, and can remove one while sending (`d`), which re-hosts without that link.
- 0061 decided the output for several links: with `--print-links`, one `name<TAB>link` line per `--to` name, in `--to` order, each written as soon as its link exists. A name with a tab, a line break or another control character is refused with exit 2, as are two equal names and a name over 40 characters (`MAX_NAME` in `apps/cli/src/menu-state.ts`). It left the run's end and its exit code to this issue, and until then refuses `--to` with `--print-links`.
- 0057 gives one recipient's end a code: 0 delivered, 20 declined, 21 failed, 124 when `--wait` ran out while the recipient was idle.
- FID-612's example is a script that removes the file once everyone has it: `fidant dump.sql --to Anna --to "Build box" --relay -y --print-links && rm dump.sql`. It needs exit 0 only when every recipient got the file.
- A sender can add at most 256 links (`MAX_LINKS` in `packages/protocol/src/signaling.ts`); `sender.add` returns nothing beyond that.
- A delivered link answers every later join with "used" while the sender hosts it (`packages/transfer/src/sender-state.ts`). A declined link goes back to waiting and would take a new join.
- When a sender hosts again without a link, the server stops hosting it and sends `host-gone` to a recipient on it (`unhost` in `apps/server/src/signaling.ts`). The menu's `d` already does this.

## Options considered

### When the run ends

- **When the first recipient ends (fail-fast).** Ends quickly on bad news. Cuts off downloads under way for the others, and a script can't tell who got the file.
- **When every recipient has ended (chosen).** Each recipient ends on its own. The run waits for the last, so no download is cut off.

### How the ends combine into one code

| Option                                                                  | For                                                                     | Against                                                                                        |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| A. 0 only when all delivered, else failed > declined > timeout (chosen) | The code says what a person must do next. Uses 0057's codes as they are | A script learns the worst end, not who had it; stderr says who                                 |
| B. Timeout first, then failed, then declined                            | A script retries whenever anyone timed out                              | The retry sends again to someone who declined, and hides a failure that needs a person to look |
| C. A new code for "some delivered"                                      | Says the run was partial                                                | Loses which end it was, and a script still needs stderr to know whom to retry                  |
| D. The code of the last recipient to end                                | Simple                                                                  | Depends on timing: the same ends give different codes from run to run                          |

### `--wait` with several recipients

- **One timer for the run.** A long download for one recipient keeps the timer from running, so a recipient who never opens the link holds the run as long as that download lasts.
- **One timer per recipient (chosen).** Each recipient times out on its own, by 0057's rule: the timer runs while that recipient is waiting or offered and starts over at each change of its status.

### What happens to a recipient's link when it ends

- **Keep every link hosted until the run ends.** A declined link would take a new join from whoever still has it, after its recipient has ended and been counted.
- **Remove a link that didn't deliver, keep a delivered one (chosen).** A declined, failed or timed-out link is removed while the others go on, so it takes no new join. A delivered link stays, so a late join gets "used" rather than no sender, until the run ends.

## Decision

Without the menu, with `--print-links`, `--to` names one or more recipients. The run ends when every recipient has ended, and exits 0 only when every recipient got the file.

### Names

- With `--print-links`, the names are checked before the file or a piped secret is read and before any request. Each refusal exits 2 and prints nothing on stdout. Refused: a name with a character of Unicode category `Cc` or `Cf` (the menu's own rule for typed names), checked on the name as given, untrimmed, so a tab or line break at its start or end is refused too; a name over 40 code points, a blank name and a name equal to another, each checked on the trimmed name; and more than 256 names. The run then uses the trimmed names.
- The menu keeps its rules. These checks apply only when the links are printed.
- `--to` without the menu and without `--print-links` is refused like any run without the menu, with 0061's message for a missing `--print-links`.
- With `--secret`, every link carries the same secret.

### Each recipient

- The command makes one link per name, in `--to` order, and prints its `name<TAB>link` line as soon as it exists, before any recipient joins.
- Each recipient ends on its own, with one of 0057's outcomes, and stderr gets one end line for it, starting with its name. Its status and progress lines start with its name too. With named recipients, progress is a line at each 10 %, never one line rewritten with `\r`.
- `--wait` runs per recipient, as above. A download under way is never cut off.
- When a recipient declines, fails or times out, the command removes its link: it hosts again without it, and the server sends `host-gone` to anyone still on it. A delivered link stays hosted until the run ends.

### The run's exit code

- When every recipient has ended, the command closes the sender and exits with one code: 0 when every recipient got the file; otherwise 21 if any failed, else 20 if any declined, else 124.
- Why this order: it ranks each end by what it asks of a person. 21 needs someone to look into it. 20 is the recipient's choice, which a retry won't change. 124 is the only end that a retry may fix.
- Examples: delivered and timeout give 124; declined and timeout give 20; failed, declined and delivered give 21.
- A run with one recipient, named or not, ends as 0057 says.

### What it amends

- 0057's table, rows 0, 20, 21 and 124: without the menu, 0 means every recipient's checksum matched. 20 means a recipient declined and none failed. 21 means a recipient's transfer failed. 124 means `--wait` ran out on a recipient while it was idle, and no recipient declined or failed. A run with one recipient reads as before.
- 0057's row for code 2: "`--to` without the menu, `--wait` with it" now reads "`--wait` with the menu"; without the menu, `--to` needs `--print-links`, like every run. The row gains the name refusals under "Names".
- 0057's Consequences bullet on FID-612: this record decides it.
- 0061's "Until FID-612 merges" sentence, its refusal of `--to` with `--print-links` and that refusal in its list for code 2: `--to` works with `--print-links`, under "Names".
- 0061's help introduction: "With --print-links it opens no menu: it prints one link on stdout, or one name<TAB>link line per --to, and sends each link to whoever opens it first."
- 0061's replacements of 0041 and 0057: with `--print-links`, stdout carries exactly one line per link: the bare link without `--to`, or one `name<TAB>link` line per name. A decline or a failure ends that recipient's link, while the other links go on, where the menu keeps it hosted.

## Consequences

- `fidant dump.sql --to Anna --to "Build box" --relay -y --print-links && rm dump.sql` removes the file only when both have it.
- A retry after 124 sends again to every name on the command line, those who already have the file included. A script that retries per recipient runs one command per recipient.
- A script learns from the code only the worst end. Who had which end is on stderr, one end line per name.
- `fidant --help` says `--to` adds a recipient and repeats for more, and needs `--print-links` without the menu, and that 0, 20, 21 and 124 apply to several recipients, in the order above.
- What reaches the server doesn't change: a removed link causes one more `host` message and a `host-gone`, as the menu's `d` already does. No name leaves the command. Nothing here changes what counts as a leak.
- No form that a released command shares with the pages or the server changes (signaling messages, the link format, frames, the handoff or `/signals.json`), and no sender action is new, so neither the parity list in `apps/cli/src/parity.ts` nor 0055's floor moves. A run with one recipient keeps its codes, and only a run the command refused before now works, so no exit code changes meaning and the version in `apps/cli/package.json` stays.
- `docs/how-fidant-works.md` and the web text that says the command prints one link change in the same pull request, only as far as they would otherwise be untrue.
- Signals end the run as before (0057).
