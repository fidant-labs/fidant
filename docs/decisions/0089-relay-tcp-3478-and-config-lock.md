# 0089: The relay box without plain TCP 3478, and one lock for its config

- Status: Accepted
- Date: 2026-12-04
- Linear: FID-348
- Features: relay

This record amends 0007 (`0007-turn-relay.md`), 0013 (`0013-relay-service.md`), 0015 (`0015-relay-switch.md`) and 0044 (`0044-delete-the-app-box.md`). Read them with the replacements under Decision.

## Context

- 0013 opened TCP 3478 on the relay box in both firewalls, ufw in `apps/infra/relay/install.sh` and the Lightsail ports in `apps/infra/src/relay.ts`, as 0007 had on the app box, whose `TURN_URLS` named `turn:turn.fidant.se:3478?transport=tcp`. 0010 replaced that URL with a `turns:` URL on 443, because a network that lets TCP 3478 out lets TCP 443 out too.
- `apps/server/relays.json` gives the relay `stun:sto.relay.fidant.se:3478`, `turn:sto.relay.fidant.se:3478?transport=udp` and `turns:sto.relay.fidant.se:443?transport=tcp`. A `stun:` URL without a transport is UDP. `STUN_URLS` holds only that `stun:` URL, the CLI gets the same URLs as the page, and the server's check allocates over UDP (`apps/server/src/turn-check.ts`). So nothing we hand out or run uses TCP 3478. Only the "relays over TCP" test of `pnpm e2e:networks` did, with a URL of its own.
- `listening-port=3478` makes coturn listen on UDP and TCP 3478 whatever the firewalls do, and coturn's documentation says TLS sessions can connect to that plain TCP port, and plain TCP sessions to its TLS port, because it recognizes the type of traffic (`--listening-port` and `--tls-listening-port` in https://github.com/coturn/coturn/blob/master/README.turnserver, read 2026-12-04). coturn also listens on 3479 and for TLS on 444, which both firewalls keep closed (0013).
- Two scripts write `/etc/turnserver.conf`: the install and `fidant-relay-address`. Each reads the config, writes a new one under its own `mktemp` name and renames it over the old one (0013). When the two overlap, the later rename drops the other's change, for example an `external-ip` line written between the install's read and its rename. A writer that stops before its rename leaves its temp file in `/etc`, one more on each failed run.
- The install wrote the relay's key to `relay.key.new`, and the deploy hook wrote `turn.key.new`, `turn.crt.new` and `turn.pub.new`. Two overlapping runs share such a name, and one can move the other's half-written file into place (`apps/infra/AGENTS.md`).
- Any change to `install.sh` replaces the relay box, and the new box's key needs a pull request to `apps/server/relays.json` before the server offers the relay again (0013, 0015). FID-348 gathers these fixes so that they cost one replacement.

## Options considered

### TCP 3478

| Option                                          | For                                                                  | Against                                                                                                                                                                              |
| ----------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Keep it open                                    | Nothing changes.                                                     | A port that no URL uses, open to everyone, and one more listener that 0043's counts and cut would have to cover.                                                                     |
| Close it in both firewalls (chosen)             | The open ports match the URLs. coturn's 3479 and 444 are handled so. | coturn still listens on it behind the firewalls.                                                                                                                                     |
| Also turn coturn's TCP listeners off (`no-tcp`) | Nothing listens on TCP 3478.                                         | The documentation doesn't say whether it changes what the TLS port on 443 accepts, and it changes the config both e2e stacks copy (`relayConfig` in `apps/e2e/src/stack/coturn.ts`). |

### The lock

| Option                                            | For                                                                                                      | Against                                                                                                                                                |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `flock` on `/etc/turnserver.conf` itself          | No new file.                                                                                             | Each rename gives the config a new inode, so one writer can hold a lock on the old file while the other takes one on the new file.                     |
| `flock` on a file in `/run/lock`                  | The usual place for lock files.                                                                          | Anyone can create a file there (mode 1777 on Ubuntu 24.04, read in the `ubuntu:24.04` image on 2026-12-04), so another user could take the lock first. |
| `flock` on `/run/fidant-relay-conf.lock` (chosen) | Only root can create a file in `/run`, and it is made 0600 so that no other user can open it to lock it. | One more file on the box, empty and gone at reboot.                                                                                                    |

