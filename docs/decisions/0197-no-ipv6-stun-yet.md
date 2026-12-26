# 0197: No STUN over IPv6 until the relay has an address that outlives its box

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-332
- Features: relay, cli

This record amends 0015 (`0015-relay-switch.md`) in one place, under "Replacement". 0015 is not superseded. No code changes.

## Context

- Since 0015 our pages get one STUN server, `stun:sto.relay.fidant.se:3478`, whose name has only an A record. A browser hides its own addresses behind `.local` names, so it can tell a browser on another network only its public IPv4 address. Two browsers that both have IPv6 can't use it between two networks. When IPv4 can't connect them, they need the relay, which the sender has to allow (0036). 0015's Consequences accepted this.
- FID-332 asks for a fourth URL in `apps/server/relays.json`, `stun:[<the box's IPv6 address>]:3478`, handed out only while the relay's check passes. On 2026-11-26 David accepted that the other browser and our relay then see each browser's IPv6 address. Nobody had weighed a stale address behind a name.
- Two later records undo that design:
  - 0185: the pages and the CLI take only STUN URLs that the pages name at build time, character by character. A replaced box gets a new IPv6 address, so each replacement would need a commit with the new one, a hand step against 0139.
  - 0139: the issue counts on a replaced box failing its check until a pull request commits its key. Now a new box is trusted by its certificate, so the relay is up again about 15 to 25 minutes after a replacement (0139's estimate), whatever an IPv6 URL still points at. The issue's guard could still cover a normal replacement, but not one whose DNS deploy fails or is skipped. The check and the signaling task use IPv4 only (`turn-check.ts`; `signal.ts` gives the VPC no IPv6), so the server can't test an IPv6 address either.

### Who would gain

- 40.6 % of users in Sweden can use IPv6 (APNIC, 30-day average to 2026-11-22, from the issue). If the two ends were independent, both would have it in about 16 of 100 pairs. Only those of the 16 that IPv4 can't connect gain. If a quarter of all pairs needed the relay, and needing it had nothing to do with having IPv6, that would be about 4 in 100. If the two go together, as they may on mobile networks with carrier NAT, it could be more, but never more than the 16. We have no count of either: the server logs the path of most attempts, but not whether an end has IPv6.
- Those pairs aren't lost today. They connect through the relay when the sender allows it.
- The CLI signals its IPv6 address as it is, not behind a `.local` name (measured below). So a browser with IPv6 can already try it directly.

### What was measured

On 2026-12-26, on one Mac with IPv6, against coturn 4.19.2 on the same Mac with `install.sh`'s listening settings. The CLI's last row used loopback addresses. Nothing was sent to a server of ours. The box runs Ubuntu's coturn, an older version.

| Question                                                 | Chromium 161             | Firefox 162                                                                                           | WebKit 27.2              | The CLI's library (libdatachannel 0.24.6)                                                                 |
| -------------------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------- |
| Are its own IPv6 addresses hidden?                       | Yes, only `.local` names | Yes, only `.local` names                                                                              | Yes, only `.local` names | No                                                                                                        |
| Does a `stun:[<IPv6>]` URL give its public IPv6 address? | Yes                      | Yes                                                                                                   | Yes                      | It has it already                                                                                         |
| Does a name with only an AAAA record?                    | Yes                      | Not shown: the test name ended in `.local`, and such a name with only an A record gave nothing either | Not shown, as Firefox    | As above                                                                                                  |
| With an IPv4 and an IPv6 STUN URL                        | Both addresses           | Not shown                                                                                             | Not shown                | **Its public IPv4 address in only 20 of 40 runs** (7 of 20, then 13 of 20), against 40 of 40 with one URL |
| With one URL whose name has an A and an AAAA record      | Both addresses           | Not shown                                                                                             | Not shown                | Both, in 20 of 20 runs                                                                                    |

- The CLI's library shuffles its servers and uses one STUN server (`src/impl/icetransport.cpp` at v0.24.6: "Randomize servers order", "Pick a STUN server"). So a second `stun:` URL, for IPv6 only, would cost every CLI that takes it its public IPv4 address about half the time, and with it direct routes that work today. A released CLI keeps the library it was released with, so filtering the URL out in a new one doesn't help those already installed.
- coturn without `listening-ip` listened on every address, IPv6 too. The box's `ufw` rules and Lightsail firewall allow UDP 3478 over IPv6 (`install.sh`, `relay.ts`). So `install.sh` probably needs no change. Nobody has asked the box itself.

### A name for the address

- A name of its own, such as `stun.sto.relay.fidant.se`, keeps a changing address out of the list. Its address can come from the deploy as in 0152: `AWS::Lightsail::Instance` returns `Ipv6Addresses` (https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-lightsail-instance.html, read 2026-12-26; `attrIpv6Addresses` in the installed CDK).
- No certificate check touches such a name. certbot asks only for `RELAY_NAME`, and the server reads the certificate at the host of the `turn:` and `turns:` URLs (`parseRelay`). An AAAA record on `sto.relay.fidant.se` itself would touch them: Let's Encrypt validates over IPv6 first (https://letsencrypt.org/docs/ipv6-support/, from the issue). The CAA record at `relay.fidant.se` lets Let's Encrypt issue for every name below it over HTTP, so whoever answered at a stale address could get a certificate for the new name. A CAA record of its own, `0 issue ";"`, stops that.
- `parseIceServers` allows 4 URLs, and `sto` uses 3.

### How long an old address stays in use

Lightsail releases an instance's IPv6 address when the instance is deleted, and it can't be got back (https://docs.aws.amazon.com/lightsail/latest/userguide/understanding-public-ip-and-private-ip-addresses-in-amazon-lightsail.html, read 2026-12-26). It has no static IPv6 address (https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-faq-networking.html, read the same day). The static IPv4 address, which the A record names, survives every replacement.

CloudFormation makes the new box, moves the static IPv4 address, then deletes the old box. `cdk deploy` returns only after that, and `FidantDns` deploys in a later job (0152). So the name always points at a released address for a while:

| Case                                                                                                                                 | How long the name gives the old address after its release                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A normal replacement                                                                                                                 | The rest of the `app` job, the whole `dns` job, up to about 60 s in Route 53, then the record's lifetime in resolvers: 60 s if we set it, or CDK's default of 30 minutes, which the relay's A record has today. Minutes in all, not measured. Each job may take 60. |
| `FidantApp` fails and rolls back                                                                                                     | Not at all. The old box and its address stay.                                                                                                                                                                                                                       |
| `FidantApp` ends well, but a later step of `app`, or `dns`, fails or is cancelled, or a maintainer deploys `FidantApp` alone by hand | **No limit.** It lasts until someone deploys `FidantDns`. The relay works over IPv4 all that time, and no alarm is set for it.                                                                                                                                      |
| The old box can't be deleted                                                                                                         | Not at all, if `dns` ran: the name gives the new address by the time someone deletes the old box by hand.                                                                                                                                                           |

- The server's check shortens none of this: it sees IPv4 only, and a relay that is down still has its `stun:` URLs handed out (0015).
- An open page looks the name up again for each new connection. Chromium also keeps asking the address it found, every 10 s, for as long as a connection lives, or for 2 minutes on a network it counts as expensive (`stun_port.h` and `p2p_constants.h` in WebRTC's source, read 2026-12-26). So a long transfer keeps asking the old address until it ends. The other browsers weren't checked.
- Who gets the address next isn't documented. Lightsail assigns it and nobody can choose one. If it is drawn at random from a /64, a stranger getting that exact one is very unlikely. We found no AWS page that says so, and can't promise it.
- Whoever had it would learn the IPv6 address of every browser that asks, and could answer with a forwarder's address, so that both pages say "Direct connection" for a route that isn't (0185, Context). They would get no key and no file content.

## Options considered

| Option                                                                                                          | For                                                                                                            | Against                                                                                                                                                                                            |
| --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. No STUN over IPv6 for now (chosen)                                                                           | Nothing can go stale. No new machinery.                                                                        | Pairs that only IPv6 could connect directly keep needing the relay. Their share grows with IPv6.                                                                                                   |
| B. The box's address in `relays.json`, as the issue asks                                                        | No DNS record.                                                                                                 | A commit for each replacement, against 0139. The issue's guard no longer works. It costs the CLI its IPv4 address half the time.                                                                   |
| C. A fourth URL with a name that has only an AAAA record                                                        | The address follows the deploy.                                                                                | A stale address, with no limit after a failed deploy. The CLI must drop the URL first, and `MINIMUM_CLI` must rise.                                                                                |
| D. One `stun:` URL in place of today's, with a name of its own that has an A and an AAAA record                 | The address follows the deploy. The CLI keeps its IPv4 address with no change. Uses no fourth slot in the end. | The same stale address. Two releases, so that open pages know the new URL before the old one goes. A stale or missing AAAA record is silent.                                                       |
| E. C or D, and the AAAA record is removed before the old box is deleted                                         | Closes the gap in a normal replacement and after a failed `dns` job.                                           | A `FidantDns` deploy and a wait before `FidantApp`, only when the box will change, so the pipeline must predict that. A hand deploy still skips it. Running transfers keep asking the old address. |
| F. An address that outlives the box: STUN on a small EC2 machine in our own VPC, or a relay host that keeps one | No stale address, so no guard is needed.                                                                       | A second machine to run, pay for and patch, for this alone. Of the hosts in 0151, none is chosen yet.                                                                                              |
| G. The box reports its IPv6 address with its signed key, and the server hands it out                            | The server drops the address with the box.                                                                     | 0185 makes the pages refuse any address they don't name. Loosening that gives a broken-into signaling server back the choice of STUN server.                                                       |

## Decision

Option A. The relay's list stays as it is, with one `stun:` URL over IPv4.

- By the guess above, the gain is about 4 pairs in a hundred, and 16 at the very most, and they have the relay today. Against it stands a name that points at an address we no longer hold, for minutes at every replacement and without a limit after a failed deploy. The harm from that is unlikely, but it would make two things our pages say untrue: who sees your IP address, and that a direct connection is direct. We would not see it happen.
- The guard that made the issue's design safe no longer covers the worst case since 0139: a box that is replaced while its DNS deploy fails. Nothing we have replaces it.

### What would change this

Any one of these reopens the question:

1. A relay host that keeps an IPv6 address when its box is replaced, as Lightsail does with a static IPv4 address. FID-156, a second relay on another provider, checks for this when it compares hosts. Hetzner keeps one (https://docs.hetzner.com/cloud/servers/primary-ips/faq/, read 2026-12-26), but 0151 rules Hetzner out until our pipeline can sign in there without a stored key.
2. A static IPv6 address in Lightsail.
3. A count that shows many more pairs would gain. The `path` lines of the server's log, kept for 14 days, give a rough hint: `relay` lines against `direct`, `stun` and `relay` lines together. They count attempts, not pairs. They leave out the pairs that never connected, and the connections whose route the sender can't name (0181). `failed` lines can't be added, because every pair that asks for the relay logs one before it connects (0036). Well above the 4 in 100 guessed here, option F's own machine may be worth its cost.

### What a later design keeps to

- One `stun:` URL per relay, except while one replaces another: then both must give an IPv4 address, because the CLI's library uses one at random. So option D's name, with an A and an AAAA record, and not option C's.
- The new URL joins the list one release before the old one leaves it (0167, "Changing the relays"). `STUN_URLS` in `signal.ts` follows.
- The name is in no certificate, and has the CAA record `0 issue ";"`. `sto.relay.fidant.se` itself gets no AAAA record.
- `/privacy`, `/how`, its traces explorer and `docs/how-fidant-works/` speak of "public address" and "IP address" without a version, so they stay true today. A build changes them to say that the other browser and our relay see an IPv6 address too, which David accepted on 2026-11-26.
- Before it goes live, a maintainer checks what couldn't be checked without AWS or a second network: that the box's own coturn answers over IPv6; that the stack's `Ipv6Addresses` holds one address, the box's; that Firefox and Safari take the name, from a network with IPv6; and that two browsers on different IPv6 networks connect over it.

### Replacement

| Record             | Where it says                                                                                         | Read                                                                                                                                                                               |
| ------------------ | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0015, Consequences | "`sto` has no IPv6 URL, because the list is committed and a box's IPv6 address changes with the box." | `sto` has no IPv6 URL, because a box's IPv6 address changes with the box, and a name for it would point at an address we no longer hold for a while after each replacement (0197). |

## Consequences

- Two browsers that only IPv6 could connect directly still need the relay, and fail when the sender doesn't allow it. This grows as IPv6 does.
- Our pages give a browser no way to ask our relay over IPv6, so it still learns no public IPv6 address to signal. The CLI still signals its own, as before.
- `install.sh` stays, so no box is replaced for this.
- The relay box still answers STUN over IPv6 to anyone who knows its address, as it does now. No page or CLI is told of it.
