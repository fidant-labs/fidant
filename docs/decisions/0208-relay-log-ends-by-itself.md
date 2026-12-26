# 0208: The relay's temporary log ends by itself

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-1007
- Features: relay

This record amends 0007 (`0007-turn-relay.md`), 0013 (`0013-relay-service.md`) and 0089 (`0089-relay-tcp-3478-and-config-lock.md`): read the parts that "Replacements" below lists with that replacement, from the merge of FID-1007's pull request.

## Context

- `/privacy` promises that a temporary log of the relay's traffic is deleted within 7 days. The steps for it (0007, Temporary log, as 0089 has them) edit `/etc/turnserver.conf` by hand and say "then note the date". Only a person's memory turned it off.
- 0007's log was in `/run`, in memory, but its setting was on disk. After a reboot coturn started with a log file it couldn't open and logged to `/var/tmp` instead.
- The log holds more than `/privacy` said. In coturn 4.6.1, run from `install.sh` in a container on 2026-12-26, a client that only asks for its address over STUN leaves a line with its IP address and port about a minute later. Every transfer asks, direct ones too.
- The box has no log agent, and its disk can be copied by a snapshot (0090). The journal keeps what it gets for 29 days (0013).
- A change to `install.sh` replaces the box. FID-985 changes it too, so the two merge together and cost one replacement.

## Options considered

- **A. A service that runs for 6 days and undoes everything when it stops, with all its state in memory (chosen).** systemd runs a service's `ExecStopPost=` lines however it ends: on time, stopped by hand, killed or failed at start. A reboot clears `/run`, and nothing starts the service at boot.
- **B. The old steps plus a timer that turns the log off.** Two units, and the log outlives a timer that failed to start. The setting stays in `/etc/turnserver.conf`, so a reboot needs a step of its own, and the edits must share the config's lock with `fidant-relay-address`.
- **C. Age rules in `tmpfiles.d`.** They delete by the file's last write. coturn writes to the log all the time, so it never gets old, and the logging itself never stops.
- **D. coturn's log in the journal, with a shorter retention.** The retention is for the whole journal. A namespace of its own has one, but journald deletes only whole files, when it starts or rotates one, and needs another unit to end the logging.

## Decision

A.

- `systemctl start fidant-relay-log` turns the log on. The service mounts a `tmpfs` of 64 MB at `/run/fidant-relay-log`, writes the file `on` there and restarts coturn. Then it sleeps for 6 days, which leaves a day of the 7.
- coturn's unit reads its log options from that `on` file. Without it, coturn logs to `/dev/null`. So the options and the log are one directory, and go together: no start of coturn, by a crash or another script, can log once the directory is gone.
- When the service stops, it empties the log, so that a reader who still has it open holds nothing, unmounts the directory and restarts coturn. The parts that delete come before the restart, which can take time.
- A second start does nothing, because the service already runs. A restart turns the log off and leaves it off, because its last `ExecStopPost=` line cancels the start. Otherwise a tool that restarts services after an upgrade would begin 6 new days with nobody asking.
- The log goes only to that file. `no-stdout-log` stays, so the journal gets no line of it. The journal does say when the log was turned on and off.
- `log-file` leaves `/etc/turnserver.conf`: coturn 4.6.1 keeps the config's log file and ignores the one on its command line.
- `/privacy` says what the log holds, STUN included, and that it turns itself off.
- The steps are in `docs/runbooks/relay-log.md`. Starting a relay takes no new hand step (0139).

### Replacements

| Record | Where it says                                                                                    | Read                                                                                                                   |
| ------ | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| 0007   | Decision: "No relay log by default: `no-stdout-log`, `simple-log`, `log-file=/dev/null`."        | The same, with `--log-file=/dev/null` on coturn's command line, from its drop-in `log.conf`, instead of in the config. |
| 0007   | Runbook, "Temporary log", all of it                                                              | `docs/runbooks/relay-log.md`.                                                                                          |
| 0013   | The list of what `/etc/turnserver.conf` holds: "`log-file=/dev/null`"                            | Not in the config. The drop-in `log.conf` has it.                                                                      |
| 0089   | The two blocks for "0007's Temporary log", on and off, and the bullet about them in Consequences | `docs/runbooks/relay-log.md`. It doesn't edit the config, so it takes no lock.                                         |

## Consequences

- The promise holds without anyone remembering it. What it can't cover is a copy that a maintainer makes of the log. The runbook says not to make one.
- Turning the log on or off, also by itself after 6 days, restarts coturn and ends the relayed transfers in progress.
- During an attack the log can fill its 64 MB in minutes. coturn then goes on relaying and drops new lines. If coturn also restarts while the log is full, it writes to `turn.log` in its private `/var/tmp`, on disk. systemd deletes that directory when coturn stops, so also when the log ends, and at boot after a crash.
- If systemd itself stops working while the box goes on running, nothing ends the log.
- Shown in the relay container on 2026-12-26, with the systemd 255 and coturn 4.6.1 that Ubuntu 24.04 ships: on, a second start, a coturn crash, a coturn restart, a coturn that can't start, a restart of the service, its sleep killed, a full log, a reader that holds the log open, the end of a sleep of a few seconds, and a restart of the container. "logs its traffic only while fidant-relay-log runs, and deletes the log by itself" in `apps/e2e/tests/networks.spec.ts` keeps the main ones.
- Not shown until a real box runs it: the Lightsail image, a real reboot, and the full 6 days.