## Decision

- Both firewalls close TCP 3478. ufw allows TCP 22, 80 and 443, UDP 3478 and UDP 49152–65535, and the Lightsail ports are the same, with 22 from `lightsail-connect` only. coturn keeps listening on TCP 3478 behind them, as it does on 3479 and 444.
- The cap's open ports for the relay box are its Lightsail ports (`apps/infra/src/box.ts`), so a cap that ends reopens the same five. Its capped ports don't change.
- Both writers of `/etc/turnserver.conf` take `flock` on `/run/fidant-relay-conf.lock` before they read the config and let it go right after the rename. A writer that finds it held waits up to 60 s (`flock -w 60`), then prints `fidant-relay: the config lock is still held after 60 s` on stderr and stops with exit 1, so a lock that something holds for good fails the install or the `fidant-relay-address` service in the journal instead of hanging it, and the timer starts the service again. `fidant-relay-address` takes it after it has looked up the relay's name, so a slow lookup holds nothing up.
- Each writer removes its temp file when it stops before the rename, on a failure and on `HUP`, `INT` or `TERM`, which each writer traps with `exit 1` so that its `EXIT` trap runs: dash runs no `EXIT` trap when a signal kills it. Each sets its variable empty and both traps before it makes the file, so only a signal that kills `mktemp` itself, after it made the file and before it printed the name, can leave one. Nothing can run on `SIGKILL`.
- The install makes `relay.key` under a `mktemp` name beside it. The deploy hook writes the new key, the certificate and the public key it compares in a directory from `mktemp -d` in `/etc/fidant-relay/tls/`, moves the key and the certificate into place, and removes the directory when it ends. A test in `apps/infra/src/stacks.test.ts` refuses a fixed temp name, `.new` among them.
- `fidant-relay-apply-secret` resets a `previous-since` it can't read in one place instead of two. Which values it resets doesn't change.

### Replacements to 0007, 0013, 0015 and 0044

