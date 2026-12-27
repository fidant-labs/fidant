# The relay's temporary log

The relay keeps no log of the traffic. Turn one on only to fix a fault or stop abuse. One command starts it. It ends and deletes itself after 6 days, so nobody has to turn it off, and `/privacy` promises at most 7. `docs/decisions/0208-relay-log-ends-by-itself.md` says how. The steps are for `sto` and replace "Temporary log" in 0007 and its blocks in 0089.

The log holds the IP address of everyone who used the relay, also of browsers that only asked it for their address. Read it only on the box. Don't copy a line into a file, an issue, a pull request or a chat: a copy isn't deleted with the log, and neither is what your terminal keeps on screen, so close the shell when you are done.

Turning it on or off restarts coturn, which ends the relayed transfers in progress.

## 1. Open a shell on the box

On your computer, this prints the name of the box that carries the relay's address, which begins with `fidant-relay-sto-`:

```sh
aws lightsail get-static-ip --static-ip-name fidant-relay-sto-ip --profile fidant-poc --region eu-north-1 --query staticIp.attachedTo --output text
```

In the Lightsail console of `fidant-poc`, Stockholm, open that box and choose "Connect using SSH". Then run `sudo -i`. "Fidant AWS box access opened" may send an email about it. Every command below runs in that shell.

```sh
systemctl show -p LoadState --value fidant-relay-log
```

It must print `loaded`. `not-found` means that the box is older than FID-1007 and has no such log. Then stop here: a deploy of `main` replaces the box.

## 2. Turn it on

With swap, the log could be written to disk, so this starts it only when `/proc/swaps` holds nothing but its heading:

```sh
if [ "$(wc -l </proc/swaps)" = 1 ]; then systemctl start fidant-relay-log; else echo "not started: swap is on"; fi
```

It must print nothing. If it prints `not started: swap is on`, run `swapoff -a` and the command again.

Check that coturn runs and writes the log:

```sh
systemctl is-active coturn
tr '\0' '\n' <"/proc/$(systemctl show -p MainPID --value coturn)/cmdline" | grep -cx -e --verbose -e --log-file=/run/fidant-relay-log/turn.log
wc -l </run/fidant-relay-log/turn.log
```

They must print `active`, `2` and a number above 0. If coturn isn't `active`, the log is on all the same and may say why coturn doesn't start.

Check that it will end:

```sh
ps -o args=,etimes= -p "$(systemctl show -p MainPID --value fidant-relay-log)"
```

It must print `/usr/bin/sleep 6d` and a number, the seconds since the log was turned on. At 518400, 6 days, the log ends. Running the start command again changes nothing: the number goes on from where it was.

## 3. Read it

- `tail -f /run/fidant-relay-log/turn.log | cat -v` follows it. `cat -v` makes control characters harmless: strangers choose some of what coturn logs. The times are UTC. Stop it with Ctrl+C.
- It goes on when coturn restarts. It is in memory, so a reboot deletes it and turns it off.
- It takes at most 64 MB. `df --output=pcent /run/fidant-relay-log` prints how full it is. At `100%` coturn relays as before but drops new lines, and writes them nowhere else. To go on, turn it off (step 4) and on again (step 2), which deletes what it holds.

## 4. Turn it off early

Do this as soon as you have what you need.

```sh
systemctl stop fidant-relay-log
```

Check that coturn runs without it, and that the file is gone:

```sh
systemctl is-active coturn
tr '\0' '\n' <"/proc/$(systemctl show -p MainPID --value coturn)/cmdline" | grep -cx -e --log-file=/dev/null
find /run /tmp /var/tmp /var/log -name 'turn*log' | wc -l
```

They must print `active`, `1` and `0`. If coturn isn't `active`, run `systemctl restart coturn` and the check again. If the second or third number still differs, run `systemctl reboot`: the relay is away for a few minutes, and the log is gone. Then open the shell and run the check once more.
