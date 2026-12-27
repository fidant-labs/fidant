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

- **A. A service that runs for 6 days and undoes everything when it stops, with all its state in memory (chosen).** systemd runs a service's `ExecStopPost=` lines however it ends: on time, stopped by hand, killed or failed at start. A reboot clears `/run`, and nothing starts the service at boot. The log gets a `tmpfs` of its own and not systemd's `RuntimeDirectory=`, which has no size limit: a long log would fill `/run` for the whole box.
- **B. The old steps plus a timer that turns the log off.** Two units, and the log outlives a timer that failed to start. The setting stays in `/etc/turnserver.conf`, so a reboot needs a step of its own, and the edits must share the config's lock with `fidant-relay-address`.
- **C. Age rules in `tmpfiles.d`.** They delete by the file's last write. coturn writes to the log all the time, so it never gets old, and the logging itself never stops.
- **D. coturn's log in the journal, with a shorter retention.** The retention is for the whole journal. A namespace of its own has one, but journald deletes only whole files, when it starts or rotates one, and needs another unit to end the logging.

## Decision

A.

- `systemctl start fidant-relay-log` turns the log on. The service mounts a `tmpfs` of 64 MB at `/run/fidant-relay-log`, makes the empty `turn.log` and the file `on` there and restarts coturn. Then it sleeps for 6 days, which leaves a day of the 7.
- coturn's unit reads its log options from that `on` file. Without it, coturn logs to `/dev/null`. So the options and the log are one directory, and go together: no start of coturn, by a crash or another script, can log once the directory is gone.
- Root owns the directory and coturn's group can only read it, so coturn can add lines to `turn.log` but can't replace it, for example with a link to a file that root would then empty.
- When the service stops, it deletes `on`, restarts coturn, empties the log and unmounts the directory, in that order. By the time the log is emptied, no coturn has it open, so nothing is added after that, and a reader who still has it open gets nothing. If coturn hangs, systemd gives it 90 seconds to stop, 90 to start and 90 to stop again, so the delete waits 4.5 minutes at most.
- A second start does nothing, because the service already runs. A restart turns the log off and leaves it off, because its last `ExecStopPost=` line cancels the start. Otherwise a tool that restarts services after an upgrade would begin 6 new days with nobody asking.
- The log goes only to that file. When coturn 4.6.1 can't write to its log, because the 64 MB are full, it goes on to `turn.log` in `/var/log`, `/var/tmp`, `/tmp` and its working directory, and then to stdout, without a restart and with no size limit. Its user can't write to `/var/log` or `/`, `ReadOnlyPaths=` in `log.conf` closes the two temporary directories, and `StandardOutput=null` keeps stdout, and stderr with it, out of the journal. Both lines are needed: without the first the log goes to disk, without the second to the journal.
- So the journal holds no line from coturn itself, only systemd's: when coturn and the log started and stopped, and coturn's exit code when it fails.
- `log-file` leaves `/etc/turnserver.conf`: coturn 4.6.1 keeps the config's log file and ignores the one on its command line.
- `/privacy` says what the log holds, STUN included, and that it turns itself off.
- The steps are in `docs/runbooks/relay-log.md`. Starting a relay takes no new hand step (0139).

### Replacements

| Record | Where it says                                                                                                                                                                                      | Read                                                                                                                            |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 0007   | Decision: "No relay log by default: `no-stdout-log`, `simple-log`, `log-file=/dev/null`."                                                                                                          | The same, with `--log-file=/dev/null` on coturn's command line, from its drop-in `log.conf`, instead of in the config.          |
| 0007   | Decision: "A log is turned on only to fix a fault or stop abuse, for at most 7 days, under `/run/coturn`, which lives in memory. Then it is turned off and deleted. The steps are in the runbook." | The same, under `/run/fidant-relay-log`. It turns itself off and deletes itself. The steps are in `docs/runbooks/relay-log.md`. |
| 0007   | Consequences: "A few coturn error paths still write plain messages to stderr, which reach the journal"                                                                                             | They go to `/dev/null`.                                                                                                         |
| 0007   | Runbook, "Temporary log", all of it                                                                                                                                                                | `docs/runbooks/relay-log.md`.                                                                                                   |
| 0013   | The list of what `/etc/turnserver.conf` holds: "`log-file=/dev/null`"                                                                                                                              | Not in the config. The drop-in `log.conf` has it.                                                                               |
| 0013   | "Three coturn drop-ins"                                                                                                                                                                            | Four: `log.conf` sets where coturn logs. `install.sh` also writes the service `fidant-relay-log`, which it doesn't start.       |
| 0013   | Consequences: "Five things restart coturn"                                                                                                                                                         | Six: turning the temporary log on or off, also by itself after 6 days, does too.                                                |
| 0089   | The two blocks for "0007's Temporary log", on and off, and the bullet about them in Consequences                                                                                                   | `docs/runbooks/relay-log.md`. It doesn't edit the config, so it takes no lock.                                                  |

## Consequences

- The promise holds without anyone remembering it. What it can't cover is a copy that a maintainer makes of the log. The runbook says not to make one.
- Turning the log on or off, also by itself after 6 days, restarts coturn and ends the relayed transfers in progress.
- During an attack the log can fill its 64 MB in minutes. coturn then goes on relaying and drops new lines until the log is turned off and on again.
- If coturn can't start, the journal has only its exit code. The reason, if coturn gives one, is in the temporary log.
- "In memory" holds only without swap, and `install.sh` sets up none. The mount option `noswap` would keep the log out of swap, but it needs Linux 6.4, and a kernel that doesn't know it refuses the mount. So the runbook's start command turns the log on only when there is no swap.
- If systemd itself stops working while the box goes on running, nothing ends the log.
- Shown in the relay container on 2026-12-26, with the systemd 255 and coturn 4.6.1 that Ubuntu 24.04 ships: on, a second start, a coturn crash, a coturn restart, a coturn that can't start, a restart of the service, its sleep killed, a mount that fails, a full log with no coturn restart, with one and with a crash, coturn's user trying to replace the log, a reader that holds the log open while sessions close, the end of a sleep of a few seconds, and a restart of the container. After each, coturn relayed or answered STUN, and neither the disk nor the journal held a line from coturn. "logs its traffic only while fidant-relay-log runs, and deletes the log by itself" in `apps/e2e/tests/networks.spec.ts` keeps the main ones.
- Not shown until a real box runs it: the Lightsail image and whether it has swap, a real reboot, and the full 6 days.
