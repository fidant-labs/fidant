# 0240: The CLI reaches the relay over TLS through a bridge of its own

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-586
- Features: relay, cli

This record amends 0041 (`0041-send-from-the-command-line.md`): read it with the replacement under "What it amends" below, from the merge of FID-586's pull request. It merges as Proposed, with the code it describes, and a later pull request sets it to Accepted once the owner has agreed to it. It changes nothing in what counts as a leak (0001 and the records that amend it): no message, field or log line is new, and keys and file data go where they went before.

## Context

- The server hands out a relay as `turn:<name>:3478?transport=udp` and `turns:<name>:443?transport=tcp`. The second is for networks that let out only web traffic (0010).
- The CLI's WebRTC library, `node-datachannel` 0.33.7, is libdatachannel with libjuice, which speaks TURN over UDP alone. It drops the other URL with the warning "TURN transports TCP and TLS are not supported with libjuice". libdatachannel 0.25.0, the newest release on 2026-12-28, has the same line ([icetransport.cpp](https://github.com/paullouisageneau/libdatachannel/blob/v0.25.0/src/impl/icetransport.cpp)).
- Measured on 2026-12-28 against a local coturn 4.19.2: with only a TCP or only a TLS URL, the CLI's connection got no relay address and coturn saw no allocation. In the networks suite, with router-a letting out only TCP 443, `fidant send --relay` and `fidant receive` both failed to connect.
- So on a network that blocks UDP the CLI had no relay, where a page has one.

## Options considered

| Option                                                 | For                                                                                                                                                                                                  | Against                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| libdatachannel built with libnice                      | libnice speaks TURN over TCP and TLS, and libdatachannel can be built on it.                                                                                                                         | The published binaries are built with libjuice. We would build, sign and ship our own for macOS and Linux, arm64 and x64, glibc and musl, where the formula's `npm ci --ignore-scripts` takes upstream's from npm today. libnice (LGPL 2.1 or MPL 1.1) brings glib and a TLS library. People would have to trust our native builds too. |
| `werift` 0.29.4 (MIT, one maintainer)                  | TypeScript, no native code. Relayed over TCP and TLS in the spike for FID-718.                                                                                                                       | It replaces the DTLS that protects a transfer with younger code. `spikes/werift/findings.md` lists what blocks a swap, among it that an offer waits about 6 s for a UDP server that doesn't answer, on just these networks.                                                                                                             |
| `@roamhq/wrtc` 0.10.0 (BSD 2-clause, four maintainers) | Google's WebRTC, as in Chrome, so TURN over TCP and TLS. Not tried here.                                                                                                                             | A new native dependency, about 25 MB unpacked per platform against 9 MB, with no build for Linux with musl.                                                                                                                                                                                                                             |
| Wait for libjuice                                      | No code of ours.                                                                                                                                                                                     | [Pull request 331](https://github.com/paullouisageneau/libjuice/pull/331), TURN over TCP without TLS, was closed unmerged on 2026-11-23.                                                                                                                                                                                                |
| List the gap, and say so when the CLI can't connect    | Little work.                                                                                                                                                                                         | The CLI stays unusable on such a network.                                                                                                                                                                                                                                                                                               |
| A bridge in the CLI, UDP on loopback to TLS (chosen)   | About 120 lines over `node:tls` and `node:dgram`, no dependency. TURN's messages are the same over UDP and TLS, and only their framing differs (RFC 8656, section 12.5), so it passes them on as is. | Code of ours in the path of the encrypted traffic. libjuice doesn't know that the hop to the relay is TCP.                                                                                                                                                                                                                              |

## Decision

- `apps/cli/src/relay-bridge.ts` opens a UDP port on 127.0.0.1 for each connection that is given a relay over TCP or TLS. `rtc.ts` hands libjuice that port as a TURN server, with the relay's credentials. What libjuice sends there goes to the relay over one TCP or TLS connection, and the answers go back.
- **UDP first.** The bridge connects only when libjuice repeats its first request, 500 ms later, and no relay address has come over UDP by then. So where UDP works in time the relay holds one allocation per connection, as before: its quota of 200 is shared by everyone.
- **The relay's certificate and name are checked** by Node with its default roots, as a browser checks them, also with `NODE_TLS_REJECT_UNAUTHORIZED=0` set. If they fail there is no relay over TLS, and the attempt ends as without one.
- The bridge takes the relays that the CLI already takes from the signaling server. When the origin's `/cli.json` names relays, as fidant.se's does, those are the only ones (0167, 0185).
- It holds no key and reads no content: what passes is DTLS, inside it the frames that Fidant encrypts itself. It takes and answers only the port that wrote to it first.
- The relay tells its client the address it came from. Over TLS that is the TCP connection's address, where nothing listens for UDP, so the CLI doesn't pass it to the other side as a candidate. A browser doesn't either.
- What waits for a slow TLS connection is capped at 1 MiB. More is dropped, as by a full UDP queue, and SCTP slows down.
- When the connection closes, the bridge ends the TLS connection, and coturn then drops the allocation.
- libjuice takes two TURN servers and libdatachannel gives it them in random order, so with a bridge the CLI passes only the first `turn:` UDP URL and the bridge.
- When no loopback port opens, or the relay's port is above 65535, there is no bridge, and the relay over UDP works as before.

### What it amends

| Where                                                                                           | Read                                                                                                                                                |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0041, Decision: "the new attempt's connection gets the TURN servers of its join from the start" | the same, and it reaches the relay over UDP, or over TLS on 443 when no relay address has come over UDP when the library repeats its request (0240) |

## Consequences

- `fidant send`, `submit`, `receive` and `request` can use the relay on a network that lets out only TCP 443. The networks suite checks a send and a receive there. `submit` and `request` use the same connection class and have no test of their own there.
- The relay sees the same as before, over TLS in place of UDP: both IP addresses, sizes, times and ciphertext.
- **The signaling server can make the CLI open TCP or TLS to a host it picks, when nothing limits the relays.** That is so with `--signaling`, and when `/cli.json` has no `relays` or couldn't be read. Once the relay is allowed, the server can then name any host and port, one inside a company's network too, and the CLI connects there. It could make the CLI send TURN over UDP to any host before; TCP is new. What goes out is TURN with the credentials that server gave, and at most the encrypted transfer, as with any relay. For a `turns:` URL it goes over TLS, and only after the certificate check.
- Another program on the same computer that writes to the loopback port before libjuice does keeps the CLI off the relay over TLS for that attempt. It gets nothing from it.
- With a round trip of about 400 ms or more to the relay, the address over UDP comes after libjuice's repeat. The connection then holds two allocations, over UDP and over TLS, of the 200 that everyone shares.
- A CLI of version 0.29.0 or older has no bridge. Nothing it sends or takes changes, so the floor (`MINIMUM_CLI`) stays.
- `fidant receive` and `fidant request` still usually can't connect when the _page_ is the one on a network that blocks UDP, because the page adds its relay only through an ICE restart (0146, FID-718).
- A network that lets web traffic out only through an HTTP proxy still blocks the relay: the bridge connects directly.
- On a network that blocks UDP the CLI takes up to a second more to exit after a relayed transfer, because it also asks the relay over UDP to release the address (FID-962).
- **For whoever updates `node-datachannel`:** the bridge rests on three things in the library: it repeats an unanswered request after 500 ms, it takes two TURN servers, and it speaks TURN over UDP only. No test fails if it learns TURN over TLS itself, so check that by hand in the new version (`addIceServer` in libdatachannel's `icetransport.cpp`). Then, or when FID-718 changes the library, the bridge goes.
