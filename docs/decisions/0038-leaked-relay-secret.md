# 0038: The relay's leaked secret runbook as one gated command

- Status: Accepted
- Date: 2026-11-29
- Linear: FID-350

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
