# 0038: The relay's leaked secret runbook as one gated command

- Status: Accepted
- Date: 2026-11-29
- Linear: FID-350
- Features: relay

This record amends 0013 (`0013-relay-service.md`) and 0015 (`0015-relay-switch.md`). Read them with the replacements under Decision.

## Context

- 0013's "A leaked secret" ends a relay secret that may have leaked. New secrets are made first, on the app box (0015's "New secrets for every relay"). Then, on the relay box, `previous` is deleted, the secret service runs again so the database holds only `current`, and coturn restarts, which ends the allocations made with the old secret.
- Its gate is a time comparison made by eye: run the block only once `stat -c %y /var/lib/fidant-relay/current` prints a time later than the step that made new secrets. Nothing in the block enforces it, which `docs/decisions/README.md` asks for.
- The time gate is also unsound. In 0015's "A leaked relay key", a relay under the same `id` and master gets the same secret sealed to its new key. If that hand-out lands after the noted time, `current` is newer than it and still holds the leaked secret. The block then restarts coturn, its count check passes, and the leaked secret stays current. 0013's `stat` comparison fails the same way when the time is noted before the restart that makes new secrets.
- The block's first `systemctl start` is redundant once the gate holds, and harmful when it doesn't: run before the new secret arrives, it changes nothing, and the second start keeps the leaked secret current.
- FID-185 tried to fix both with one sub-bullet in `AGENTS.md` (pull request #190). Its reviews moved the item here. The last reviewed form saved `sha256sum </var/lib/fidant-relay/current` to `/root/leaked-current.sha256` before the new secrets, and after them ran one `&&` chain that compared the hash, deleted `previous`, ran the service, compared the database with `current`, restarted coturn and printed `restarted`. The security and code reviewers walked it through every path of `fidant-relay-apply-secret` and found none where it printed `restarted` with the leaked secret still in the database or in `previous`. The CI reviewer blocked it only because the hash file is a stored trace that "Every path and its traces" in `docs/how-fidant-works.md` must list, and because the change belongs in a record that amends 0013.
- What `fidant-relay-apply-secret` in `apps/infra/relay/install.sh` does on the relay box:
  - On a new secret it writes `previous-since`, moves `current` to `previous` and writes the new secret to `current`. That isn't atomic: `current` is briefly missing, then empty.
  - It wants the sorted, distinct lines of `current` and `previous`, and rewrites the database only when its rows differ from that.
  - It deletes `previous` and `previous-since` once `previous-since` is more than 24 hours old, and only on a hand-out that opens.
- `fidant-relay-secret` exits 0 without calling apply when the fetch fails. So the database changes only on a fetch that succeeds, and then holds what the app hands out at that moment.
- `/var/lib/fidant-relay` is `750 root:turnserver`, so a command run without root reads nothing there.
- Shell facts, run under dash and bash in an `ubuntu:24.04` container on 2026-11-27 (GNU coreutils 9.4, diffutils 3.10, sqlite3 3.45.1):
  - `sha256sum <file` reads back through `$( )` as 67 characters: 64 hex characters, two spaces and `-`.
  - `sqlite3 /var/lib/fidant-relay/turndb 'SELECT value FROM turn_secret' | cmp -s - /var/lib/fidant-relay/current` exits 0 only when the table holds one row equal to `current`.
  - `cmp` exits 1 when the inputs differ and 2 on a missing file, so `! cmp -s a b` passes on a missing file. A gate built on `cmp` must restart only on exit 0.
  - `sqlite3` prints each row followed by `\n`, and `current` is written with `printf '%s\n'`, so a database of one row X hashes like a `current` that holds X. The gate compares the database's hash with the one hash `after` it read from `current`, not with `current` read again, because an interleaved hand-out can leave the leaked secret as the only row of the database and in `current` at the second read. It then compares `current` with the same `after` once more, and checks for `previous`, because a hand-out whose database write fails (`fidant-relay-apply-secret` moves `current` to `previous` and writes the new `current` before it writes the database) changes the files and not the database.

## Options considered

### What the gate compares

| Option                                                         | For                                                                  | Against                                                                                                                                                                          |
| -------------------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A: `current`'s time against the step that made new secrets     | Prints only a time, no value of the secret.                          | Unsound in 0015's leaked-key flow and when the time is noted too early (above). A command can't know which time to compare with.                                                 |
| B: a hash of `current` saved in `/root` before the new secrets | Reviewed sound. Survives a closed session.                           | A stored value derived from a secret, which "Every path and its traces" and the `/how/traces` explorer must list, and which a crash or a forgotten step leaves on the box.       |
| C: the same hash held in a variable of one root shell (chosen) | As sound as B. Writes nothing on the relay box, so no trace to list. | The session must stay open from before the new secrets to the restart. A closed session loses the hash, and the recovery makes yet another secret, about 150 s without a relay.  |
| D: a helper script in `install.sh` that does the whole runbook | One short command to type.                                           | Any change to `install.sh` replaces the relay box, and the new box's key needs a pull request to `apps/server/relays.json` before it gets a secret (0013). The gate is the same. |

### How the command reports

| Option                                     | For                                                        | Against                                                                                                                             |
| ------------------------------------------ | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| One `&&` chain that prints `restarted`     | Short. Proven by the reviews.                              | Prints nothing on every failure, so the operator can't tell a late save from a fetch that keeps failing or a shell that isn't root. |
| `if`/`elif`, one line per failure (chosen) | The same conditions in the same order, each failure named. | Longer to paste. The restart is the last condition, reached only when every check before it passed.                                 |

## Decision

Option C, reported line by line. The runbook below replaces 0013's "A leaked secret".

### The runbook

Every relay-box command runs in Lightsail's browser SSH to the relay box, `fidant-relay-sto-<hash>` in `fidant-poc` (eu-north-1) for `sto`, as root through `sudo -i`, in one session kept open from step 1 to step 4. Step 2 runs elsewhere, as it names. The relay status is `curl -s https://fidant.se/relay-status; echo` from any machine (0015).

The same runbook ends a leaked secret that is only `previous`, not `current`: step 3 deletes `previous` either way.

**Step 1, on the relay box, before anything makes new secrets.** Run it only while the relay status shows the relay up, so `current` holds the secret the app hands out, the leaked one:

```sh
h=$(sha256sum </var/lib/fidant-relay/current) && [ "$h" != "$(sha256sum </dev/null)" ] && before=$h && echo saved
```

- It must print `saved`. If it doesn't, the shell isn't root or the relay has no secret yet. Then open a root shell, or wait a minute, and run it again.
- Make no new secrets until it prints `saved`.
- Run it only once. A second run after the new secret has arrived saves the new one, and step 3 then reports `current unchanged`.

**Step 2, elsewhere: make new secrets.**

- Today: 0015's "New secrets for every relay", which deletes the master and restarts the app on the app box. After a leaked relay key, 0015's "A leaked relay key" command instead, with step 1 run on the relay box that has the new key.
- Once 0023 is Accepted: the `FidantSignal` deploy that raises `relayMasterGeneration` (0023, "0015's runbooks without a shell"), and the steps below only after `cdk deploy` has ended. The relay status is then `curl -s https://sto.signal.fidant.se/relay-status; echo`.

**Step 3, on the relay box, in the same root shell, once the relay status shows the relay up again.** The relay fetches the new hand-out within about 80 seconds and the next check follows within 60, so this is about 150 seconds after step 2:

```sh
if [ "$(id -u)" != 0 ]; then echo 'not root'
elif [ ${#before} -ne 67 ]; then echo 'nothing saved'
elif ! after=$(sha256sum </var/lib/fidant-relay/current) || [ "$after" = "$before" ] || [ "$after" = "$(sha256sum </dev/null)" ]; then echo 'current unchanged'
elif ! { rm -f /var/lib/fidant-relay/previous /var/lib/fidant-relay/previous-since && systemctl start fidant-relay-secret.service; }; then echo 'secret service failed'
elif [ "$(sqlite3 /var/lib/fidant-relay/turndb 'SELECT value FROM turn_secret' | sha256sum)" != "$after" ]; then echo 'database differs from current'
elif [ "$(sha256sum </var/lib/fidant-relay/current)" != "$after" ] || [ -e /var/lib/fidant-relay/previous ]; then echo 'database differs from current'
elif ! systemctl restart coturn; then echo 'coturn restart failed'
else echo restarted
fi
```

It must print `restarted`. Each line it can print:

| Output                          | Meaning and what to do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `restarted`                     | Success: after the delete and the service run, the database holds exactly one row, the secret that `current` held when the gate read it, `current` still holds that secret, there is no `previous`, and coturn has restarted. Go on with step 4.                                                                                                                                                                                                                                                                                                                           |
| `not root`                      | Open a root shell with `sudo -i`. `before` doesn't carry into the new shell, so then act as for `nothing saved`.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `nothing saved`                 | This shell holds no saved hash: it isn't the shell of step 1, or step 1 didn't print `saved`. Run step 1 again, then step 2 again. That makes yet another secret, about 150 seconds more without a relay.                                                                                                                                                                                                                                                                                                                                                                  |
| `current unchanged`             | `current` is what step 1 saved, is empty or is missing. Read the relay status. `"up":false` and step 2 ended less than about 150 seconds ago: wait a minute and run step 3 again. `"up":true`: step 1 ran after the new secret arrived, or a hand-out of the old secret came after it, so run steps 1 and 2 again. `"up":false` for longer: the relay isn't fetching, so run the fetch-path check in 0013's Consequences (its `curl … -w '%{http_code}\n'` must print `200`), then step 3 again.                                                                           |
| `secret service failed`         | `journalctl -u fidant-relay-secret -n 20 --no-pager` shows why. Its lines carry no secret (0013, and a `networks.spec.ts` test checks it). Then run step 3 again.                                                                                                                                                                                                                                                                                                                                                                                                          |
| `database differs from current` | Either the database isn't exactly the one secret the gate read from `current`, or `current` changed or a `previous` appeared since the gate read it. The gate's fetch failed, brought another secret, or a hand-out came during the gate. The gate deleted `previous`, but a hand-out can have made a newer one, and the database can still hold the old row. Wait a minute and run step 3 again; running it again is always safe. If it keeps printing this, run the fetch-path check in 0013's Consequences. If it turns into `current unchanged`, act as for that line. |
| `coturn restart failed`         | Run step 3 again, and read `systemctl status coturn`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Nothing at all                  | The shell or the session ended. Open a new root shell and act as for `nothing saved`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

**Step 4, on the relay box, about 10 minutes after `restarted`:**

```sh
test -e /var/lib/fidant-relay/previous || echo clean
```

- It must print `clean`. If it doesn't, a later hand-out has made another change since the restart: run the runbook again from step 1.
- Then leave the root shell with `exit`, which drops `before` and `h`.
- The restart ends the allocations made with the leaked secret and drops every relayed transfer in progress, as 0013's block did.

### Why `restarted` means the leaked secret is gone

- `restarted` needs, all read after the delete and after a full run of the secret service (`systemctl start` on a running service joins that run): the database is exactly one row whose SHA-256 is `after`, the hash the gate read from `current`; `current` still hashes to `after`; and there is no `previous`.
- `after` differs from `before`, the hash of the leaked secret, and from the hash of empty input. That `before` holds the leaked secret is what step 1 on a relay that is up guarantees, and step 1 refuses an empty `current`. So at the comparison none of the three places coturn can get a secret from holds the leaked secret: the one database row is not it, `current`, which a later apply would move to `previous` and write to the database, is not it, and there is no `previous`.
- A hand-out of the leaked secret that is still in `current`, in `previous` or in the database at those final reads is refused: the gate prints `database differs from current` or `current unchanged`. A hand-out that landed earlier and was replaced again, before the gate read `after`, leaves nothing of the leaked secret, and the gate rightly prints `restarted`. A hand-out whose database write failed leaves the files changed and the database not, which the `current` and `previous` checks catch. This is the case that 0015's leaked-key flow and an old task of 0023's flow can produce.
- A hand-out after the comparison, at any later time, moves `current` to `previous` for 24 hours, so step 4 sees `previous` within its 10 minutes. Step 2's rule (in 0023's form, only after `cdk deploy` has ended) makes it unlikely.