| Where it says                                                                                                                                                                                                                     | Read                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0013, What the script installs, `/etc/turnserver.conf`: "Each run of a writer uses its own temp file from `mktemp /etc/turnserver.conf.XXXXXX` and renames it into place."                                                        | Each run of a writer takes the lock on `/run/fidant-relay-conf.lock` (root's, 0600, empty) before it reads the config, writes its own temp file from `mktemp /etc/turnserver.conf.XXXXXX`, renames it into place and then lets the lock go. A writer that stops before the rename, on a failure or on `HUP`, `INT` or `TERM`, removes its temp file. |
| 0013, Firewall: "ufw denies incoming and allows outgoing, and opens TCP 22, 80, 443 and 3478, UDP 3478 and UDP 49152–65535, to everyone."                                                                                         | ufw denies incoming and allows outgoing, and opens TCP 22, 80 and 443, UDP 3478 and UDP 49152–65535, to everyone.                                                                                                                                                                                                                                    |
| 0013, The Stockholm relay box: "Lightsail ports: TCP 22 from `lightsail-connect` only; TCP 80, 443 and 3478, UDP 3478 and UDP 49152–65535 from everyone, over IPv4 and IPv6."                                                     | Lightsail ports: TCP 22 from `lightsail-connect` only; TCP 80 and 443, UDP 3478 and UDP 49152–65535 from everyone, over IPv4 and IPv6.                                                                                                                                                                                                               |
| 0013, Consequences: "coturn also opens TLS on 444 and listens on 3479. Both firewalls keep them closed. It accepts TLS on 3478 too, which is open, as on the app box."                                                            | coturn also opens TLS on 444, listens on 3479, and takes plain TCP and TLS on TCP 3478. Both firewalls keep them closed.                                                                                                                                                                                                                             |
| 0013, Consequences: "`pnpm e2e:networks` runs the script at boot in an Ubuntu container (`apps/e2e/networks/relay`), with the run's certificate in place of Let's Encrypt's, and relays over UDP, TCP and TLS on 443 through it." | The same, except that it relays over UDP and TLS on 443 through it.                                                                                                                                                                                                                                                                                  |
| 0013, Status: "coturn is active, and ufw lists the six rules above."                                                                                                                                                              | coturn is active, and the two checks below this table print their lines.                                                                                                                                                                                                                                                                             |
| 0007, Temporary log, the "On, then note the date" block                                                                                                                                                                           | The "On" block below this table.                                                                                                                                                                                                                                                                                                                     |
| 0007, Temporary log, the "Off, within 7 days" block                                                                                                                                                                               | The "Off" block below this table.                                                                                                                                                                                                                                                                                                                    |
| 0015, The cap: "the relay box: its 6 ports (0013), capped to TCP 22 from `lightsail-connect` and TCP 80, so certbot can still renew."                                                                                             | the relay box: its 5 ports (0013, as this record amends it), capped to TCP 22 from `lightsail-connect` and TCP 80, so certbot can still renew.                                                                                                                                                                                                       |
| 0044, as it replaces 0011's Pause the cap: "Restore the relay box's 6 open ports (0013) by hand."                                                                                                                                 | Restore the relay box's 5 open ports (0013, as this record amends it) by hand.                                                                                                                                                                                                                                                                       |

The Status checks of 0013 are:

```sh
ufw status | awk 'NR > 4 && NF { sub(/ +ALLOW .*/, ""); print }' | paste -sd, -
```

It must print `22/tcp,80/tcp,443/tcp,3478/udp,49152:65535/udp,22/tcp (v6),80/tcp (v6),443/tcp (v6),3478/udp (v6),49152:65535/udp (v6)`. Plain `ufw status` doesn't show the default policies, so a second check reads them:

```sh
ufw status verbose | grep -c '^Default: deny (incoming), allow (outgoing),'
```

It must print `1`.

0007's Temporary log, on, then note the date. Every edit of `/etc/turnserver.conf` runs inside one lock, taken on a 0600 file, so a writer can't read the config between the two edits:

```sh
install -d -o turnserver -g turnserver -m 700 /run/coturn
(umask 077 && flock -w 60 /run/fidant-relay-conf.lock sh -c 'sed -i "s|^log-file=.*|log-file=/run/coturn/turn.log|" /etc/turnserver.conf && echo verbose >>/etc/turnserver.conf') && systemctl restart coturn
grep -c -e '^verbose$' -e '^log-file=/run/coturn/turn.log$' /etc/turnserver.conf
```

The last line must print `2`. `flock -w 60` stops without a word when the lock stays held, so this line is what shows the log is on.

0007's Temporary log, off, within 7 days:

```sh
(umask 077 && flock -w 60 /run/fidant-relay-conf.lock sed -i -e 's|^log-file=.*|log-file=/dev/null|' -e '/^verbose$/d' /etc/turnserver.conf) && { systemctl restart coturn; rm -rf /run/coturn; }
grep -c -e '^verbose$' -e '^log-file=/run/coturn/' /etc/turnserver.conf
```

The last line must print `0`. By the restart the config already logs to `/dev/null`, so the log's directory goes whether or not the restart succeeds.

## Consequences

- The merge's deploy replaces the relay box, and the server offers no relay until a pull request commits the new box's public key to `apps/server/relays.json` and the release of its merge replaces the signaling task (0013, 0015). So a maintainer times the merge.
- A client that tries TURN or STUN over plain TCP on 3478 gets no answer. Nothing we hand out names it.
- The relay box has one more file, `/run/fidant-relay-conf.lock`. The kernel lets a `flock` lock go when the last descriptor of the open file that holds it closes (https://man7.org/linux/man-pages/man2/flock.2.html, read 2026-12-04), so a writer that dies holding it doesn't keep the other waiting. Each writer holds it only while it reads, writes and renames the config.
- 0007's Temporary log steps edit `/etc/turnserver.conf` by hand, and the blocks above take the same lock for every edit, so they can't lose a writer's update or be lost to one. `flock -w 60` makes each step fail after 60 s instead of waiting for good.
- `pnpm e2e:networks` no longer relays over TCP 3478. "comes up from install.sh with its key and firewall" reads ufw's rules exactly, and a test checks that a writer that stops early leaves no temp file and that each writer waits for the lock. On 2026-12-04, `pnpm e2e:networks --grep "the relay box"` ran against the new script with the old "relays over TCP" test still in it. That test alone failed: the sender's candidate gathering never completed, and the test ran into its 90-second timeout. So ufw drops TCP 3478 in the relay container too. The other 18 tests passed.
- 0043 is Proposed and counted bytes on TCP 3478 too. It now counts UDP 3478 and TLS on 443.
