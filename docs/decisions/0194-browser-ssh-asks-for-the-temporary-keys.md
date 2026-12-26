# 0194: Lightsail's browser SSH asks for the box's temporary keys, which the boundary denies

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-960
- Features: relay, hosting

This record amends 0087 (`0087-detect-ways-back-in.md`), 0090 (`0090-relay-box-key-pair.md`), 0139 (`0139-relay-proves-its-name.md`), 0164 (`0164-boundary-denies-box-keys-and-snapshots.md`) and 0191 (`0191-watch-snapshot-copies.md`), which stay Accepted. Read them with the rows under "Replacements".

## Context

- 0164's boundary denies deploy jobs `GetInstanceAccessDetails`, the call that hands out a box's temporary key. No page read said whether Lightsail's browser SSH makes that call, so 0090 and 0164 say that a console session made from a deploy job's credentials may still reach browser SSH.
- On 2026-12-26 a maintainer opened the relay box's browser SSH and then ran step 6 of `docs/runbooks/relay-box-copies.md`. CloudTrail's Event history had `GetInstanceAccessDetails` from the maintainer's sign-in. The same day, the runbook's script printed `boundary: denied` for `fidant-poc`.
- It shows that opening browser SSH makes the call. It doesn't show what browser SSH does when the call is refused.

## Options considered

| Option                                                    | For                                       | Against                                                                                             |
| --------------------------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Say what was seen, and that a refusal is untried (chosen) | True as it stands, and needs nothing more | One question stays open                                                                             |
| Try browser SSH with a session that carries the boundary  | Settles it                                | A new role with console access to the relay box's account, made only to be refused, and then undone |
| Keep "may still reach browser SSH"                        | Nothing to change                         | Leaves out what is now known                                                                        |

## Decision

The docs say that browser SSH asks for the temporary keys, which the boundary denies to deploy jobs, and that nobody has tried a refusal. Nothing changes in the boundary or the watches.

### Replacements

| Where it says                                                                                                                                                                                            | Read                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0090, Context: "No page read says whether browser SSH needs `GetInstanceAccessDetails`."                                                                                                                 | Opening browser SSH makes that call, seen on 2026-12-26 (0194).                                                                                                        |
| 0164, Replacements to 0060 and 0090: "A console session made from a deploy job's credentials may still reach browser SSH, unless browser SSH needs `GetInstanceAccessDetails`, which no page read says." | Browser SSH asks for `GetInstanceAccessDetails`, which the boundary denies to a console session made from a deploy job's credentials. A refusal is untried (0194).     |
| 0164, Consequences: "A console session made from their credentials may still reach browser SSH (Context)."                                                                                               | The boundary denies a console session made from their credentials the temporary keys that browser SSH asks for. Whether browser SSH then stays shut is untried (0194). |
| 0087, The alarms, the row of "Fidant AWS box access opened": "A maintainer's browser SSH to the relay box, as 0013's runbook uses, and a new relay box may each call one of these; no page read says."   | A maintainer's browser SSH to the relay box calls `GetInstanceAccessDetails`, seen on 2026-12-26 (0194). A new relay box may call one of these; no page read says.     |
| 0139, Consequences, not verified, item 3: "0087 says it may, and no page read says."                                                                                                                     | It makes a call that the alarm counts, seen on 2026-12-26. The alarm itself was not checked (0194).                                                                    |
| 0191, Decision: "It is not answered yet."                                                                                                                                                                | It was answered on 2026-12-26: it does (0194).                                                                                                                         |

## Consequences

- Maintainers keep browser SSH, because their sign-in doesn't carry the boundary (0164).
- A maintainer's browser SSH makes a call that "Fidant AWS box access opened" counts (0087), so it can email.