### Traces

- `before` (and `h`) is the SHA-256 of a random 256-bit secret. It lives in one root shell's memory for a few minutes and is never printed: step 1 prints only `saved`, so neither the screen nor Lightsail's terminal stream carries it.
- No value reaches a command's arguments: `sha256sum` reads the file on stdin, `[` is a builtin, and `sqlite3` gets a path only.
- The shell's history saves the typed lines, such as `h=$(sha256sum </var/lib/fidant-relay/current) && …`, which hold no value, and `sudo` logs only `sudo -i`.
- `h` holds the same hash as `before`. Root can read `current` itself, so the hash gives root nothing new. `exit` at the end drops both.
- The runbook stores nothing derived from a secret on the relay box, so "Every path and its traces" in `docs/how-fidant-works.md` and the `/how/traces` explorer need no change.

### Replacements to 0013

- "A leaked secret": the whole section, from "The app's secret for a relay changes only when the app box is replaced" to "Never print the secret files (see above).", reads as the runbook above.

### Replacements to 0015

- "Replacements to 0006, 0007, 0008, 0009, 0011 and 0013", the row that starts "0013, A leaked secret": no longer applies. Read 0038's runbook instead.
- Consequences: "After a leak, "New secrets for every relay" below makes new ones, and 0013's runbook then removes the old one from the relay." reads "After a leak, "New secrets for every relay" below makes new ones, and 0038's runbook, around it, removes the old one from the relay."
- "New secrets for every relay": "This replaces step 0 of 0013's "A leaked secret". On the app box:" reads "This is step 2 of 0038's runbook. Run it only once step 1 there has printed `saved` on the relay box. On the app box:".
- "New secrets for every relay": "Then go on with 0013's "A leaked secret" on the relay box, comparing `current`'s time with this restart." reads "Then go on with step 3 of 0038's runbook on the relay box, in the same root shell as step 1."
- "A leaked relay key", as 0020 replaced it: "Or, once a maintainer has promoted the pull request with the new key and the app box runs that release, run the command below." reads "Or, once a maintainer has promoted the pull request with the new key and the app box runs that release, and step 1 of 0038's runbook has printed `saved` on the relay box that has the new key, run the command below."
- "A leaked relay key": "So go on with 0013's "A leaked secret" on the relay box, as under "New secrets for every relay"." reads "So go on with step 3 of 0038's runbook on the relay box, in the same root shell as step 1."

## Consequences

- Each redo of step 2, after `nothing saved`, a lost session or a late step 1, makes yet another secret and costs about 150 seconds more in which pairings get no relay.
- The browser SSH session must stay open from step 1 to step 4. How long Lightsail keeps an idle session open is not measured. A session that closes shows as nothing printed, or as `nothing saved` in a new shell, and the recovery above applies.
- The runbook runs on the relay box only. It has not been run on a Lightsail box. `pnpm e2e:networks` runs the commands read from this record in its relay container.
- The 0023 form of step 2 assumes the old task, with the old master, has stopped once `cdk deploy FidantSignal` returns. That is not verified on AWS. Step 4 catches a late hand-out from it.
- The 0023 form holds once 0023 is Accepted. Until then 0015's runbooks, as amended here, are in force.
- 0013's other runbooks are unchanged.
- `docs/how-fidant-works.md` still says the previous secret stays valid for 24 hours after a change "unless a second change ends it sooner". 0013's runbook already ended it sooner, by hand, and this one does the same, so that text is left as it is.
